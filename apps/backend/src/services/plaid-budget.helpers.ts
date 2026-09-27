/**
 * Plaid Budget Helpers
 *
 * Extracted from budgets-ai.routes.ts to isolate Plaid-specific logic
 * from the generic AI budget creation/analysis flow.
 *
 * Functions:
 * - rejectPlaidBudgetIfNotAuthorized: Guards endpoints that touch Plaid budgets
 * - buildPlaidStreamFlows: Creates budget flows from Plaid recurring streams
 * - mergePlaidFlowsIntoAIResponse: Merges pre-created Plaid flows with AI output
 * - markBudgetPlaidPresent: Sets the plaid_data_present compliance flag
 * - linkPlaidAccountsAndSeedBalances: Sets reverse links and seeds balances after budget creation
 * - syncPlaidDataForAnalysis: Syncs Plaid data and loads transactions for budget analysis
 */
import { HTTPException } from 'hono/http-exception';
import { sql, transaction } from '../db/config';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { createPlaidSyncRepository } from '../repositories/plaid-sync.repository';
import {
  normalizePlaidSyncResult,
  persistPlaidSyncBatches,
  type PlaidSyncResultInput,
} from './plaid-sync-persistence';
import type { PlaidRecurringStreamInfo } from './PlaidService';
import type { PlaidCounterparty } from './TransactionNormalizer';
import { getPlaidCategoryMapping } from '../utils/plaid-category-map';
import { mapFrequencyToSchedule } from '../utils/stream-matching';
import {
  FIRST_OCCURRENCE_WINDOW_DAYS,
  type FileSection,
} from '@my-eb-app/shared';

// ============================================================================
// Types
// ============================================================================

export type InMemorySchedule = {
  amt: number;
  rep: boolean;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
  dys?: number[];
  on?: string;
  beg?: string;
};

export type InMemoryFlow = {
  nm: string;
  act: string;
  cat: string;
  bnk?: string;
  pld?: string;
  auto: boolean;
  sch: InMemorySchedule[];
};

export type InMemoryCategory = {
  nm: string;
  typ: 'I' | 'E';
  icn: string;
};

// ============================================================================
// Guard
// ============================================================================

/**
 * Reject requests against Plaid budgets when the user lacks authorization.
 * Checks premium subscription.
 *
 * Atomic: embeds RLS check to avoid TOCTOU with any prior access check.
 * Throws HTTPException(403) if blocked; does nothing for non-Plaid budgets.
 *
 * MUST be called by any endpoint that reads or writes Plaid budget data.
 */
export async function rejectPlaidBudgetIfNotAuthorized(
  budgetId: string,
  pgUserId: string,
): Promise<void> {
  const [row] = await sql<Array<{ plaid_data_present: boolean }>>`
    SELECT b.plaid_data_present FROM budgets b
    WHERE b.id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = b.id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      )
  `;
  if (row?.plaid_data_present) {
    const subscriptionService = createSubscriptionService();
    const { isPremium } =
      await subscriptionService.getSubscriptionStatus(pgUserId);
    if (!isPremium) {
      throw new HTTPException(403, {
        message:
          'Premium subscription required for budgets with linked bank accounts',
      });
    }
  }
}

// ============================================================================
// Budget Creation Helpers
// ============================================================================

/**
 * Build deterministic budget flows from Plaid recurring streams.
 * Maps each active stream to a category, deduplicates flow names,
 * and converts Plaid frequency to schedule format.
 *
 * Pure function — no database access, no side effects.
 */
