/**
 * Deterministic Compare Budget
 *
 * Computes Compare Budget findings (new flows, amount changes, inactive flows)
 * directly from structured Plaid streams + recent transactions, instead of
 * asking an AI to fuzzy-derive them. Both Plaid and file paths reuse the same
 * matching helpers — the file path skips Plaid-stream-only rules and feeds the
 * matched-suppression set into the AI prompt for periodicity detection.
 *
 * NOTE — tuning code (see plan §4.5):
 * The matching/threshold logic in this file is expected to be revisited as
 * real-user data shows where rules need adjusting. Each rule lives in its own
 * named function. Every numeric threshold is a named constant in the block
 * below with a `Why:` comment. Comments explaining *why* a rule exists are
 * deliberately included — this is the one place in the codebase where
 * CLAUDE.md's "default to no comments" rule is explicitly relaxed.
 */

import type {
  AnalysisNewFlow,
  AnalysisUpdate,
  AnalysisRemoval,
  BudgetAnalysisResponse,
  AnalysisFrequency,
} from '@my-eb-app/shared';
import type { FlowPersisted } from '@my-eb-app/shared';
import { buildCompareBudgetSummary } from '@my-eb-app/shared';
import type { PlaidSyncedTransactionRow } from '../repositories/plaid-sync.repository';
import type { PlaidAnalysisTransaction } from './plaid-budget.helpers';
import {
  computeFirstOccurrences,
  type FirstOccurrenceResult,
} from './compare-budget.first-occurrences';

// ============================================================================
// Constants — every threshold is named. Tune from here, not from grep results.
// ============================================================================

/**
 * Median-drift floor: below this we assume the change is noise rather than a
 * genuine price change. Loosen if users report missing real drift; tighten if
 * "amount changes" feels noisy. See plan §3d.
 */
export const AMOUNT_DRIFT_MIN_ABSOLUTE_CENTS = 1000; // $10
export const AMOUNT_DRIFT_MIN_PERCENT = 0.1; // 10%

/**
 * Minimum observations before we trust the median as a signal.
 * Single-observation drift (e.g., annual subscription renewal at a new price)
 * is intentionally NOT surfaced — see plan §3d trade-off.
 */
export const STABILITY_MIN_OBSERVATIONS = 3;
export const STABILITY_LOOKBACK_DAYS = 183; // ~6 months

/**
 * Coverage required before we trust "no matching transactions" as a signal
 * that a flow is inactive. Below this, we suppress every removal — better
 * to under-suggest than confidently delete-suggest valid flows on partial
 * data. See plan §3c.
 */
export const REMOVAL_LOOKBACK_DAYS = 90;

/**
 * Minimum bnk/name length for substring suppression. Below this, the signal
 * is too short to discriminate (matches almost every transaction description)
 * so we skip the flow rather than risk hiding new patterns. Correctness floor,
 * not a tuning parameter — see plan §3a.
 */
export const MIN_NORMALIZED_SIGNAL_LENGTH = 3;

/**
 * Stream tolerance candidate threshold for hierarchy rule 3 (§3a). Used only
 * as a soft "mergeCandidate" hint surfaced alongside a new flow — never to
 * auto-suppress. Asymmetry is deliberate: false negatives (hidden new charges)
 * are worse than false positives (extra row a user dismisses).
 */
export const STREAM_TOLERANCE_AMOUNT_PERCENT = 0.1; // ±10%

// ============================================================================
// Types
// ============================================================================

/** Per-stream sync metadata + transaction coverage window — drives removal guards. */
export interface PlaidSyncStatus {
  recurringSyncSucceededForAllItems: boolean;
  transactionSyncSucceededForAllItems: boolean;
  oldestTransactionDate: Date | null;
  newestTransactionDate: Date | null;
}

