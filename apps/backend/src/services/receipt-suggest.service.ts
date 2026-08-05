/**
 * Receipt suggestion engine (receipt plan 1, section 7.3).
 *
 * Deterministic, ordered by confidence, zero AI (D1):
 *   1. Receipt-to-transaction: near-exact amount + date window + merchant
 *      substring (or learned alias) against existing matched transactions,
 *      EXPLICITLY including resolved (in_history) rows - the
 *      scan-after-resolve flow produces a history_id attachment directly.
 *   2. Merchant learning (D10): merchants the user attached before suggest
 *      that item's nearest open event; repeat confirmations earn the
 *      "Always match {merchant} to {item}?" bnk offer.
 *   3. Receipt-to-event: the parsed receipt runs through the auto-resolve
 *      matcher (same tolerances as Plaid/file matching) against events
 *      computed in the window around the receipt date.
 *   4. No match: the caller surfaces the "Paid from" selector; unattached
 *      is a first-class state.
 *
 * Auto-attach (user decision 2026-06-12, ON): stage 1 matches and stage 2
 * matches with amount AND date agreement auto-link in Annotation mode with
 * toast-undo; everything else is a one-tap suggestion. Receipts in a
 * currency other than the budget's are excluded from all automatic
 * matching (tolerances are meaningless across currencies).
 */