export function buildPlaidStreamFlows(fileSections: FileSection[]): {
  preCreatedFlows: InMemoryFlow[];
  preCreatedCategories: Map<string, InMemoryCategory>;
} {
  const preCreatedFlows: InMemoryFlow[] = [];
  const preCreatedCategories = new Map<string, InMemoryCategory>();
  const usedFlowNames = new Map<string, number>();

  const hasPlaidStreams = fileSections.some((s) =>
    s.recurringStreams?.some((r) => r.streamId),
  );
  if (!hasPlaidStreams) {
    return { preCreatedFlows, preCreatedCategories };
  }

  for (const section of fileSections) {
    if (!section.recurringStreams) continue;
    for (const stream of section.recurringStreams) {
      if (!stream.isActive || !stream.streamId) continue;

      const streamType = stream.streamType === 'inflow' ? 'inflow' : 'outflow';
      const mapping = getPlaidCategoryMapping(
        stream.categoryPrimary || null,
        streamType,
      );

      if (!preCreatedCategories.has(mapping.name)) {
        preCreatedCategories.set(mapping.name, {
          nm: mapping.name,
          typ: mapping.type,
          icn: mapping.icon,
        });
      }

      const rawName = (stream.merchantName || 'Unknown').substring(0, 50);
      let itemName = rawName;
      const nameKey = rawName.toLowerCase();
      const nameCount = usedFlowNames.get(nameKey) || 0;
      usedFlowNames.set(nameKey, nameCount + 1);
      if (nameCount > 0) itemName = `${rawName} ${nameCount + 1}`;

      const schedule = mapFrequencyToSchedule(
        stream.frequency,
        null,
        stream.lastAmount,
      );

      preCreatedFlows.push({
        nm: itemName,
        act: section.accountName,
        cat: mapping.name,
        bnk: stream.merchantName?.substring(0, 100),
        pld: stream.streamId,
        auto: true,
        sch: [schedule],
      });
    }
  }

  return { preCreatedFlows, preCreatedCategories };
}

/**
 * Merge pre-created Plaid stream items into the AI-generated budget response
 * (parsed canonical shape: the `flows` array key, slice 5.1).
 * Adds missing categories and remaps flow categories to AI-preferred names.
 *
 * Pure function — no database access, no side effects.
 */
export function mergePlaidFlowsIntoAIResponse<
  T extends { categories: Array<{ nm: string }>; flows: unknown[] },
>(
  aiData: T,
  preCreatedFlows: InMemoryFlow[],
  preCreatedCategories: Map<string, InMemoryCategory>,
): T {
  if (preCreatedFlows.length === 0) return aiData;

  // Merge categories: add any pre-created categories not already in AI response
  const aiCategoryNames = new Set(
    aiData.categories.map((c) => c.nm.toLowerCase()),
  );
  const newCategories = [...aiData.categories];
  for (const [, cat] of preCreatedCategories) {
    if (!aiCategoryNames.has(cat.nm.toLowerCase())) {
      newCategories.push(cat);
    }
  }

  // Remap pre-created items to use AI categories where AI created a better match
  const aiCategoryMap = new Map(
    newCategories.map((c) => [c.nm.toLowerCase(), c.nm]),
  );
  const mergedFlows = [
    ...preCreatedFlows.map((item) => {
      const matchedCat = aiCategoryMap.get(item.cat.toLowerCase()) || item.cat;
      return { ...item, cat: matchedCat };
    }),
    ...aiData.flows,
  ];

  return {
    ...aiData,
    categories: newCategories,
    flows: mergedFlows as typeof aiData.flows,
  };
}

/**
 * Set the plaid_data_present compliance flag on a budget.
 * This is a one-way flag — once true, it cannot be set back to false
 * (enforced by migration 050 trigger).
 */
export async function markBudgetPlaidPresent(
  budgetId: string,
  pgUserId: string,
): Promise<void> {
  await sql`
    UPDATE budgets SET plaid_data_present = TRUE
    WHERE id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.permission = 'owner'
      )
  `;
}

/**
 * After budget creation, set reverse links (plaid_accounts.budget_account_id)
 * and seed account balances from Plaid's last fetched balance.
 *
 * Runs in a transaction with FOR UPDATE to prevent TOCTOU race conditions.
 */