/** Stream shape consumed by the deterministic compute. Strictly typed — no `any`. */
export interface PlaidAnalysisStream {
  streamId: string;
  streamType: 'inflow' | 'outflow';
  plaidAccountId: string;
  budgetAccountId: string;
  accountName: string;
  merchantName: string | null;
  description: string;
  frequency: string;
  averageAmount: number; // cents
  lastAmount: number; // cents
  firstDate: string; // ISO YYYY-MM-DD
  lastDate: string; // ISO YYYY-MM-DD
  predictedNextDate: string | null;
  categoryPrimary: string | null;
  categoryDetailed: string | null;
  status: string;
  lastFetchedAt: Date;
}

/** Transaction shape the file path reuses. Plaid path adapts to this too. */
export interface CompareBudgetTransaction {
  date: Date;
  description: string;
  amount: number; // cents — sign convention preserved from caller
  budgetAccountId: string;
}

/** Lightweight account map — id → name, used to surface human-readable strings. */
export type AccountMap = Map<string, { id: string; name: string }>;

/** Flows shape consumed by the deterministic compute — strict subset of FlowPersisted. */
export interface CompareBudgetFlow {
  id: string;
  nm: string;
  act: string; // account UUID
  bnk?: string | null;
  rng?: boolean | null;
  plaidStreamId?: string | null;
  amt: number; // first-schedule cents
  freq: AnalysisFrequency | 'one_time' | null;
}

export interface CompareBudgetInput {
  budgetFlows: CompareBudgetFlow[];
  streams: PlaidAnalysisStream[];
  // The stored rows with their identity (a superset of
  // CompareBudgetTransaction), passed through as loaded: first occurrences
  // need the identity and the Plaid transaction id.
  recentTransactions: PlaidAnalysisTransaction[];
  accountMap: AccountMap;
  syncStatus: PlaidSyncStatus;
}

// ============================================================================
// Normalization & guards
// ============================================================================

/**
 * Single source of truth for bnk/merchant normalization. Used everywhere a
 * normalized signal is compared. Uppercase + whitespace-collapse keeps casing
 * and trailing/leading space variations from causing false negatives.
 */
export function normalizeMerchantString(
  value: string | null | undefined,
): string {
  if (!value) return '';
  return value.toUpperCase().replace(/\s+/g, ' ').trim();
}

/**
 * The 3-char floor for substring suppression. Below this, the signal is too
 * short to discriminate — flows with 1- or 2-char bnk would silently hide
 * every transaction. Correctness floor, not a tuning parameter.
 */
export function meetsMinimumSignalLength(normalizedSignal: string): boolean {
  return normalizedSignal.length >= MIN_NORMALIZED_SIGNAL_LENGTH;
}

/**
 * Pick the comparable signal for a flow: prefer normalized `bnk`, fall back
 * to normalized `nm`. Returns '' when neither is usable. The fallback lets
 * flows the AI created without a bnk still participate in suppression as
 * long as their display name is long enough.
 */
function flowSignal(flow: CompareBudgetFlow): string {
  const bnk = normalizeMerchantString(flow.bnk ?? '');
  if (bnk) return bnk;
  return normalizeMerchantString(flow.nm);
}

// ============================================================================
// Stream-matching rules (Plaid path, §3a)
// ============================================================================

/**
 * Rule 1 — exact stream id. Strongest possible match: the flow was created
 * from this Plaid stream and the link survived. Returns true only when both
 * sides have the same non-empty streamId.
 */
export function matchesByPlaidStreamId(
  flow: CompareBudgetFlow,
  stream: PlaidAnalysisStream,
): boolean {
  if (!flow.plaidStreamId) return false;
  return flow.plaidStreamId === stream.streamId;
}

/**
 * Rule 2 — strong semantic match: same budget account AND normalized signal
 * matches as substring either direction. Defends against the canonical bug:
 * Plaid promotes a stream *after* the AI already created a flow for it
 * without `pld`, so the deterministic diff would otherwise flag the same
 * charge twice.
 */
