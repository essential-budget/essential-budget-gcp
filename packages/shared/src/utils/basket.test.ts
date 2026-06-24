import { describe, it, expect } from 'vitest';
import { summarizeBasket, type BasketLine } from './basket';

describe('summarizeBasket', () => {
  it('returns a zeroed basket for no lines (never a fabricated total)', () => {
    expect(summarizeBasket([], 'USD')).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      cur: 'USD',
    });
  });

  it('totals only priced lines and counts the rest unpriced', () => {
    const lines: BasketLine[] = [
      { estSource: 'personal', lineTotal: 700 },
      { estSource: 'community', lineTotal: 250 },
      { estSource: 'manual', lineTotal: 100 },
      { estSource: 'none' }, // unpriced
    ];
    expect(summarizeBasket(lines, 'USD')).toEqual({
      total: 1050,
      pricedCount: 3,
      unpricedCount: 1,
      cur: 'USD',
    });
  });

  it('treats a missing lineTotal as unpriced even if the source is not none', () => {
    const lines: BasketLine[] = [
      { estSource: 'personal' }, // no lineTotal -> unpriced
      { estSource: 'personal', lineTotal: 500 },
    ];
    expect(summarizeBasket(lines, 'USD')).toEqual({
      total: 500,
      pricedCount: 1,
      unpricedCount: 1,
      cur: 'USD',
    });
  });

  it('excludes a source of none even if a lineTotal is present', () => {
    const lines: BasketLine[] = [{ estSource: 'none', lineTotal: 999 }];
    const result = summarizeBasket(lines, 'USD');
    expect(result.total).toBe(0);
    expect(result.unpricedCount).toBe(1);
  });

  it('carries the currency through', () => {
    expect(summarizeBasket([], 'EUR').cur).toBe('EUR');
  });
});
