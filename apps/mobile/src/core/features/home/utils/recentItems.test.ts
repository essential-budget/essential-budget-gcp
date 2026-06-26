import { describe, it, expect } from 'vitest';
import { flattenRecent, splitRecentId, recencyOf } from './recentItems';

describe('flattenRecent', () => {
  const rows = [
    {
      budgetId: 'b1',
      items: [
        { id: 'r1', n: 'Older', t: 100 },
        { id: 'r2', n: 'Newest', t: 300 },
      ],
    },
    { budgetId: 'b2', items: [{ id: 'r3', n: 'Middle', t: 200 }] },
  ];
  const pick = (i: { id: string; n: string; t: number }) => ({
    id: i.id,
    label: i.n,
    recency: i.t,
  });

  it('flattens across budgets, sorts by recency desc, and encodes the id', () => {
    expect(flattenRecent(rows, pick)).toEqual([
      { id: 'b1|r2', label: 'Newest' },
      { id: 'b2|r3', label: 'Middle' },
      { id: 'b1|r1', label: 'Older' },
    ]);
  });

  it('caps at the limit', () => {
    expect(flattenRecent(rows, pick, 2)).toEqual([
      { id: 'b1|r2', label: 'Newest' },
      { id: 'b2|r3', label: 'Middle' },
    ]);
  });

  it('returns empty for no rows', () => {
    expect(flattenRecent([], pick)).toEqual([]);
  });
});

describe('splitRecentId', () => {
  it('splits on the first separator only (ids may contain none)', () => {
    expect(splitRecentId('b-1|r-2')).toEqual({
      budgetId: 'b-1',
      itemId: 'r-2',
    });
  });
});

describe('recencyOf', () => {
  it('parses dates/strings and sorts unparseable values last', () => {
    expect(recencyOf('2026-06-26T00:00:00Z')).toBeGreaterThan(0);
    expect(recencyOf(undefined)).toBe(0);
    expect(recencyOf('not-a-date')).toBe(0);
  });
});