export function matchesByNormalizedMerchant(
  flow: CompareBudgetFlow,
  stream: PlaidAnalysisStream,
): boolean {
  if (flow.act !== stream.budgetAccountId) return false;
  const signal = flowSignal(flow);
  if (!meetsMinimumSignalLength(signal)) return false;
  const merchant = normalizeMerchantString(
    stream.merchantName ?? stream.description,
  );
  if (!meetsMinimumSignalLength(merchant)) return false;
  return signal.includes(merchant) || merchant.includes(signal);
}

/**
 * Rule 3 — soft tolerance candidate. Same account + amount within ±10%.
 * NEVER auto-suppresses. The stream is still surfaced as new; we attach a
 * `mergeCandidate` hint so the UI can offer "looks similar, merge?" without
 * silently hiding the row. Frequency check is loose — two flows with
 * different stored frequencies but the same amount in the same account on
 * the same merchant cluster are exactly the kind of accidental duplicate
 * we want a human to resolve.
 */
export function matchesByToleranceCandidate(
  flow: CompareBudgetFlow,
  stream: PlaidAnalysisStream,
): boolean {
  if (flow.act !== stream.budgetAccountId) return false;
  if (flow.amt <= 0) return false;
  const streamAmt = Math.abs(stream.lastAmount);
  const drift = Math.abs(streamAmt - flow.amt);
  return drift / flow.amt <= STREAM_TOLERANCE_AMOUNT_PERCENT;
}

/**
 * Stream → flow matcher. Returns:
 *   - { match, confidence: 'exact' | 'semantic' } when the stream is already
 *     covered by a flow and should be suppressed.
 *   - { candidate, confidence: 'tolerance' } when a soft hint should
 *     accompany the new-flow suggestion.
 *   - null when no flow matches.
 *
 * Two-tier: only the first variant suppresses. The second is a hint.
 */
export type StreamMatchResult =
  | { match: CompareBudgetFlow; confidence: 'exact' | 'semantic' }
  | { candidate: CompareBudgetFlow; confidence: 'tolerance' }
  | null;

export function findExistingFlowForStream(
  stream: PlaidAnalysisStream,
  flows: CompareBudgetFlow[],
): StreamMatchResult {
  for (const flow of flows) {
    if (matchesByPlaidStreamId(flow, stream))
      return { match: flow, confidence: 'exact' };
  }
  for (const flow of flows) {
    if (matchesByNormalizedMerchant(flow, stream))
      return { match: flow, confidence: 'semantic' };
  }
  for (const flow of flows) {
    if (matchesByToleranceCandidate(flow, stream))
      return { candidate: flow, confidence: 'tolerance' };
  }
  return null;
}

// ============================================================================
// Transaction-matching rule (file path, §3a)
// ============================================================================

/**
 * File-path equivalent of `findExistingFlowForStream`. Rule 1 (pld) is
 * unreachable for raw transactions — no streamId. Rule 3 (tolerance) is not
 * meaningful per-transaction without an attached periodicity signal. So this
 * is rule 2 only: normalized bnk/name match in the same account.
 *
 * Used to filter the AI's input — any transaction already covered by an
 * existing flow's bnk in the same account must NOT enter the AI prompt, or
 * the AI will dutifully flag it as a new charge on a fresh budget.
 */
export function findExistingFlowForTransaction(
  tx: CompareBudgetTransaction,
  flows: CompareBudgetFlow[],
): { match: CompareBudgetFlow; confidence: 'semantic' } | null {
  const description = normalizeMerchantString(tx.description);
  if (!meetsMinimumSignalLength(description)) return null;
  for (const flow of flows) {
    if (flow.act !== tx.budgetAccountId) continue;
    const signal = flowSignal(flow);
    if (!meetsMinimumSignalLength(signal)) continue;
    if (description.includes(signal) || signal.includes(description)) {
      return { match: flow, confidence: 'semantic' };
    }
  }
  return null;
}

// ============================================================================
// Stability / drift rules (§3d)
// ============================================================================

