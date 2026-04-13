/**
 * Plaid Budget Helpers
 *
 * Extracted from budgets-ai.routes.ts to isolate Plaid-specific logic
 * from the generic AI budget creation/analysis flow.
 *
 * Functions:
 * - rejectPlaidBudgetIfNotAuthorized: Guards endpoints that touch Plaid budgets
 * - buildPlaidStreamItems: Creates budget items from Plaid recurring streams
 * - mergePlaidItemsIntoAIResponse: Merges pre-created Plaid items with AI output
 * - markBudgetPlaidPresent: Sets the plaid_data_present compliance flag
 * - linkPlaidAccountsAndSeedBalances: Sets reverse links and seeds balances after budget creation
 * - syncPlaidDataForAnalysis: Syncs Plaid data and loads transactions for budget analysis
 */
import { HTTPException } from 'hono/http-exception';
import { sql, transaction } from '../db/config';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { createPlaidRepository } from '../repositories/plaid.repository';
import { createPlaidSyncRepository } from '../repositories/plaid-sync.repository';
import { getPlaidCategoryMapping } from '../utils/plaid-category-map';
import { mapFrequencyToSchedule } from '../utils/stream-matching';
import type { FileSection } from '@my-eb-app/shared';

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

export type InMemoryItem = {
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
 * Checks both premium subscription AND plaid beta feature flag.
 *
 * Atomic: embeds RLS check to avoid TOCTOU with any prior access check.
 * Throws HTTPException(403) if blocked; does nothing for non-Plaid budgets.
 *
 * MUST be called by any endpoint that reads or writes Plaid budget data.
 */
export async function rejectPlaidBudgetIfNotAuthorized(budgetId: string, pgUserId: string): Promise<void> {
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
    // Require premium subscription
    const subscriptionService = createSubscriptionService();
    const { isPremium } = await subscriptionService.getSubscriptionStatus(pgUserId);
    if (!isPremium) {
      throw new HTTPException(403, {
        message: 'Premium subscription required for budgets with linked bank accounts',
      });
    }
    // Require plaid beta feature flag
    const [user] = await sql<Array<{ beta_features: string[] | null }>>`
      SELECT beta_features FROM users WHERE id = ${pgUserId}::uuid
    `;
    if (!user?.beta_features?.includes('plaid')) {
      throw new HTTPException(403, { message: 'Feature not available' });
    }
  }
}

// ============================================================================
// Budget Creation Helpers
// ============================================================================

/**
 * Build deterministic budget items from Plaid recurring streams.
 * Maps each active stream to a category, deduplicates item names,
 * and converts Plaid frequency to schedule format.
 *
 * Pure function — no database access, no side effects.
 */
