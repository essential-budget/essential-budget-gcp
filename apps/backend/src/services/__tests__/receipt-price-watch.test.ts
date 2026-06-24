/**
 * pickNewLow unit tests (receipt Plan 2, 2.0c): the pure "did this scan beat a
 * prior minimum" decision. A product with no prior observation is never a "new
 * low you've seen"; ties break by product name for determinism.
 */

import { describe, test, expect } from 'bun:test';
import {
  pickNewLow,
  type NewLowCandidate,
} from '../receipt-price-watch.compute';

const cand = (prod: string, price: number): NewLowCandidate => ({
  prod,
  price,
  name: prod,
});

describe('pickNewLow', () => {
  test('returns a product that beat its prior minimum', () => {
    const r = pickNewLow([cand('milk', 280)], new Map([['milk', 300]]));
    expect(r?.prod).toBe('milk');
    expect(r?.price).toBe(280);
  });

  test('null when nothing is below its prior minimum (equal does not count)', () => {
    expect(
      pickNewLow([cand('milk', 300)], new Map([['milk', 300]])),
    ).toBeNull();
    expect(
      pickNewLow([cand('milk', 320)], new Map([['milk', 300]])),
    ).toBeNull();
  });

  test('a product with no prior observation is not a new low', () => {
    expect(pickNewLow([cand('milk', 100)], new Map())).toBeNull();
  });

  test('a non-positive prior minimum is ignored', () => {
    expect(pickNewLow([cand('milk', 100)], new Map([['milk', 0]]))).toBeNull();
  });

  test('biggest absolute drop wins; product name breaks ties', () => {
    const mins = new Map([
      ['milk', 300],
      ['eggs', 250],
      ['bread', 210],
    ]);
    // milk drop 50, eggs drop 50 (tie -> 'eggs' < 'milk'), bread drop 10
    const r = pickNewLow(
      [cand('milk', 250), cand('eggs', 200), cand('bread', 200)],
      mins,
    );
    expect(r?.prod).toBe('eggs');
  });
});
