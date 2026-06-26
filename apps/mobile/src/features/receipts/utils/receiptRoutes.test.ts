/**
 * receiptDetailPath tests (slice 5d): the single source of truth for the receipt
 * detail page route. Every open site interpolates budgetId + receiptId the same
 * way, so this proves the produced path matches the registered route shape.
 */

import { describe, it, expect } from 'vitest';
import { receiptDetailPath } from './receiptRoutes';

describe('receiptDetailPath', () => {
  it('interpolates the budget and receipt ids into the detail route', () => {
    expect(receiptDetailPath('b1', 'rc-1')).toBe(
      '/tracker/budget/b1/receipts/rc-1',
    );
  });

  it('keeps the two ids distinct (receipt id is not substituted for the budget)', () => {
    expect(receiptDetailPath('budget-xyz', 'receipt-abc')).toBe(
      '/tracker/budget/budget-xyz/receipts/receipt-abc',
    );
  });

  it('appends the target event as query params when opened from an event (slice 8)', () => {
    expect(receiptDetailPath('b1', 'rc-1', { schId: 's-1', pos: 2 })).toBe(
      '/tracker/budget/b1/receipts/rc-1?evSch=s-1&evPos=2',
    );
  });

  it('url-encodes a target event schedule id', () => {
    expect(receiptDetailPath('b1', 'rc-1', { schId: 's 1/x', pos: 0 })).toBe(
      '/tracker/budget/b1/receipts/rc-1?evSch=s+1%2Fx&evPos=0',
    );
  });
});