export function buildPlaidStreamItems(
  fileSections: FileSection[],
): { preCreatedItems: InMemoryItem[]; preCreatedCategories: Map<string, InMemoryCategory> } {
  const preCreatedItems: InMemoryItem[] = [];
  const preCreatedCategories = new Map<string, InMemoryCategory>();
  const usedItemNames = new Map<string, number>();

  const hasPlaidStreams = fileSections.some((s) => s.recurringStreams?.some((r) => r.streamId));
  if (!hasPlaidStreams) {
    return { preCreatedItems, preCreatedCategories };
  }

  for (const section of fileSections) {
    if (!section.recurringStreams) continue;
    for (const stream of section.recurringStreams) {
      if (!stream.isActive || !stream.streamId) continue;

      const streamType = stream.streamType === 'inflow' ? 'inflow' : 'outflow';
      const mapping = getPlaidCategoryMapping(stream.categoryPrimary || null, streamType);

      if (!preCreatedCategories.has(mapping.name)) {
        preCreatedCategories.set(mapping.name, { nm: mapping.name, typ: mapping.type, icn: mapping.icon });
      }

      const rawName = (stream.merchantName || 'Unknown').substring(0, 50);
      let itemName = rawName;
      const nameKey = rawName.toLowerCase();
      const nameCount = usedItemNames.get(nameKey) || 0;
      usedItemNames.set(nameKey, nameCount + 1);
      if (nameCount > 0) itemName = `${rawName} ${nameCount + 1}`;

      const schedule = mapFrequencyToSchedule(stream.frequency, null, stream.lastAmount);

      preCreatedItems.push({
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

  return { preCreatedItems, preCreatedCategories };
}

/**
 * Merge pre-created Plaid stream items into the AI-generated budget response.
 * Adds missing categories and remaps item categories to AI-preferred names.
 *
 * Pure function — no database access, no side effects.
 */
export function mergePlaidItemsIntoAIResponse<T extends { categories: Array<{ nm: string }>; items: unknown[] }>(
  aiData: T,
  preCreatedItems: InMemoryItem[],
  preCreatedCategories: Map<string, InMemoryCategory>,
): T {
  if (preCreatedItems.length === 0) return aiData;

  // Merge categories: add any pre-created categories not already in AI response
  const aiCategoryNames = new Set(aiData.categories.map((c) => c.nm.toLowerCase()));
  const newCategories = [...aiData.categories];
  for (const [, cat] of preCreatedCategories) {
    if (!aiCategoryNames.has(cat.nm.toLowerCase())) {
      newCategories.push(cat);
    }
  }

  // Remap pre-created items to use AI categories where AI created a better match
  const aiCategoryMap = new Map(newCategories.map((c) => [c.nm.toLowerCase(), c.nm]));
  const mergedItems = [
    ...preCreatedItems.map((item) => {
      const matchedCat = aiCategoryMap.get(item.cat.toLowerCase()) || item.cat;
      return { ...item, cat: matchedCat };
    }),
    ...aiData.items,
  ];

  return {
    ...aiData,
    categories: newCategories,
    items: mergedItems as typeof aiData.items,
  };
}

/**
 * Set the plaid_data_present compliance flag on a budget.
 * This is a one-way flag — once true, it cannot be set back to false
 * (enforced by migration 050 trigger).
 */
export async function markBudgetPlaidPresent(budgetId: string, pgUserId: string): Promise<void> {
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
    const plaidLinkedAccounts = await tx<Array<{ id: string; name: string; plaid_account_id: string }>>`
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
    console.log(`[AI Create Budget] [${correlationId}] Found ${plaidLinkedAccounts.length} Plaid-linked accounts`);

    for (const account of plaidLinkedAccounts) {
      // Set reverse link with ownership check (atomic RLS via plaid_items)
      const [plaidAccount] = await tx<Array<{ last_fetched_balance: number | null }>>`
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
// Budget Analysis Helpers
// ============================================================================

/** Result of syncing and loading Plaid data for budget analysis */
export interface PlaidAnalysisData {
  accountSections: Array<{ accountName: string; transactions: string }>;
  promptStreams: Array<{ streamId: string; merchant: string; frequency: string; amount: number; accountName: string }>;
  accountIdToName: Map<string, string>;
}

/**
 * Sync fresh Plaid data and load stored transactions for budget analysis.
 *
 * 1. Finds linked Plaid accounts for the budget
 * 2. Syncs transactions from Plaid API (non-fatal on failure)
 * 3. Syncs recurring streams from Plaid API (non-fatal on failure)
 * 4. Loads stored transactions and active streams from database
 * 5. Builds account sections and prompt data
 *
 * Returns null if no Plaid accounts are linked to the budget.
 */
export async function syncPlaidDataForAnalysis(
  pgUserId: string,
  budgetId: string,
  _correlationId: string,
): Promise<PlaidAnalysisData | null> {
  // 1. Find linked Plaid accounts
  const accountLinks = await sql<Array<{ plaid_account_id: string; budget_account_id: string; account_name: string }>>`
    SELECT pa.id AS plaid_account_id, a.id AS budget_account_id, a.name AS account_name
    FROM plaid_accounts pa
    INNER JOIN plaid_items pi ON pi.id = pa.plaid_item_id
    INNER JOIN accounts a ON a.plaid_account_id = pa.id
    WHERE pi.user_id = ${pgUserId}::uuid
      AND a.budget_id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = a.budget_id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      )
  `;

  if (accountLinks.length === 0) {
    return null;
  }

  const linkedPlaidAccountIds = accountLinks.map((r) => r.plaid_account_id);

  // 2. Sync fresh data from Plaid (non-fatal)
  try {
    const plaidRepo = createPlaidRepository();
    const plaidSyncRepo = createPlaidSyncRepository();
    const rateLimiter = (await import('../services/PlaidRateLimiter')).getPlaidRateLimiter();
    const plaidService = new (await import('../services/PlaidService')).PlaidService(rateLimiter);
    const plaidItems = await plaidRepo.getItemsByUserId(pgUserId);

    for (const item of plaidItems) {
      if (item.status !== 'active') continue;
      try {
        const accessToken = await plaidRepo.getAccessToken(pgUserId, item.id);
        if (!accessToken) continue;

        // Sync transactions
        const cursor = item.transactions_cursor;
        const syncResult = await plaidService.syncTransactions(accessToken, cursor);
        if (syncResult.nextCursor !== cursor) {
          await plaidRepo.updateItemCursor(pgUserId, item.id, syncResult.nextCursor);
        }

        // Store new transactions
        const accounts = await plaidRepo.getAccountsByItemId(pgUserId, item.id);
        const plaidIdToDbId = new Map(accounts.map((a) => [a.account_id, a.id]));
        const { TransactionNormalizer } = await import('../services/TransactionNormalizer');

        for (const tx of syncResult.added) {
          if (tx.pending) continue;
          const dbAccountId = plaidIdToDbId.get(tx.accountId);
          if (!dbAccountId || !linkedPlaidAccountIds.includes(dbAccountId)) continue;

          const normalized = await TransactionNormalizer.normalizePlaidTransaction(
            { transaction_id: tx.transactionId, account_id: tx.accountId, date: tx.date, name: tx.name, merchant_name: tx.merchantName, amount: tx.amount, iso_currency_code: tx.isoCurrencyCode, pending: false },
            tx.isoCurrencyCode || 'USD',
          );

          await plaidSyncRepo.storeSyncedTransactions(pgUserId, [{
            plaidAccountId: dbAccountId, plaidTransactionId: normalized.plaidTransactionId,
            date: normalized.date, description: normalized.description,
            amount: normalized.amount, hash: normalized.hash,
          }]);
        }

        // Sync recurring streams
        const { inflowStreams, outflowStreams } = await plaidService.getRecurringTransactions(accessToken);
        const allStreams = [
          ...inflowStreams.map((s) => ({ ...s, streamType: 'inflow' as const })),
          ...outflowStreams.map((s) => ({ ...s, streamType: 'outflow' as const })),
        ];
        const streamsByAccount = new Map<string, typeof allStreams>();
        for (const stream of allStreams) {
          const dbId = plaidIdToDbId.get(stream.accountId);
          if (!dbId) continue;
          if (!streamsByAccount.has(dbId)) streamsByAccount.set(dbId, []);
          streamsByAccount.get(dbId)!.push(stream);
        }
        for (const [dbId, accountStreams] of streamsByAccount) {
          await plaidSyncRepo.upsertRecurringStreams(pgUserId, dbId,
            accountStreams.map((s) => ({
              streamId: s.streamId, streamType: s.streamType, merchantName: s.merchantName,
              description: s.description, frequency: s.frequency, averageAmount: s.averageAmountCents,
              lastAmount: s.lastAmountCents, firstDate: s.firstDate, lastDate: s.lastDate,
              predictedNextDate: s.predictedNextDate, isActive: s.isActive, status: s.status,
              categoryPrimary: s.categoryPrimary, categoryDetailed: s.categoryDetailed,
              isoCurrencyCode: s.isoCurrencyCode, transactionIds: s.transactionIds,
            })),
          );
          await plaidSyncRepo.deleteOrphanedStreams(pgUserId, dbId, accountStreams.map((s) => s.streamId));
        }
      } catch (itemError) {
        console.warn(`[Budget Analyze] Sync failed for item ${item.id} (non-fatal):`, itemError instanceof Error ? itemError.message : itemError);
      }
    }
  } catch (syncError) {
    console.warn('[Budget Analyze] Plaid sync failed (non-fatal):', syncError instanceof Error ? syncError.message : syncError);
  }

  // 3. Load stored transactions and recurring streams in parallel via repository
  const readSyncRepo = createPlaidSyncRepository();
  const [storedTxRows, streamRows] = await Promise.all([
    readSyncRepo.getSyncedTransactionsByAccountIds(pgUserId, linkedPlaidAccountIds, 1000),
    readSyncRepo.getActiveStreamsByAccountIds(pgUserId, linkedPlaidAccountIds),
  ]);

  if (storedTxRows.length === 0) {
    return { accountSections: [], promptStreams: [], accountIdToName: new Map(accountLinks.map((r) => [r.budget_account_id, r.account_name])) };
  }

  // 4. Build account sections and prompt data
  const plaidToAccountName = new Map(accountLinks.map((r) => [r.plaid_account_id, r.account_name]));

  const txByAccount = new Map<string, string[]>();
  for (const tx of storedTxRows) {
    const accountName = plaidToAccountName.get(tx.plaid_account_id);
    if (!accountName) continue;
    const lines = txByAccount.get(accountName) || [];
    const dateStr = tx.date instanceof Date ? tx.date.toISOString().split('T')[0] : String(tx.date);
    const amountDollars = (tx.amount / 100).toFixed(2);
    lines.push(`${dateStr},${tx.description},${amountDollars}`);
    txByAccount.set(accountName, lines);
  }

  const accountSections = Array.from(txByAccount.entries()).map(([accountName, lines]) => ({
    accountName,
    transactions: lines.join('\n'),
  }));

  const promptStreams = streamRows.map((s) => ({
    streamId: s.stream_id,
    merchant: s.merchant_name || s.description,
    frequency: s.frequency,
    amount: s.last_amount,
    accountName: plaidToAccountName.get(s.plaid_account_id) || 'Unknown',
  }));

  return {
    accountSections,
    promptStreams,
    accountIdToName: new Map(accountLinks.map((r) => [r.budget_account_id, r.account_name])),
  };
}
