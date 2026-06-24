/**
 * Group a list's items into aisle sections for display (shopping-list + recipes
 * plan, section 7.2 aisle grouping).
 *
 * Unchecked items are grouped by their `catHint` (the aisle hint the receipt
 * recorded); items with no hint fall into a trailing "Other" aisle (honest on
 * day one - the hint arrives once the user scans, cold-start doc). Checked-off
 * items collapse into one "Checked off" section at the very end, the usual
 * shopping-list "in the cart" affordance. Item order within a section is the
 * server's sort order (already applied), so this only buckets.
 */

import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';

export const OTHER_AISLE = 'Other';
export const CHECKED_KEY = '__checked__';
export const CHECKED_TITLE = 'Checked off';

export interface ItemGroup {
  key: string;
  title: string;
  items: EnrichedShoppingListItem[];
}

export function groupItemsByAisle(
  items: EnrichedShoppingListItem[],
): ItemGroup[] {
  const byAisle = new Map<string, EnrichedShoppingListItem[]>();
  const order: string[] = [];
  const checked: EnrichedShoppingListItem[] = [];

  for (const item of items) {
    if (item.chk) {
      checked.push(item);
      continue;
    }
    const aisle = item.catHint?.trim() || OTHER_AISLE;
    let bucket = byAisle.get(aisle);
    if (!bucket) {
      bucket = [];
      byAisle.set(aisle, bucket);
      order.push(aisle);
    }
    bucket.push(item);
  }

  // Keep first-seen aisle order, but push the catch-all "Other" to the end.
  order.sort((a, b) => Number(a === OTHER_AISLE) - Number(b === OTHER_AISLE));

  const groups: ItemGroup[] = order.map((aisle) => ({
    key: aisle,
    title: aisle,
    items: byAisle.get(aisle)!,
  }));

  if (checked.length > 0) {
    groups.push({ key: CHECKED_KEY, title: CHECKED_TITLE, items: checked });
  }
  return groups;
}
