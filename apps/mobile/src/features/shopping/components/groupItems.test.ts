import { describe, it, expect } from 'vitest';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import { groupItemsByAisle, OTHER_AISLE, CHECKED_TITLE } from './groupItems';

function item(
  id: string,
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem {
  return {
    id,
    listId: 'l',
    bgt: 'b',
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
    ...over,
  };
}

describe('groupItemsByAisle', () => {
  it('groups unchecked items by aisle hint and collapses checked into one section', () => {
    const groups = groupItemsByAisle([
      item('milk', { catHint: 'Dairy' }),
      item('eggs', { catHint: 'Dairy' }),
      item('soda'), // no hint -> Other
      item('bread', { catHint: 'Bakery', chk: true }), // checked -> Checked off
    ]);

    expect(groups.map((g) => g.title)).toEqual([
      'Dairy',
      OTHER_AISLE,
      CHECKED_TITLE,
    ]);
    expect(groups[0].items.map((i) => i.id)).toEqual(['milk', 'eggs']);
    expect(groups[1].items.map((i) => i.id)).toEqual(['soda']);
    expect(groups[2].items.map((i) => i.id)).toEqual(['bread']);
  });

  it('pushes the catch-all Other aisle last even when seen first', () => {
    const groups = groupItemsByAisle([
      item('soda'), // Other, seen first
      item('milk', { catHint: 'Dairy' }),
    ]);
    expect(groups.map((g) => g.title)).toEqual(['Dairy', OTHER_AISLE]);
  });

  it('omits the checked section when nothing is checked', () => {
    const groups = groupItemsByAisle([item('milk', { catHint: 'Dairy' })]);
    expect(groups.map((g) => g.title)).toEqual(['Dairy']);
  });

  it('returns no groups for an empty list', () => {
    expect(groupItemsByAisle([])).toEqual([]);
  });
});