export async function linkPlaidAccountsAndSeedBalances(
  budgetId: string,
  pgUserId: string,
  correlationId: string,
): Promise<void> {
  await transaction(async (tx) => {
    const plaidLinkedAccounts = await tx<
      Array<{ id: string; name: string; plaid_account_id: string }>
    >`
      SELECT a.id, a.name, a.plaid_account_id FROM accounts a
      WHERE a.budget_id = ${budgetId}::uuid
        AND a.plaid_account_id IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = a.budget_id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.permission = 'owner'
        )
      FOR UPDATE OF a
    `;
    console.log(
      `[AI Create Budget] [${correlationId}] Found ${plaidLinkedAccounts.length} Plaid-linked accounts`,
    );

    for (const account of plaidLinkedAccounts) {
      // Set reverse link with ownership check (atomic RLS via plaid_items)
      const [plaidAccount] = await tx<
        Array<{ last_fetched_balance: number | null }>
      >`
        UPDATE plaid_accounts pa
        SET budget_account_id = ${account.id}::uuid, updated_at = NOW()
        WHERE pa.id = ${account.plaid_account_id}::uuid
          AND EXISTS (
            SELECT 1 FROM plaid_items pi
            WHERE pi.id = pa.plaid_item_id
              AND pi.user_id = ${pgUserId}::uuid
          )
        RETURNING pa.last_fetched_balance
      `;

      if (plaidAccount?.last_fetched_balance != null) {
        // Seed balance with budget_access RLS check
        await tx`
          UPDATE accounts a SET balance = ${plaidAccount.last_fetched_balance}
          WHERE a.id = ${account.id}::uuid
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = a.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.permission = 'owner'
            )
        `;
      }

      console.log(
        `[AI Create Budget] [${correlationId}] Linked Plaid ${account.plaid_account_id} → "${account.name}" (balance: ${plaidAccount?.last_fetched_balance ?? 'none'})`,
      );
    }
  });
}

// ============================================================================
// Plaid link state
// ============================================================================

export interface BudgetPlaidLinkState {
  /** True if any Plaid lineage was ever recorded for this budget (monotonic). */
  plaidDataPresent: boolean;
  /** Count of currently-linked accounts. 0 means the budget is effectively non-Plaid. */
  activeLinkedAccountCount: number;
}

/**
 * Single source of truth for "is this budget Plaid-linked right now?". `plaid_data_present`
 * on `budgets` is monotonic — once true, it stays true even after the user unlinks
 * (it records lineage for compliance, not live state). The deterministic-path
 * routing decision must use `activeLinkedAccountCount > 0`, not `plaidDataPresent`.
 *
 * See memory: project_budget_plaid_flag.
 */
export async function getBudgetPlaidLinkState(
  budgetId: string,
  pgUserId: string,
): Promise<BudgetPlaidLinkState> {
  const [row] = await sql<
    Array<{ plaid_data_present: boolean; active_count: number }>
  >`
    SELECT b.plaid_data_present,
      (
        SELECT COUNT(*)::int FROM accounts a
        INNER JOIN plaid_accounts pa ON pa.id = a.plaid_account_id
        INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
        WHERE a.budget_id = b.id
          AND pi.user_id = ${pgUserId}::uuid
          AND pi.status = 'active'
      ) AS active_count
    FROM budgets b
    WHERE b.id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = b.id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      )
  `;
  return {
    plaidDataPresent: !!row?.plaid_data_present,
    activeLinkedAccountCount: row?.active_count ?? 0,
  };
}

// ============================================================================
// Budget Analysis Helpers
// ============================================================================

/**
 * Per-sync metadata + transaction coverage window. The deterministic compare
 * budget layer uses this to suppress removals on incomplete data — better to
 * under-suggest than delete-suggest working items. See plan §3c.
 */
export interface PlaidSyncStatus {
  recurringSyncSucceededForAllItems: boolean;
  transactionSyncSucceededForAllItems: boolean;
  oldestTransactionDate: Date | null;
  newestTransactionDate: Date | null;
}

/**
 * Stream shape consumed by the deterministic compare-budget compute. Strictly
 * typed — superset of the older `promptStreams` shape, which is kept for the
 * file path's prompt construction.
 */
export interface PlaidAnalysisStream {
  streamId: string;
  streamType: 'inflow' | 'outflow';
  plaidAccountId: string;
  budgetAccountId: string;
  accountName: string;
  merchantName: string | null;
  description: string;
  frequency: string;
  averageAmount: number;
  lastAmount: number;
  firstDate: string;
  lastDate: string;
  predictedNextDate: string | null;
  categoryPrimary: string | null;
  categoryDetailed: string | null;
  status: string;
  lastFetchedAt: Date;
}

