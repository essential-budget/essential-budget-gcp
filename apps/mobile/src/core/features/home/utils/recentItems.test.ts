import { describe, it, expect } from 'vitest';
import { makeRecentId, splitRecentId } from './recentItems';

describe('makeRecentId / splitRecentId', () => {
  it('joins a budget and item id with a pipe separator', () => {
    expect(makeRecentId('b1', 'r2')).toBe('b1|r2');
  });

  it('splits on the first separator only (ids may contain none)', () => {
    expect(splitRecentId('b-1|r-2')).toEqual({
      budgetId: 'b-1',
      itemId: 'r-2',
    });
  });

  it('round-trips a budget + item id through encode then split', () => {
    const budgetId = 'budget-uuid';
    const itemId = 'item-uuid';
    expect(splitRecentId(makeRecentId(budgetId, itemId))).toEqual({
      budgetId,
      itemId,
    });
  });
});
