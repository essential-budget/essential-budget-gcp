import { describe, it, expect } from 'vitest';
import type {
  EnrichedShoppingListItem,
  ListStorePerItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  groupItemsByAisle,
  groupItemsByStore,
  ANYWHERE_STORE,
  OTHER_AISLE,
  CHECKED_TITLE,
} from './groupItems';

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

function planned(prod: string, store: string, price: number): ListStorePerItem {
  return {
    prod,
    name: prod,
    unit: null,
    store,
    qty: 1,
    price,
    lineTotal: price,
    onestopPrice: null,
  };
}

describe('groupItemsByStore', () => {
  it('groups unchecked items under the store where each is cheapest', () => {
    const groups = groupItemsByStore(
      [
        item('milk', { prod: 'milk' }),
        item('eggs', { prod: 'eggs' }),
        item('beef', { prod: 'beef' }),
      ],
      [
        planned('milk', 'Aldi', 280),
        planned('eggs', 'Kroger', 250),
        planned('beef', 'Aldi', 600),
      ],
    );

    // Aldi carries two of the three, so it leads.
    expect(groups.map((g) => g.title)).toEqual(['Aldi', 'Kroger']);
    expect(groups[0].items.map((i) => i.id)).toEqual(['milk', 'beef']);
    expect(groups[0].subtotal).toBe(880);
    expect(groups[1].subtotal).toBe(250);
  });

  it('multiplies each row subtotal by its own quantity', () => {
    const groups = groupItemsByStore(
      [item('milk', { prod: 'milk', qty: 3 })],
      [planned('milk', 'Aldi', 280)],
    );
    expect(groups[0].subtotal).toBe(840);
  });

  it('counts two rows of the same product separately', () => {
    const groups = groupItemsByStore(
      [
        item('milk-a', { prod: 'milk', qty: 2 }),
        item('milk-b', { prod: 'milk', qty: 1 }),
      ],
      [planned('milk', 'Aldi', 280)],
    );
    expect(groups[0].items).toHaveLength(2);
    expect(groups[0].subtotal).toBe(840);
  });

  it('gathers unpriceable rows under Anywhere, before Checked off', () => {
    const groups = groupItemsByStore(
      [
        item('milk', { prod: 'milk' }),
        item('caviar', { prod: 'caviar' }), // no store prices it
        item('soda'), // no canonical product at all
        item('bread', { prod: 'bread', chk: true }),
      ],
      [planned('milk', 'Aldi', 280)],
    );

    expect(groups.map((g) => g.title)).toEqual([
      'Aldi',
      ANYWHERE_STORE,
      CHECKED_TITLE,
    ]);
    expect(groups[1].items.map((i) => i.id)).toEqual(['caviar', 'soda']);
    expect(groups[1].subtotal).toBeUndefined();
  });

  it('breaks a tie on item count by the larger subtotal', () => {
    const groups = groupItemsByStore(
      [item('milk', { prod: 'milk' }), item('eggs', { prod: 'eggs' })],
      [planned('milk', 'Aldi', 280), planned('eggs', 'Kroger', 900)],
    );
    expect(groups.map((g) => g.title)).toEqual(['Kroger', 'Aldi']);
  });

  it('returns no groups for an empty list', () => {
    expect(groupItemsByStore([], [])).toEqual([]);
  });
});