/**
 * Transaction row passed through to the deterministic layer. The identity
 * fields (migration 156) are what first occurrences (R004) key on; they are
 * passed through as stored, never re-derived from `description`.
 */
export interface PlaidAnalysisTransaction {
  budgetAccountId: string;
  /** Budget account name, for the first-occurrence row's `act`. */
  accountName: string;
  /** Plaid's transaction id: the dedupe key (never `hash`). */
  plaidTransactionId: string;
  /** Plaid recurring stream the transaction belongs to, if any. */
  streamId: string | null;
  date: Date;
  description: string;
  amount: number; // cents — sign preserved as stored
  merchantName: string | null;
  counterparties: PlaidCounterparty[];
  paymentPayee: string | null;
  paymentPayer: string | null;
  categoryPrimary: string | null;
  /** FALSE on rows stored before migration 156: identity unknown. */
  identityCaptured: boolean;
}

/** Result of syncing and loading Plaid data for budget analysis */
export interface PlaidAnalysisData {
  accountSections: Array<{ accountName: string; transactions: string }>;
  promptStreams: Array<{
    streamId: string;
    merchant: string;
    frequency: string;
    amount: number;
    accountName: string;
  }>;
  analysisStreams: PlaidAnalysisStream[];
  recentTransactions: PlaidAnalysisTransaction[];
  accountIdToName: Map<string, string>;
  syncStatus: PlaidSyncStatus;
}

/**
 * 90 days of history is the floor below which we suppress every removal — the
 * deterministic inactive check uses this both as the lookback window for the
 * "no matching transactions" question and as the gate before we trust the
 * answer. See plan §3c, mirrored in compare-budget.deterministic.ts.
 *
 * It is also the read window of the first-occurrence list (R004), whose copy
 * says "seen once in the last N days", so it is that one shared constant
 * rather than a second literal that could drift from the copy.
 */
const ANALYSIS_LOOKBACK_DAYS = FIRST_OCCURRENCE_WINDOW_DAYS;

/**
 * Narrow the stored `counterparties` jsonb to the `{name, type}` array the
 * identity rules read. The column is typed by the sync that writes it, but a
 * jsonb value is unchecked at the database boundary, and one malformed row
 * must cost that row its counterparties, not the whole analysis a 500.
 * NULL (a row stored before migration 156) is an empty list.
 */
function toCounterparties(value: unknown): PlaidCounterparty[] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (c): c is PlaidCounterparty =>
      typeof c === 'object' &&
      c !== null &&
      typeof (c as Record<string, unknown>).name === 'string' &&
      typeof (c as Record<string, unknown>).type === 'string',
  );
}

/**
 * Pull ONE Plaid Item's transaction window for the analysis refresh and make
 * it durable: rows first, cursor last, one transaction (D-065). Before that
 * defect was fixed this path wrote the cursor immediately after the fetch and
 * stored rows afterwards, with no transaction between them, so any failure in
 * the gap skipped that window forever; it also dropped `modified` and
 * `removed` entirely while advancing past them, and filtered the stored set
 * to one budget's accounts while advancing the whole Item's cursor.
 *
 * The account map covers EVERY account of the Item, because the cursor
 * advances for the Item: anything left out of the persisted batch is left out
 * forever. The budget-scoped filtering happens at read time in the caller.
 * The map is returned because the recurring-streams leg needs the same
 * mapping and must not pay for a second query.
 *
 * A transaction-sync failure is reported, not thrown: streams are an
 * independent signal and the analysis still runs on stored data. Its
 * dependencies arrive as parameters so the ordering can be unit-tested
 * without a Plaid client or a database.
 */
