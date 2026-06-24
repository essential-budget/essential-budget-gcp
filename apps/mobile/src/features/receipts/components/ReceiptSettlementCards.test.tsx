/**
 * Unit tests: ReceiptSettlementCards (receipt plan 1, 7.7). The reconcile-check
 * effect keys on the `transactions` prop reference, so the parent
 * (MatchReviewModal) memoizes that array. This test pins the contract: a
 * re-render with the SAME (memoized) reference must NOT re-POST reconcile-check
 * (which would discard the user's optimistic card removals); a genuinely new
 * array does re-fetch.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render } from '@testing-library/react';

const { mockReconcileCheck } = vi.hoisted(() => ({
  mockReconcileCheck: vi.fn(),
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { reconcileCheck: mockReconcileCheck },
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('./ItemizeReceiptDialog', () => ({
  formatCents: (cents?: number) => `$${((cents ?? 0) / 100).toFixed(2)}`,
}));

import ReceiptSettlementCards from './ReceiptSettlementCards';

const txns = [
  { hash: 'h1', date: '2026-06-01', description: 'Cafe', amount: 1200 },
];

beforeEach(() => {
  mockReconcileCheck.mockReset().mockResolvedValue([]);
});

describe('ReceiptSettlementCards reconcile-check stability', () => {
  it('does not re-fire reconcile-check when re-rendered with the same transactions reference', async () => {
    const { rerender } = render(
      <ReceiptSettlementCards budgetId="b-1" transactions={txns} />,
    );
    await Promise.resolve();
    expect(mockReconcileCheck).toHaveBeenCalledTimes(1);

    // Same reference (what the parent's useMemo guarantees across renders):
    // the effect must not run again.
    rerender(<ReceiptSettlementCards budgetId="b-1" transactions={txns} />);
    await Promise.resolve();
    expect(mockReconcileCheck).toHaveBeenCalledTimes(1);
  });

  it('does re-fire when the transactions array actually changes', async () => {
    const { rerender } = render(
      <ReceiptSettlementCards budgetId="b-1" transactions={txns} />,
    );
    await Promise.resolve();
    expect(mockReconcileCheck).toHaveBeenCalledTimes(1);

    rerender(
      <ReceiptSettlementCards
        budgetId="b-1"
        transactions={[
          { hash: 'h2', date: '2026-06-02', description: 'Store', amount: 999 },
        ]}
      />,
    );
    await Promise.resolve();
    expect(mockReconcileCheck).toHaveBeenCalledTimes(2);
  });
});
