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
): string {
  const parts: string[] = [];
  if (newCount > 0)
    parts.push(`${newCount} new charge${newCount === 1 ? '' : 's'}`);
  if (updateCount > 0)
    parts.push(`${updateCount} budget update${updateCount === 1 ? '' : 's'}`);
  if (removalCount > 0)
    parts.push(`${removalCount} inactive flow${removalCount === 1 ? '' : 's'}`);
  if (parts.length === 0) return '';
  if (parts.length === 1) return `Found ${parts[0]}.`;
  if (parts.length === 2) return `Found ${parts[0]} and ${parts[1]}.`;
  return `Found ${parts[0]}, ${parts[1]}, and ${parts[2]}.`;
}
