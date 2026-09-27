/**
 * Compare Budget summary sentence.
 *
 * ONE builder for the "Found N ..." headline shared by:
 * - the backend deterministic Plaid path (`compare-budget.deterministic.ts`),
 *   which persists the sentence in the analyze response `summary` key, and
 * - the mobile results header (`CompareBudgetResults.tsx`), which rebuilds it
 *   live from the visible counts as the user dismisses rows.
 *
 * The two copies previously lived in both layers with a "must match" comment;
 * extracting the single source of truth is the same drift-kill as the shared
 * ResolveConfirmDialog (slice 2.2 review round 1).
 */
export function buildCompareBudgetSummary(
  newCount: number,
  updateCount: number,
  removalCount: number,
  // Charges seen only once (R004). Optional so every three-count caller, and
  // every path that never produces first occurrences, reads exactly as before.
  firstOccurrenceCount = 0,
): string {
  const parts: string[] = [];
  if (newCount > 0)
    parts.push(`${newCount} new charge${newCount === 1 ? '' : 's'}`);
  if (updateCount > 0)
    parts.push(`${updateCount} budget update${updateCount === 1 ? '' : 's'}`);
  if (removalCount > 0)
    parts.push(`${removalCount} inactive flow${removalCount === 1 ? '' : 's'}`);
  if (firstOccurrenceCount > 0)
    parts.push(
      `${firstOccurrenceCount} payment${firstOccurrenceCount === 1 ? '' : 's'} seen once`,
    );
  if (parts.length === 0) return '';
  if (parts.length === 1) return `Found ${parts[0]}.`;
  if (parts.length === 2) return `Found ${parts[0]} and ${parts[1]}.`;
  // Three or more: serial list with a final "and" (American English).
  return `Found ${parts.slice(0, -1).join(', ')}, and ${parts[parts.length - 1]}.`;
}