import { sql as defaultSql } from '../db/config';
import type postgres from 'postgres';
import {
  calculateFlowEvents,
  normalizeFrequency,
  type CanonicalFrequency,
} from '@my-eb-app/shared';
import type { Receipt } from '@my-eb-app/shared/schemas/budget-tracker';
import type {
  Flow,
  FlowEventChange,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';
import {
  computeAutoResolveMatches,
  toNoonUtc,
  withinAmount,
  DATE_TOLERANCE_DAYS,
  type AutoResolveAccount,
  type AutoResolveEvent,
  type AutoResolveTransaction,
} from './auto-resolve.deterministic';
import { normalizeMerchantString } from './compare-budget.deterministic';
import { loadBudgetData } from './budget-data.loader';

const DAY_MS = 24 * 60 * 60 * 1000;
/** Stage 1 date window around the receipt date, days each direction.
 * Covers card settlement lag in both directions. */
export const TRANSACTION_MATCH_WINDOW_DAYS = 5;
/** Matcher stage event window: max frequency tolerance (14) + margin. */
const EVENT_WINDOW_DAYS = 35;
/** Prior attachments needed before offering to set the item's bnk (D10). */
export const BNK_OFFER_MIN_CONFIRMATIONS = 2;

export interface ReceiptSuggestion {
  stage: 'transaction' | 'merchant' | 'matcher';
  confidence: 'high' | 'medium';
  /** Auto-link eligible (Annotation mode only; 7.3). */
  autoAttach: boolean;
  schId: string;
  pos: number;
  /** Set for stage-1 matches against resolved rows: attach via history. */
  histId?: string;
  /** Bank transaction hash backing a stage-1 match (stored on attach). */
  txHash?: string;
  flowId: string;
  flowName: string;
  /** Event due date (ISO) for display. */
  eventDate?: string;
}

export interface ReceiptBnkOffer {
  flowId: string;
  flowName: string;
  merchant: string;
}

export interface ReceiptSuggestionResult {
  suggestions: ReceiptSuggestion[];
  bnkOffer?: ReceiptBnkOffer;
}

interface SuggestDeps {
  sql: postgres.Sql | postgres.TransactionSql;
  loadBudgetData: (
    pgUserId: string,
    budgetId: string,
  ) => Promise<{
    flows: Flow[];
    changes: FlowEventChange[];
    accounts: Account[];
    categories: Category[];
  }>;
}

// The shared budget-data loader replaced an identical inline Promise.all
// closure here and in bill-due-digest.job.ts (slice 2.1 dedupe). Exported
// for the default-wiring identity test; production entry points call the
// exported service functions, which default to these deps.
export function defaultDeps(): SuggestDeps {
  return {
    sql: defaultSql,
    loadBudgetData,
  };
}

/** Amount agreement reusing the matcher's max($5, 5%) contract. */
export function amountsAgree(
  receiptTotal: number,
  otherCents: number,
): boolean {
  return withinAmount(
    { hash: '', date: new Date(0), description: '', amount: otherCents },
    {
      itemId: '',
      pos: 0,
      rng: false,
      amount: receiptTotal,
      date: new Date(0),
      frequency: 'unknown',
    },
  );
}

/** Punctuation-insensitive comparable: bank descriptors hyphenate and
 * abbreviate ('WAL-MART #2392' vs printed 'Walmart'), so merchant
 * comparison strips everything but alphanumerics (plan 7.7's canonical
 * example requires it). */
export function merchantComparable(value: string): string {
  return normalizeMerchantString(value).replace(/[^A-Z0-9]/g, '');
}

/** Merchant signal: comparable substring either direction (min 3 chars). */
export function merchantsMatch(
  receiptMerchant: string,
  description: string,
): boolean {
  const a = merchantComparable(receiptMerchant);
  const b = merchantComparable(description);
  if (a.length < 3 || b.length < 3) return false;
  return a.includes(b) || b.includes(a);
}

/** Schedule shape -> canonical frequency (same buckets the planner emits). */
export function scheduleToFrequency(schedule: {
  rep?: boolean;
  weekly?: boolean;
  evy?: number;
  dts?: number[];
}): CanonicalFrequency {
  if (!schedule.rep) return 'unknown'; // one-time
  const evy = schedule.evy ?? 1;
  if (schedule.weekly) {
    return normalizeFrequency(evy === 1 ? 'weekly' : `every ${evy} weeks`);
  }
  if ((schedule.dts?.length ?? 0) >= 20) return 'daily';
  if ((schedule.dts?.length ?? 0) === 2) return 'semi_monthly';
  return normalizeFrequency(evy === 1 ? 'monthly' : `every ${evy} months`);
}

export async function computeReceiptSuggestions(
  pgUserId: string,
  budgetId: string,
  receipt: Receipt,
  correlationId?: string,
  deps: SuggestDeps = defaultDeps(),
): Promise<ReceiptSuggestionResult> {
  void correlationId;
  // Suggestions need a parsed identity: merchant or total plus a date. A total
  // of 0 (fully coupon-offset, or an OCR zero) is NOT a usable amount: it would
  // match any small transaction within the absolute tolerance, so require a
  // positive total here.
  if (
    receipt.pst !== 'C' ||
    !receipt.dt ||
    receipt.tot === undefined ||
    receipt.tot <= 0
  ) {
    return { suggestions: [] };
  }

  // Currency exclusion (7.3): non-budget-currency receipts attach manually
  const [budget] = await deps.sql<Array<{ currency: string | null }>>`
    SELECT b.currency FROM budgets b
    INNER JOIN budget_access ba ON ba.budget_id = b.id
    WHERE b.id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
    LIMIT 1
  `;
  if (!budget) return { suggestions: [] };
  if ((budget.currency || 'USD') !== (receipt.cur || 'USD')) {
    return { suggestions: [] };
  }

  // D8 mutual-exclusivity (itemized-association slice 3c): once a receipt has
  // itemized postings (it was "Added to budget"), it can no longer ALSO be
  // bank-matched, or the bank balance double-counts - `attachReceipt` refuses a
  // txHash attach in that state. So never OFFER a bank-match (txHash-bearing)
  // suggestion the commit would only reject. Mirrors the guard's exact condition:
  // ANY receipt_id-tagged transaction (open OR resolved into history).
  const [posted] = await deps.sql<Array<{ exists: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM transactions t
      INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
      WHERE t.budget_id = ${budgetId}::uuid
        AND t.receipt_id = ${receipt.id}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    ) AS exists
  `;
  const hasItemizedPostings = posted?.exists ?? false;

  const receiptDate = toNoonUtc(new Date(receipt.dt));
  const merchant = receipt.merN ?? '';
  const suggestions: ReceiptSuggestion[] = [];
  const seen = new Set<string>();
  const push = (s: ReceiptSuggestion) => {
    // A bank-match link (txHash) is invalid once itemized postings exist (D8);
    // drop it here so the UI never shows a Link the attach guard must reject.
    if (hasItemizedPostings && s.txHash) return;
    const key = `${s.schId}:${s.pos}`;
    if (seen.has(key)) return;
    seen.add(key);
    suggestions.push(s);
  };

  // ==========================================================================
  // Stage 1: receipt-to-transaction (incl. resolved rows)
  // ==========================================================================
  const windowStart = new Date(
    receiptDate.getTime() - TRANSACTION_MATCH_WINDOW_DAYS * DAY_MS,
  );
  const windowEnd = new Date(
    receiptDate.getTime() + TRANSACTION_MATCH_WINDOW_DAYS * DAY_MS,
  );
  const txCandidates = await deps.sql<
    Array<{
      schedule_id: string;
      position: number;
      amount: string | number;
      description: string;
      hash: string | null;
      in_history: boolean;
      flow_id: string;
      item_name: string;
      account_id: string;
      date: Date;
    }>
  >`
    SELECT t.schedule_id, t.position, t.amount, t.description, t.hash,
           t.in_history, i.id as flow_id, i.name as flow_name,
           i.account_id, t.date
    FROM transactions t
    INNER JOIN flows i ON i.id = t.flow_id
    INNER JOIN budget_access ba ON ba.budget_id = t.budget_id
    WHERE t.budget_id = ${budgetId}::uuid
      AND t.date BETWEEN ${windowStart} AND ${windowEnd}
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;

  // Learned aliases for this merchant (7.7 feeds 7.3 stage 1)
  const aliases = merchant
    ? await deps.sql<Array<{ bank_descriptor: string }>>`
        SELECT ma.bank_descriptor FROM merchant_aliases ma
        WHERE ma.budget_id = ${budgetId}::uuid
          AND ma.receipt_merchant = ${merchant}
      `
    : [];
  const aliasDescriptors = aliases.map((a) => a.bank_descriptor);

  for (const tx of txCandidates) {
    if (!amountsAgree(receipt.tot, Number(tx.amount))) continue;
    const descriptorMatches =
      (merchant && merchantsMatch(merchant, tx.description)) ||
      aliasDescriptors.some((alias) => merchantsMatch(alias, tx.description));
    if (!descriptorMatches) continue;

    let histId: string | undefined;
    if (tx.in_history) {
      // row-security-ignore: budget_access was verified at the top of
      // computeReceiptSuggestions (the budgets/budget_access currency check);
      // this read is scoped by h.budget_id.
      const [history] = await deps.sql<Array<{ id: string }>>`
        SELECT h.id FROM history h
        WHERE h.budget_id = ${budgetId}::uuid
          AND h.schedule_id = ${tx.schedule_id}::uuid
          AND h.position = ${tx.position}
        LIMIT 1
      `;
      histId = history?.id;
    }

    push({
      stage: 'transaction',
      confidence: 'high',
      autoAttach: true, // strongest signal: pins the exact occurrence
      schId: tx.schedule_id,
      pos: tx.position,
      ...(histId && { histId }),
      ...(tx.hash && { txHash: tx.hash }),
      flowId: tx.flow_id,
      flowName: tx.item_name,
      eventDate: tx.date.toISOString().split('T')[0],
    });
  }

  // ==========================================================================
  // Stages 2 + 3 need budget events
  // ==========================================================================
  const data = await deps.loadBudgetData(pgUserId, budgetId);
  let bnkOffer: ReceiptBnkOffer | undefined;

  if (data.flows.length > 0) {
    const events = calculateFlowEvents({
      flows: data.flows,
      changes: data.changes,
      accounts: data.accounts,
      categories: data.categories,
      forecastMonths: 2,
    });
    const eventWindowStart = receiptDate.getTime() - EVENT_WINDOW_DAYS * DAY_MS;
    const eventWindowEnd = receiptDate.getTime() + EVENT_WINDOW_DAYS * DAY_MS;
    const openEvents = events.filter((event) => {
      if (!('item' in event) || !event.item || !('schId' in event)) {
        return false;
      }
      if (event.sts !== 'S') return false; // open occurrences only
      const due = toNoonUtc(event.dueOn).getTime();
      const inWindow = due >= eventWindowStart && due <= eventWindowEnd;
      // Tracking events also qualify when their period overlaps the date
      if (!inWindow && event.item.rng && event.periodStart && event.periodEnd) {
        return (
          receiptDate.getTime() >=
            toNoonUtc(new Date(event.periodStart)).getTime() &&
          receiptDate.getTime() <=
            toNoonUtc(new Date(event.periodEnd)).getTime()
        );
      }
      return inWindow;
    });

    // ------------------------------------------------------------------------
    // Stage 2: merchant learning loop (D10)
    // ------------------------------------------------------------------------
    if (merchant) {
      const prior = await deps.sql<
        Array<{ flow_id: string; confirmations: string }>
      >`
        SELECT i.id as flow_id, COUNT(*) as confirmations
        FROM receipts r
        INNER JOIN schedules s ON s.id = r.schedule_id
        INNER JOIN flows i ON i.id = s.flow_id
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.budget_id = ${budgetId}::uuid
          AND r.merchant_normalized = ${merchant}
          AND r.id <> ${receipt.id}::uuid
          AND r.schedule_id IS NOT NULL
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
        GROUP BY i.id
        ORDER BY COUNT(*) DESC
        LIMIT 1
      `;
      if (prior.length > 0) {
        const learnedFlow = data.flows.find((i) => i.id === prior[0].flow_id);
        const itemEvents = openEvents
          .filter((e) => e.item!.id === prior[0].flow_id)
          .sort(
            (a, b) =>
              Math.abs(toNoonUtc(a.dueOn).getTime() - receiptDate.getTime()) -
              Math.abs(toNoonUtc(b.dueOn).getTime() - receiptDate.getTime()),
          );
        const nearest = itemEvents[0];
        if (nearest && learnedFlow) {
          const frequency = scheduleToFrequency(
            (learnedFlow.sch?.[0] ?? {}) as Parameters<
              typeof scheduleToFrequency
            >[0],
          );
          const dateDelta = Math.round(
            Math.abs(
              toNoonUtc(nearest.dueOn).getTime() - receiptDate.getTime(),
            ) / DAY_MS,
          );
          const dateAgrees = dateDelta <= DATE_TOLERANCE_DAYS[frequency];
          const amountAgrees = amountsAgree(
            receipt.tot,
            Math.abs(nearest.effAmt ?? nearest.amt ?? 0),
          );
          push({
            stage: 'merchant',
            confidence: 'high',
            // learned merchant + amount AND date agreement auto-links (7.3)
            autoAttach: dateAgrees && amountAgrees,
            schId: nearest.schId!,
            pos: nearest.pos,
            flowId: learnedFlow.id,
            flowName: learnedFlow.nm,
            eventDate: toNoonUtc(nearest.dueOn).toISOString().split('T')[0],
          });

          if (
            Number(prior[0].confirmations) >= BNK_OFFER_MIN_CONFIRMATIONS &&
            !learnedFlow.bnk &&
            receipt.mer
          ) {
            bnkOffer = {
              flowId: learnedFlow.id,
              flowName: learnedFlow.nm,
              merchant: receipt.mer,
            };
          }
        }
      }
    }

    // ------------------------------------------------------------------------
    // Stage 3: deterministic matcher over budget events
    // ------------------------------------------------------------------------
    const receiptTx: AutoResolveTransaction = {
      hash: `receipt-${receipt.id.slice(0, 8)}`,
      date: receiptDate,
      description: receipt.mer ?? merchant,
      amount: receipt.tot,
    };
    const matcherAccounts: AutoResolveAccount[] = data.accounts.map(
      (account) => {
        const accountEvents: AutoResolveEvent[] = openEvents
          .filter((event) => event.item!.act === account.id)
          .map((event) => {
            const item = event.item!;
            return {
              itemId: item.id,
              pos: event.pos,
              rng: item.rng ?? false,
              amount: Math.abs(event.effAmt ?? event.amt ?? 0),
              date: toNoonUtc(event.dueOn),
              bnk: item.bnk ?? null,
              frequency: scheduleToFrequency(
                (item.sch?.[0] ?? {}) as Parameters<
                  typeof scheduleToFrequency
                >[0],
              ),
              periodStart: event.periodStart
                ? new Date(event.periodStart)
                : undefined,
              periodEnd: event.periodEnd
                ? new Date(event.periodEnd)
                : undefined,
              itemName: item.nm ?? '',
            };
          });
        return {
          accountId: account.id,
          accountName: account.nm,
          transactions: [receiptTx],
          events: accountEvents,
        };
      },
    );

    const matchResult = computeAutoResolveMatches({
      accounts: matcherAccounts,
      existingHashes: new Set(),
    });
    for (const accountMatch of matchResult) {
      for (const eventMatch of accountMatch.events) {
        const event = openEvents.find(
          (e) => e.item!.id === eventMatch.flowId && e.pos === eventMatch.pos,
        );
        if (!event) continue;
        push({
          stage: 'matcher',
          confidence: 'medium',
          autoAttach: false, // below the strict auto-link threshold
          schId: event.schId!,
          pos: event.pos,
          flowId: event.item!.id,
          flowName: event.item!.nm ?? '',
          eventDate: toNoonUtc(event.dueOn).toISOString().split('T')[0],
        });
      }
    }
  }

  return { suggestions, ...(bnkOffer && { bnkOffer }) };
}

/** One bulk-accept candidate: a parsed, unlinked backfill receipt and the
 * single strongest suggestion for it (Plan 3 B-3 "Matched events"). */
export interface BatchMatchedEvent {
  receiptId: string;
  merchant: string | null;
  total: number | null;
  /** Receipt date as YYYY-MM-DD for display. */
  date: string | null;
  suggestion: {
    stage: 'transaction' | 'merchant' | 'matcher';
    confidence: 'high' | 'medium';
    schId: string;
    pos: number;
    histId?: string;
    txHash?: string;
    flowId: string;
    flowName: string;
    eventDate?: string;
  };
}

/**
 * Bulk-link candidates for a backfill batch (Plan 3 section 4 step 6 / the
 * "Matched events" group): the v1 suggestion engine run per receipt, surfacing
 * the strongest suggestion for each UNLINKED parsed receipt. Auto-link already
 * ran in the parse worker for above-threshold matches, so what lands here is
 * what still needs an explicit decision; the client default-checks the
 * high-confidence ones behind one "Link N receipts" tap.
 *
 * Reuses computeReceiptSuggestions verbatim (no second matcher) with a
 * budget-data loader memoized across the batch, so the expensive budget read
 * happens once instead of once per receipt. Held/failed/already-linked rows
 * are skipped. Caller passes the batch's receipts (listBatchReceipts).
 */
export async function computeBatchMatchedEvents(
  pgUserId: string,
  budgetId: string,
  receipts: Receipt[],
  deps: SuggestDeps = defaultDeps(),
): Promise<BatchMatchedEvent[]> {
  let cached: Awaited<ReturnType<SuggestDeps['loadBudgetData']>> | null = null;
  const sharedDeps: SuggestDeps = {
    sql: deps.sql,
    loadBudgetData: async (u, b) => {
      if (!cached) cached = await deps.loadBudgetData(u, b);
      return cached;
    },
  };

  const matched: BatchMatchedEvent[] = [];
  for (const receipt of receipts) {
    // Candidates only: parsed, not already linked, not a flagged duplicate.
    if (receipt.pst !== 'C') continue;
    if (receipt.schId || receipt.histId) continue;
    if (receipt.dupeOf) continue;

    const { suggestions } = await computeReceiptSuggestions(
      pgUserId,
      budgetId,
      receipt,
      undefined,
      sharedDeps,
    );
    const top = suggestions[0];
    if (!top) continue;

    matched.push({
      receiptId: receipt.id,
      merchant: receipt.mer ?? null,
      total: receipt.tot ?? null,
      date: receipt.dt
        ? new Date(receipt.dt).toISOString().split('T')[0]
        : null,
      suggestion: {
        stage: top.stage,
        confidence: top.confidence,
        schId: top.schId,
        pos: top.pos,
        ...(top.histId && { histId: top.histId }),
        ...(top.txHash && { txHash: top.txHash }),
        flowId: top.flowId,
        flowName: top.flowName,
        ...(top.eventDate && { eventDate: top.eventDate }),
      },
    });
  }
  return matched;
}