export async function syncItemTransactionsForAnalysis(
  pgUserId: string,
  item: { id: string; transactions_cursor: string | null },
  accessToken: string,
  deps: {
    getAccountsByItemId: (
      pgUserId: string,
      itemId: string,
    ) => Promise<Array<{ id: string; account_id: string }>>;
    syncTransactions: (
      accessToken: string,
      cursor: string | null,
    ) => Promise<PlaidSyncResultInput & { nextCursor: string }>;
  },
): Promise<{
  plaidAccountIdToDbId: Map<string, string>;
  transactionSyncOk: boolean;
}> {
  const accounts = await deps.getAccountsByItemId(pgUserId, item.id);
  const plaidAccountIdToDbId = new Map(
    accounts.map((a) => [a.account_id, a.id]),
  );

  const cursor = item.transactions_cursor;
  try {
    const syncResult = await deps.syncTransactions(accessToken, cursor);
    const rows = await normalizePlaidSyncResult(
      syncResult,
      plaidAccountIdToDbId,
    );
    await persistPlaidSyncBatches(pgUserId, [
      {
        itemId: item.id,
        previousCursor: cursor,
        nextCursor: syncResult.nextCursor,
        added: rows.added,
        modified: rows.modified,
        removed: rows.removed,
      },
    ]);
    return { plaidAccountIdToDbId, transactionSyncOk: true };
  } catch (txError) {
    console.warn(
      `[Budget Analyze] Transaction sync failed for item ${item.id}:`,
      txError instanceof Error ? txError.message : txError,
    );
    return { plaidAccountIdToDbId, transactionSyncOk: false };
  }
}

/** The Plaid client the analysis refresh drives. */
export interface PlaidAnalysisClient {
  syncTransactions: (
    accessToken: string,
    cursor: string | null,
  ) => Promise<PlaidSyncResultInput & { nextCursor: string }>;
  getRecurringTransactions: (accessToken: string) => Promise<{
    inflowStreams: PlaidRecurringStreamInfo[];
    outflowStreams: PlaidRecurringStreamInfo[];
  }>;
}

async function defaultCreatePlaidClient(): Promise<PlaidAnalysisClient> {
  const rateLimiter = (
    await import('../services/PlaidRateLimiter')
  ).getPlaidRateLimiter();
  return new (await import('../services/PlaidService')).PlaidService(
    rateLimiter,
  );
}

/**
 * Test seam for the analysis refresh (the established deps-holder pattern:
 * call-time wrappers, so a live-binding rewire is still honoured). Without it
 * `syncPlaidDataForAnalysis` can only be exercised with a database and a
 * Plaid client, which is how its sync leg went untested long enough to ship
 * D-065.
 */
export const plaidAnalysisDeps = {
  createPlaidRepository: (() => createPlaidRepository()) as () => ReturnType<
    typeof createPlaidRepository
  >,
  createPlaidSyncRepository: (() =>
    createPlaidSyncRepository()) as () => ReturnType<
    typeof createPlaidSyncRepository
  >,
  createPlaidClient: (() =>
    defaultCreatePlaidClient()) as () => Promise<PlaidAnalysisClient>,
};

/**
 * Sync fresh Plaid data and load stored transactions for budget analysis.
 *
 * 1. Finds linked Plaid accounts for the budget
 * 2. Syncs transactions from Plaid API (per-item success tracked)
 * 3. Syncs recurring streams from Plaid API (per-item success tracked)
 * 4. Loads stored transactions (≥90 day window) and active streams from DB
 * 5. Builds account sections, prompt data, structured streams, sync status
 *
 * Returns null if no Plaid accounts are linked to the budget.
 */
