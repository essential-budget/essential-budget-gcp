/**
 * Pure unit tests for receipt close-out matching (shopping-list plan 7.2, Phase
 * 3). No database: lines + open items in, matches out.
 */

import { describe, test, expect } from 'bun:test';
import {
  matchReceiptLinesToItems,
  normalizeForMatch,
  type CloseoutLine,
  type CloseoutItem,
} from '../shopping/closeout.compute';

const line = (over: Partial<CloseoutLine>): CloseoutLine => ({
  prod: null,
  taxonomyVer: 1,
  name: null,
  effPrice: 100,
  ...over,
});
const item = (over: Partial<CloseoutItem> & { id: string }): CloseoutItem => ({
  prod: null,
  taxonomyVer: 1,
  nm: 'Item',
  ...over,
});

describe('matchReceiptLinesToItems', () => {
  test('matches by product_canonical within the same taxonomy version', () => {
    const m = matchReceiptLinesToItems(
      [line({ prod: 'milk', effPrice: 299 })],
      [item({ id: 'a', prod: 'milk' }), item({ id: 'b', prod: 'eggs' })],
    );
    expect(m).toEqual([{ itemId: 'a', actualUnitPrice: 299 }]);
  });

  test('does NOT match a canonical from a different taxonomy version', () => {
    const m = matchReceiptLinesToItems(
      [line({ prod: 'milk', taxonomyVer: 2 })],
      [item({ id: 'a', prod: 'milk', taxonomyVer: 1 })],
    );
    expect(m).toEqual([]);
  });

  test('falls back to exact normalized-name match for unkeyed lines', () => {
    const m = matchReceiptLinesToItems(
      [line({ prod: null, name: 'Whole Milk!!', effPrice: 350 })],
      [item({ id: 'a', prod: null, nm: 'whole milk' })],
    );
    expect(m).toEqual([{ itemId: 'a', actualUnitPrice: 350 }]);
  });

  test('a receipt line and an open item each match at most once', () => {
    const m = matchReceiptLinesToItems(
      [
        line({ prod: 'milk', effPrice: 100 }),
        line({ prod: 'milk', effPrice: 200 }),
      ],
      [item({ id: 'a', prod: 'milk' })],
    );
    expect(m).toEqual([{ itemId: 'a', actualUnitPrice: 100 }]); // second line finds no free item
  });

  test('canonical pass wins before the name pass consumes the item', () => {
    // A name-only line and a canonical line both could take item 'a'; canonical
    // runs first, so the name line is left unmatched.
    const m = matchReceiptLinesToItems(
      [
        line({ prod: null, name: 'milk' }),
        line({ prod: 'milk', effPrice: 250 }),
      ],
      [item({ id: 'a', prod: 'milk', nm: 'milk' })],
    );
    expect(m).toEqual([{ itemId: 'a', actualUnitPrice: 250 }]);
  });

  test('no high-confidence match leaves the item alone', () => {
    const m = matchReceiptLinesToItems(
      [line({ prod: 'soda', name: 'Mystery Snack' })],
      [item({ id: 'a', prod: 'milk', nm: 'milk' })],
    );
    expect(m).toEqual([]);
  });

  test('normalizeForMatch lowercases, strips punctuation, collapses space', () => {
    expect(normalizeForMatch('  Whole  Milk! ')).toBe('whole milk');
    expect(normalizeForMatch('')).toBeNull();
    expect(normalizeForMatch(null)).toBeNull();
  });
});
