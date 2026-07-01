/**
 * Unit tests for the digest-specific helpers added when the presentation logic
 * was extracted from NotificationItem. Title/description/icon coverage lives in
 * NotificationItem.test.tsx (which imports the same re-exported helpers).
 */

import { describe, it, expect } from 'vitest';
import {
  getDigestBills,
  groupBillsByBudget,
  formatCents,
} from './notificationPresentation';
import type {
  Notification,
  BillDueDigestData,
} from '@my-eb-app/shared/schemas';

const bill = (
  over: Partial<BillDueDigestData['bills'][number]>,
): BillDueDigestData['bills'][number] => ({
  budgetId: 'b1',
  budgetName: 'Budget One',
  itemId: 'i1',
  itemName: 'A bill',
  amount: 100,
  dueDate: '2026-01-01',
  ...over,
});

describe('getDigestBills', () => {
  it('returns [] for non-digest notifications', () => {
    const n = { type: 'system', data: {} } as unknown as Notification;
    expect(getDigestBills(n)).toEqual([]);
  });

  it('tolerates a digest with no bills field (legacy/blank data)', () => {
    const n = { type: 'bill_due_digest', data: {} } as unknown as Notification;
    expect(getDigestBills(n)).toEqual([]);
  });

  it('returns the typed bills array for a digest', () => {
    const n = {
      type: 'bill_due_digest',
      data: { bills: [bill({}), bill({ itemId: 'i2' })] },
    } as unknown as Notification;
    expect(getDigestBills(n)).toHaveLength(2);
  });
});

describe('groupBillsByBudget', () => {
  it('groups by budget, subtotals per group, and preserves budget order', () => {
    const groups = groupBillsByBudget([
      bill({ budgetId: 'b1', budgetName: 'One', itemId: 'i1', amount: 100 }),
      bill({ budgetId: 'b2', budgetName: 'Two', itemId: 'i2', amount: 200 }),
      bill({ budgetId: 'b1', budgetName: 'One', itemId: 'i3', amount: 300 }),
    ]);

    expect(groups.map((g) => g.budgetId)).toEqual(['b1', 'b2']);
    expect(groups[0].total).toBe(400); // 100 + 300, never mixed with b2
    expect(groups[1].total).toBe(200);
    expect(groups[0].bills).toHaveLength(2);
  });

  it('returns an empty array for no bills', () => {
    expect(groupBillsByBudget([])).toEqual([]);
  });
});

describe('formatCents', () => {
  it('formats integer cents as USD major units', () => {
    expect(formatCents(131500)).toBe('$1,315.00');
    expect(formatCents(2412)).toBe('$24.12');
  });
});