export async function syncPlaidDataForAnalysis(
  pgUserId: string,
  budgetId: string,
  _correlationId: string,
): Promise<PlaidAnalysisData | null> {
  // 1. Find linked Plaid accounts
  const linkRepo = plaidAnalysisDeps.createPlaidRepository();
  const accountLinks = await linkRepo.getBudgetAccountLinks(pgUserId, budgetId);

  if (accountLinks.length === 0) {
    return null;
  }

  const linkedPlaidAccountIds = accountLinks.map((r) => r.plaid_account_id);

  let recurringSyncSucceededForAllItems = true;
  let transactionSyncSucceededForAllItems = true;

  // 2. Sync fresh data from Plaid (per-item failure flags rather than aborting)
  try {
    const plaidRepo = plaidAnalysisDeps.createPlaidRepository();
    const plaidSyncRepo = plaidAnalysisDeps.createPlaidSyncRepository();
    const plaidService = await plaidAnalysisDeps.createPlaidClient();
    const plaidItems = await plaidRepo.getItemsByUserId(pgUserId);

    for (const item of plaidItems) {
      if (item.status !== 'active') continue;
      try {
        const accessToken = await plaidRepo.getAccessToken(pgUserId, item.id);
        if (!accessToken) continue;

        const { plaidAccountIdToDbId: plaidIdToDbId, transactionSyncOk } =
          await syncItemTransactionsForAnalysis(pgUserId, item, accessToken, {
            getAccountsByItemId: (userId, itemId) =>
              plaidRepo.getAccountsByItemId(userId, itemId),
            syncTransactions: (token, cursor) =>
              plaidService.syncTransactions(token, cursor),
          });
        if (!transactionSyncOk) transactionSyncSucceededForAllItems = false;

        // Sync recurring streams (an independent signal: a failed transaction
        // sync must not skip them)
        try {
          const { inflowStreams, outflowStreams } =
            await plaidService.getRecurringTransactions(accessToken);
          const allStreams = [
            ...inflowStreams.map((s) => ({
              ...s,
              streamType: 'inflow' as const,
            })),
            ...outflowStreams.map((s) => ({
              ...s,
              streamType: 'outflow' as const,
            })),
          ];
          const streamsByAccount = new Map<string, typeof allStreams>();
          for (const stream of allStreams) {
            const dbId = plaidIdToDbId.get(stream.accountId);
            if (!dbId) continue;
            if (!streamsByAccount.has(dbId)) streamsByAccount.set(dbId, []);
            streamsByAccount.get(dbId)!.push(stream);
          }
          for (const [dbId, accountStreams] of streamsByAccount) {
            await plaidSyncRepo.upsertRecurringStreams(
              pgUserId,
              dbId,
              accountStreams.map((s) => ({
                streamId: s.streamId,
                streamType: s.streamType,
                merchantName: s.merchantName,
                description: s.description,
                frequency: s.frequency,
                averageAmount: s.averageAmountCents,
                lastAmount: s.lastAmountCents,
                firstDate: s.firstDate,
                lastDate: s.lastDate,
                predictedNextDate: s.predictedNextDate,
                isActive: s.isActive,
                status: s.status,
                categoryPrimary: s.categoryPrimary,
                categoryDetailed: s.categoryDetailed,
                isoCurrencyCode: s.isoCurrencyCode,
                transactionIds: s.transactionIds,
              })),
            );
            await plaidSyncRepo.deleteOrphanedStreams(
              pgUserId,
              dbId,
              accountStreams.map((s) => s.streamId),
            );
          }
        } catch (streamError) {
          recurringSyncSucceededForAllItems = false;
          console.warn(
            `[Budget Analyze] Recurring sync failed for item ${item.id}:`,
            streamError instanceof Error ? streamError.message : streamError,
          );
        }
      } catch (itemError) {
        recurringSyncSucceededForAllItems = false;
        transactionSyncSucceededForAllItems = false;
        console.warn(
          `[Budget Analyze] Sync failed for item ${item.id} (non-fatal):`,
          itemError instanceof Error ? itemError.message : itemError,
        );
      }
    }
  } catch (syncError) {
    recurringSyncSucceededForAllItems = false;
    transactionSyncSucceededForAllItems = false;
    console.warn(
      '[Budget Analyze] Plaid sync failed (non-fatal):',
      syncError instanceof Error ? syncError.message : syncError,
    );
  }

  // 3. Load stored transactions (within the 90-day coverage window) and
  //    streams in parallel via repository
  const readSyncRepo = plaidAnalysisDeps.createPlaidSyncRepository();
  const sinceDate = new Date(
    Date.now() - ANALYSIS_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  );
  const [storedTxRows, streamRows] = await Promise.all([
    readSyncRepo.getSyncedTransactionsByAccountIdsSince(
      pgUserId,
      linkedPlaidAccountIds,
      sinceDate,
    ),
    readSyncRepo.getActiveStreamsByAccountIds(pgUserId, linkedPlaidAccountIds),
  ]);

  const plaidToAccountName = new Map(
    accountLinks.map((r) => [r.plaid_account_id, r.account_name]),
  );
  const plaidToBudgetAccountId = new Map(
    accountLinks.map((r) => [r.plaid_account_id, r.budget_account_id]),
  );
  const accountIdToName = new Map(
    accountLinks.map((r) => [r.budget_account_id, r.account_name]),
  );

  // Transaction coverage metadata — used by deterministic removal guards
  let oldestTransactionDate: Date | null = null;
  let newestTransactionDate: Date | null = null;
  for (const tx of storedTxRows) {
    const d = tx.date instanceof Date ? tx.date : new Date(tx.date);
    if (!oldestTransactionDate || d < oldestTransactionDate)
      oldestTransactionDate = d;
    if (!newestTransactionDate || d > newestTransactionDate)
      newestTransactionDate = d;
  }

  const syncStatus: PlaidSyncStatus = {
    recurringSyncSucceededForAllItems,
    transactionSyncSucceededForAllItems,
    oldestTransactionDate,
    newestTransactionDate,
  };

  // Empty-data exit returns the metadata so callers can still gate correctly
  if (storedTxRows.length === 0 && streamRows.length === 0) {
    return {
      accountSections: [],
      promptStreams: [],
      analysisStreams: [],
      recentTransactions: [],
      accountIdToName,
      syncStatus,
    };
  }

  // 4. Build account sections and prompt data (legacy AI-prompt shapes)
  const txByAccount = new Map<string, string[]>();
  const recentTransactions: PlaidAnalysisTransaction[] = [];
  for (const tx of storedTxRows) {
    const accountName = plaidToAccountName.get(tx.plaid_account_id);
    const budgetAccountId = plaidToBudgetAccountId.get(tx.plaid_account_id);
    if (!accountName || !budgetAccountId) continue;
    const date = tx.date instanceof Date ? tx.date : new Date(tx.date);
    const lines = txByAccount.get(accountName) || [];
    const dateStr = date.toISOString().split('T')[0];
    const amountDollars = (tx.amount / 100).toFixed(2);
    lines.push(`${dateStr},${tx.description},${amountDollars}`);
    txByAccount.set(accountName, lines);
    recentTransactions.push({
      budgetAccountId,
      accountName,
      plaidTransactionId: tx.plaid_transaction_id,
      streamId: tx.stream_id,
      date,
      description: tx.description,
      amount: tx.amount,
      merchantName: tx.merchant_name,
      counterparties: toCounterparties(tx.counterparties),
      paymentPayee: tx.payment_payee,
      paymentPayer: tx.payment_payer,
      categoryPrimary: tx.category_primary,
      identityCaptured: tx.identity_captured,
    });
  }

  const accountSections = Array.from(txByAccount.entries()).map(
    ([accountName, lines]) => ({
      accountName,
      transactions: lines.join('\n'),
    }),
  );

  const promptStreams = streamRows.map((s) => ({
    streamId: s.stream_id,
    merchant: s.merchant_name || s.description,
    frequency: s.frequency,
    amount: s.last_amount,
    accountName: plaidToAccountName.get(s.plaid_account_id) || 'Unknown',
  }));

  const analysisStreams: PlaidAnalysisStream[] = streamRows
    .filter((s) => plaidToBudgetAccountId.has(s.plaid_account_id))
    .map((s) => ({
      streamId: s.stream_id,
      streamType: s.stream_type,
      plaidAccountId: s.plaid_account_id,
      budgetAccountId: plaidToBudgetAccountId.get(s.plaid_account_id)!,
      accountName: plaidToAccountName.get(s.plaid_account_id) || 'Unknown',
      merchantName: s.merchant_name,
      description: s.description,
      frequency: s.frequency,
      averageAmount: s.average_amount,
      lastAmount: s.last_amount,
      firstDate:
        s.first_date instanceof Date
          ? s.first_date.toISOString().split('T')[0]
          : String(s.first_date),
      lastDate:
        s.last_date instanceof Date
          ? s.last_date.toISOString().split('T')[0]
          : String(s.last_date),
      predictedNextDate:
        s.predicted_next_date instanceof Date
          ? s.predicted_next_date.toISOString().split('T')[0]
          : (s.predicted_next_date as unknown as string | null),
      categoryPrimary: s.category_primary,
      categoryDetailed: s.category_detailed,
      status: s.status,
      lastFetchedAt: s.last_fetched_at,
    }));

  return {
    accountSections,
    promptStreams,
    analysisStreams,
    recentTransactions,
    accountIdToName,
    syncStatus,
  };
}
