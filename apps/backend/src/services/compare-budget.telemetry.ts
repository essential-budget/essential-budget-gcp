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
export type CompareBudgetTier = 'integrated' | 'byoai';
export type CompareBudgetPath = 'plaid-deterministic' | 'file-hybrid' | 'ai';

export function recordCompareBudgetInvocation(payload: {
  source: CompareBudgetSource;
  tier: CompareBudgetTier;
  path: CompareBudgetPath;
  hasResults: boolean;
  findingCounts: { new: number; update: number; removal: number };
  correlationId: string;
}): void {
  console.log(PREFIX, 'invocation', JSON.stringify(payload));
}

export function recordAutoResolveInvocation(payload: {
  source: CompareBudgetSource;
  tier: CompareBudgetTier;
  path: 'deterministic' | 'ai';
  matchCount: number;
  correlationId: string;
}): void {
  console.log(PREFIX, 'auto_resolve_invocation', JSON.stringify(payload));
}