/**
 * Whether a flow has enough recent stream transactions to trust the median
 * as a price signal. ≥3 observations within the lookback window. Defends
 * against single-observation noise (annual renewal at a new price, payroll
 * with one bonus week, etc.).
 */
export function hasStableHistory(
  flow: CompareBudgetFlow,
  transactions: CompareBudgetTransaction[],
  now: Date = new Date(),
): boolean {
  const matches = filterTransactionsByFlowSignal(
    flow,
    transactions,
    now,
    STABILITY_LOOKBACK_DAYS,
  );
  return matches.length >= STABILITY_MIN_OBSERVATIONS;
}

/**
 * Median of absolute amounts. We use absolute values because amount sign is
 * a function of category type, not a price-drift signal (memory: see
 * project_transaction_amount_sign).
 */
export function medianAmount(transactions: CompareBudgetTransaction[]): number {
  if (transactions.length === 0) return 0;
  const sorted = transactions
    .map((t) => Math.abs(t.amount))
    .sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 0)
    return Math.round((sorted[mid - 1] + sorted[mid]) / 2);
  return sorted[mid];
}

/**
 * Whether drift between current budgeted amount and a suggested amount is
 * meaningful. Must exceed BOTH an absolute floor ($10) AND a relative floor
 * (10%). The dual gate keeps both small-amount noise and large-amount
 * percentage noise from triggering suggestions.
 */
export function driftExceedsThreshold(
  currentAmt: number,
  suggestedAmt: number,
): boolean {
  if (currentAmt <= 0) return false;
  const diff = Math.abs(suggestedAmt - currentAmt);
  if (diff < AMOUNT_DRIFT_MIN_ABSOLUTE_CENTS) return false;
  return diff / currentAmt >= AMOUNT_DRIFT_MIN_PERCENT;
}

// ============================================================================
// Shared helpers
// ============================================================================

function daysBetween(a: Date, b: Date): number {
  return Math.floor((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));
}

/** Coverage check for removals — fail-safe when sync is incomplete. */
export function syncCoversRemovalWindow(
  syncStatus: PlaidSyncStatus,
  now: Date = new Date(),
): boolean {
  if (!syncStatus.recurringSyncSucceededForAllItems) return false;
  if (!syncStatus.transactionSyncSucceededForAllItems) return false;
  if (!syncStatus.oldestTransactionDate) return false;
  return (
    daysBetween(now, syncStatus.oldestTransactionDate) >= REMOVAL_LOOKBACK_DAYS
  );
}

function filterTransactionsByFlowSignal(
  flow: CompareBudgetFlow,
  transactions: CompareBudgetTransaction[],
  now: Date,
  windowDays: number,
): CompareBudgetTransaction[] {
  const signal = flowSignal(flow);
  if (!meetsMinimumSignalLength(signal)) return [];
  const cutoff = new Date(now.getTime() - windowDays * 24 * 60 * 60 * 1000);
  return transactions.filter((tx) => {
    if (tx.budgetAccountId !== flow.act) return false;
    if (tx.date < cutoff) return false;
    const normTx = normalizeMerchantString(tx.description);
    return normTx.includes(signal);
  });
}

function plaidFrequencyToAnalysisFrequency(freq: string): AnalysisFrequency {
  switch (freq.toUpperCase()) {
    case 'WEEKLY':
      return 'weekly';
    case 'BIWEEKLY':
      return 'biweekly';
    case 'SEMI_MONTHLY':
      return 'semi_monthly';
    case 'MONTHLY':
      return 'monthly';
    case 'ANNUALLY':
      return 'annually';
    default:
      return 'monthly';
  }
}

function streamCategoryHint(stream: PlaidAnalysisStream): string | undefined {
  if (stream.streamType === 'inflow') return 'Income';
  return stream.categoryPrimary || undefined;
}

// ============================================================================
// computeNewFlows — Plaid path (§3a)
// ============================================================================

