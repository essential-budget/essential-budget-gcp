/**
 * Group a list's items into display sections (shopping-list + recipes plan,
 * section 7.2).
 *
 * Two lenses over the same rows, chosen by the trip plan:
 *   - by aisle, for walking one store: unchecked items group by their
 *     `catHint` (the aisle hint the receipt recorded); items with no hint fall
 *     into a trailing "Other" aisle (honest on day one - the hint arrives once
 *     the user scans, cold-start doc);
 *   - by store, for a split trip: unchecked items group under the store where
 *     they are cheapest, with that section's subtotal; items no store can price
 *     fall into a trailing "Anywhere" section rather than being dropped.
 *
 * Either way, checked-off items collapse into one "Checked off" section at the
 * very end, the usual shopping-list "in the cart" affordance. Item order within
 * a section is the server's sort order (already applied), so this only buckets.
 */

import type {
  EnrichedShoppingListItem,
  ListStorePerItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

export const OTHER_AISLE = 'Other';
export const ANYWHERE_STORE = 'Anywhere';
export const CHECKED_KEY = '__checked__';
export const CHECKED_TITLE = 'Checked off';

export interface ItemGroup {
  key: string;
  title: string;
  items: EnrichedShoppingListItem[];
  /** Section subtotal in cents (store sections only). */
  subtotal?: number;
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

/**
 * Group unchecked items under the store where each is cheapest (the split trip
 * plan). `perItem` carries the winning store and its per-unit price for every
 * product the plan could price; a row's subtotal is that unit price times the
 * row's own quantity, so two rows of the same product each count once.
 *
 * The biggest stop leads (most items, then largest subtotal), so the section
 * order matches how the trip actually goes. Rows no store can price gather
 * under "Anywhere" at the end, ahead of "Checked off".
 */
export function groupItemsByStore(
  items: EnrichedShoppingListItem[],
  perItem: ListStorePerItem[],
): ItemGroup[] {
  const planned = new Map(perItem.map((p) => [p.prod, p]));
  const byStore = new Map<string, EnrichedShoppingListItem[]>();
  const subtotals = new Map<string, number>();
  const anywhere: EnrichedShoppingListItem[] = [];
  const checked: EnrichedShoppingListItem[] = [];

  for (const item of items) {
    if (item.chk) {
      checked.push(item);
      continue;
    }
    const plan = item.prod ? planned.get(item.prod) : undefined;
    if (!plan) {
      anywhere.push(item);
      continue;
    }
    const bucket = byStore.get(plan.store);
    if (bucket) bucket.push(item);
    else byStore.set(plan.store, [item]);
    subtotals.set(
      plan.store,
      (subtotals.get(plan.store) ?? 0) +
        Math.round(plan.price * (item.qty ?? 1)),
    );
  }

  const groups: ItemGroup[] = [...byStore.entries()]
    .map(([store, storeItems]) => ({
      key: store,
      title: store,
      items: storeItems,
      subtotal: subtotals.get(store) ?? 0,
    }))
    .sort(
      (a, b) =>
        b.items.length - a.items.length ||
        (b.subtotal ?? 0) - (a.subtotal ?? 0) ||
        a.title.localeCompare(b.title),
    );

  if (anywhere.length > 0) {
    groups.push({
      key: ANYWHERE_STORE,
      title: ANYWHERE_STORE,
      items: anywhere,
    });
  }
  if (checked.length > 0) {
    groups.push({ key: CHECKED_KEY, title: CHECKED_TITLE, items: checked });
  }
  return groups;
}
