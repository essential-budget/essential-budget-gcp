/**
 * Compare Budget telemetry
 *
 * Lightweight structured logs that downstream log scraping can consume.
 * Ships with Phase 1 so the Phase 4 "should we keep file-upload?" product
 * decision is data-driven, not opinion-driven. See plan §4 Phase 1.
 *
 * If we add a structured metrics helper later, swap the console.log calls
 * for the helper without changing call sites.
 */

const PREFIX = '[compare_budget.telemetry]';

export type CompareBudgetSource = 'plaid' | 'file';
export type CompareBudgetPath = 'plaid-deterministic' | 'file-hybrid' | 'ai';

export function recordCompareBudgetInvocation(payload: {
  source: CompareBudgetSource;
  path: CompareBudgetPath;
  hasResults: boolean;
  // firstOccurrence: charges seen only once (R004); 0 on the file and AI
  // paths, which never produce them.
  findingCounts: {
    new: number;
    update: number;
    removal: number;
    firstOccurrence: number;
  };
  correlationId: string;
}): void {
  console.log(PREFIX, 'invocation', JSON.stringify(payload));
}

export function recordAutoResolveInvocation(payload: {
  source: CompareBudgetSource | 'receipt';
  path: 'deterministic' | 'ai';
  matchCount: number;
  correlationId: string;
}): void {
  console.log(PREFIX, 'auto_resolve_invocation', JSON.stringify(payload));
}

/**
 * Receipt match telemetry (receipt plan 1, section 8): suggestion shown /
 * accepted / overridden / auto-attached / undone / none. The auto-attach
 * undo rate is the tuning signal for the auto-link confidence threshold
 * (7.3): tighten immediately if undo rates rise.
 */
export type ReceiptMatchEvent =
  | 'suggestion_shown'
  | 'suggestion_accepted'
  | 'suggestion_overridden'
  | 'auto_attached'
  | 'auto_attach_undone'
  | 'no_match';

export function recordReceiptMatchEvent(payload: {
  event: ReceiptMatchEvent;
  stage?: 'transaction' | 'merchant' | 'matcher';
  correlationId?: string;
}): void {
  console.log(PREFIX, 'receipt_match', JSON.stringify(payload));
}