/**
 * Surface each stream as a new flow unless an existing flow already covers it
 * (rule 1 or 2). Tolerance candidates (rule 3) are surfaced as new with a
 * `mergeCandidate` hint, not suppressed.
 */
export function computeNewFlows(
  streams: PlaidAnalysisStream[],
  flows: CompareBudgetFlow[],
): AnalysisNewFlow[] {
  const newFlows: AnalysisNewFlow[] = [];
  for (const stream of streams) {
    const result = findExistingFlowForStream(stream, flows);
    if (result && 'match' in result) continue;

    const merchant = stream.merchantName || stream.description;
    const newFlow: AnalysisNewFlow = {
      nm: merchant.substring(0, 50),
      bnk: merchant.substring(0, 100),
      act: stream.accountName,
      cat: streamCategoryHint(stream),
      amt: Math.round(Math.abs(stream.lastAmount)),
      freq: plaidFrequencyToAnalysisFrequency(stream.frequency),
      rng: false,
      typ: stream.streamType === 'inflow' ? 'I' : 'E',
      pld: stream.streamId,
      reason: result
        ? `Detected as a recurring ${stream.frequency.toLowerCase()} charge — similar to existing flow "${result.candidate.nm}"`
        : `Detected as a recurring ${stream.frequency.toLowerCase()} charge from Plaid`,
    };
    if (result && 'candidate' in result) {
      // `flowId` is the wire key for the merge-candidate flow id.
      newFlow.mergeCandidate = {
        flowId: result.candidate.id,
        confidence: result.confidence,
      };
    }
    newFlows.push(newFlow);
  }
  return newFlows;
}

// ============================================================================
// computeAmountChanges — Plaid path (§3d)
// ============================================================================

/**
 * Suggest amount updates only when ALL of the following hold:
 *   - flow is not tracking (tracking caps aren't bills; over-cap is a Reports
 *     concern, see plan §2)
 *   - flow is linked to an active Plaid stream (we trust the stream's identity)
 *   - we have ≥3 stream transactions in the last 6 months (stability)
 *   - the median of those transactions drifts > max($10, 10%) from current
 *
 * The use of median rather than `lastAmount` is deliberate: a single Plaid
 * snapshot is brittle. The Progressive scenario from the bug report (one
 * unusually-large invoice) wouldn't trigger an update with median.
 */
export function computeAmountChanges(
  flows: CompareBudgetFlow[],
  streams: PlaidAnalysisStream[],
  transactions: CompareBudgetTransaction[],
  now: Date = new Date(),
): AnalysisUpdate[] {
  const updates: AnalysisUpdate[] = [];
  const streamById = new Map(streams.map((s) => [s.streamId, s]));
  for (const flow of flows) {
    if (flow.rng) continue;
    if (!flow.plaidStreamId) continue;
    const stream = streamById.get(flow.plaidStreamId);
    if (!stream) continue;

    const matches = filterTransactionsByFlowSignal(
      flow,
      transactions,
      now,
      STABILITY_LOOKBACK_DAYS,
    );
    if (matches.length < STABILITY_MIN_OBSERVATIONS) continue;

    const median = medianAmount(matches);
    if (!driftExceedsThreshold(flow.amt, median)) continue;

    updates.push({
      flowId: flow.id,
      currentAmt: flow.amt,
      suggestedAmt: median,
      reason: `Median of ${matches.length} recent ${stream.frequency.toLowerCase()} transactions is $${(median / 100).toFixed(2)}`,
    });
  }
  return updates;
}

// ============================================================================
// computeInactive — Plaid path (§3c)
// ============================================================================

/**
 * Flag flows that look inactive — no matching transactions in the lookback
 * window, AND no active Plaid stream covering them. Gated on coverage: if
 * the sync was partial or didn't fetch ≥90 days, we return [] rather than
 * risk delete-suggesting working flows on incomplete data.
 *
 * Two skip rules:
 *   - Flows linked to an active stream are protected by their pld → stream
 *     mapping (the canonical defense from `budget-analyze.routes.ts:280-284`).
 *   - Flows with neither pld nor a usable bnk/nm signal CAN'T be matched
 *     against transactions, so they never produce a removal — silent absence
 *     of evidence isn't evidence of absence.
 */
