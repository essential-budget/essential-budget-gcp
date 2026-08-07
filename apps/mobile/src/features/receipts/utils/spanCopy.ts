/**
 * Shared receipt-window copy helper (receipt-first workflow).
 *
 * "3 weeks" / "12 days" - a receipt span in round, human units. Used by the
 * Build review's basis lines and the Receipts journey card's progress copy so
 * the two surfaces can never describe the same window differently.
 */
export function describeSpan(spanDays: number): string {
  if (spanDays < 14) {
    return `${spanDays} day${spanDays === 1 ? '' : 's'}`;
  }
  const weeks = Math.round(spanDays / 7);
  return `${weeks} weeks`;
}