export function computeInactive(
  flows: CompareBudgetFlow[],
  streams: PlaidAnalysisStream[],
  transactions: CompareBudgetTransaction[],
  syncStatus: PlaidSyncStatus,
  now: Date = new Date(),
): AnalysisRemoval[] {
  if (!syncCoversRemovalWindow(syncStatus, now)) return [];

  const activeStreamIds = new Set(streams.map((s) => s.streamId));
  const removals: AnalysisRemoval[] = [];

  for (const flow of flows) {
    if (flow.rng) continue;
    if (flow.plaidStreamId && activeStreamIds.has(flow.plaidStreamId)) continue;

    const signal = flowSignal(flow);
    if (!meetsMinimumSignalLength(signal)) continue;

    const matches = filterTransactionsByFlowSignal(
      flow,
      transactions,
      now,
      REMOVAL_LOOKBACK_DAYS,
    );
    if (matches.length > 0) continue;

    removals.push({
      flowId: flow.id,
      reason: `No matching transactions in the last ${REMOVAL_LOOKBACK_DAYS} days`,
    });
  }
  return removals;
}

// ============================================================================
// Summary — ONE builder shared with the mobile results header:
// `buildCompareBudgetSummary` in @my-eb-app/shared (utils/compareBudgetSummary).
// ============================================================================

// ============================================================================
// Top-level orchestrators
// ============================================================================

/**
 * Plaid compare-budget: short ordered sequence of helper calls, so a reviewer
 * can see the full algorithm in <15 lines. No business logic lives here.
 * Always carries `firstOccurrences` (optional on the wire, where the file
 * and AI paths omit it).
 */
export function computeCompareBudgetForPlaid(
  input: CompareBudgetInput,
  now: Date = new Date(),
): BudgetAnalysisResponse & FirstOccurrenceResult {
  const newFlows = computeNewFlows(input.streams, input.budgetFlows);
  const updates = computeAmountChanges(
    input.budgetFlows,
    input.streams,
    input.recentTransactions,
    now,
  );
  const removals = computeInactive(
    input.budgetFlows,
    input.streams,
    input.recentTransactions,
    input.syncStatus,
    now,
  );
  const firstOccurrences = computeFirstOccurrences({
    transactions: input.recentTransactions,
    flows: input.budgetFlows,
    streams: input.streams,
  });
  const summary = buildCompareBudgetSummary(
    newFlows.length,
    updates.length,
    removals.length,
    firstOccurrences.firstOccurrences.length,
  );
  return { newFlows, updates, removals, summary, ...firstOccurrences };
}

// ============================================================================
// File path — deterministic where reliable, AI input gated by suppression
// ============================================================================

/**
 * File path: filter raw transactions through `findExistingFlowForTransaction`
 * before constructing the AI prompt. Returns the remainder — only
 * transactions that don't already match an existing flow's bnk/nm in the
 * same account. Without this, the file path reproduces the same fresh-budget
 * noise bug confirmed in plan v2.2.
 */
export function filterTransactionsForAIPrompt(
  transactions: CompareBudgetTransaction[],
  flows: CompareBudgetFlow[],
): CompareBudgetTransaction[] {
  return transactions.filter(
    (tx) => findExistingFlowForTransaction(tx, flows) === null,
  );
}

/**
 * File-path amount changes: same shape as the Plaid version, but the
 * "stable history" check runs against the uploaded transactions (not the
 * Plaid stream history). Flows without enough bnk-matched evidence surface
 * nothing — no AI fallback for amount judgement (see plan §3e).
 */
export function computeAmountChangesForFile(
  flows: CompareBudgetFlow[],
  transactions: CompareBudgetTransaction[],
  now: Date = new Date(),
): AnalysisUpdate[] {
  const updates: AnalysisUpdate[] = [];
  for (const flow of flows) {
    if (flow.rng) continue;
    const matches = filterTransactionsByFlowSignal(
      flow,
      transactions,
      now,
      STABILITY_LOOKBACK_DAYS,
    );
    if (matches.length < STABILITY_MIN_OBSERVATIONS) continue;
    const median = medianAmount(matches);
    if (!driftExceedsThreshold(flow.amt, median)) continue;
    updates.push({
      flowId: flow.id,
      currentAmt: flow.amt,
      suggestedAmt: median,
      reason: `Median of ${matches.length} matched transactions is $${(median / 100).toFixed(2)}`,
    });
  }
  return updates;
}

/**
 * File-path inactive detection: same shape as Plaid version. Uses uploaded
 * transactions for the no-matches check. Returns [] when the upload doesn't
 * cover ≥90 days (same suppression posture as Plaid §3c).
 */
export function computeInactiveForFile(
  flows: CompareBudgetFlow[],
  transactions: CompareBudgetTransaction[],
  now: Date = new Date(),
): AnalysisRemoval[] {
  if (transactions.length === 0) return [];
  const oldest = transactions.reduce(
    (acc, t) => (acc < t.date ? acc : t.date),
    transactions[0].date,
  );
  if (daysBetween(now, oldest) < REMOVAL_LOOKBACK_DAYS) return [];

  const removals: AnalysisRemoval[] = [];
  for (const flow of flows) {
    if (flow.rng) continue;
    const signal = flowSignal(flow);
    if (!meetsMinimumSignalLength(signal)) continue;
    const matches = filterTransactionsByFlowSignal(
      flow,
      transactions,
      now,
      REMOVAL_LOOKBACK_DAYS,
    );
    if (matches.length > 0) continue;
    removals.push({
      flowId: flow.id,
      reason: `No matching transactions in the last ${REMOVAL_LOOKBACK_DAYS} days`,
    });
  }
  return removals;
}

// ============================================================================
// Adapters — keep the rest of the codebase loosely coupled to the matcher.
// ============================================================================

/**
 * Convert a persisted Flow to the strict matcher input. Pulls `amt` and
 * `freq` from the first schedule. Defensive against schedules being absent —
 * flows without a schedule contribute nothing to amount-change suggestions.
 */
export function toCompareBudgetFlow(flow: FlowPersisted): CompareBudgetFlow {
  const sch = flow.sch?.[0];
  const amt = sch?.amt ?? 0;
  const freq: CompareBudgetFlow['freq'] = (() => {
    if (!sch) return null;
    if (!sch.rep) return 'one_time';
    if (sch.weekly && (sch.evy === 1 || !sch.evy)) return 'weekly';
    if (sch.weekly && sch.evy === 2) return 'biweekly';
    if (!sch.weekly && sch.dts?.length === 2) return 'semi_monthly';
    if (!sch.weekly && (sch.evy === 1 || !sch.evy)) return 'monthly';
    if (!sch.weekly && sch.evy === 3) return 'quarterly';
    if (!sch.weekly && sch.evy === 12) return 'annually';
    return 'monthly';
  })();
  return {
    id: flow.id,
    nm: flow.nm,
    act: flow.act,
    bnk: flow.bnk ?? null,
    rng: flow.rng ?? null,
    plaidStreamId: flow.plaidStreamId ?? null,
    amt,
    freq,
  };
}

/** Convert a synced Plaid transaction row to the matcher's transaction shape. */
export function toCompareBudgetTransaction(
  row: PlaidSyncedTransactionRow,
  budgetAccountId: string,
): CompareBudgetTransaction {
  return {
    date: row.date instanceof Date ? row.date : new Date(row.date),
    description: row.description,
    amount: row.amount,
    budgetAccountId,
  };
}
