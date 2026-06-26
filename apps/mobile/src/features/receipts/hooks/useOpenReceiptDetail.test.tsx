/**
 * useOpenReceiptDetail (slice 5d-2): the single dismiss-then-navigate path every
 * modal host uses to open the full-page receipt detail. The page is a full route
 * and would render behind an open modal overlay, so the host must be dismissed
 * FIRST, then the navigation fires. A host that owns an unsaved-changes guard can
 * veto by resolving `false`, in which case the hook must NOT navigate (otherwise
 * the discard prompt is stranded over the already-changed route). These tests
 * prove the ordering, the path, and that the veto is honoured.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, fireEvent } from '@testing-library/react';

const { mockNavigate } = vi.hoisted(() => ({ mockNavigate: vi.fn() }));

vi.mock('@/core/hooks/useNavigation', () => ({
  useNavigation: () => ({ navigate: mockNavigate }),
}));

import { useOpenReceiptDetail } from './useOpenReceiptDetail';

const Harness: React.FC<{
  budgetId: string;
  dismissHost: () => boolean | void | Promise<boolean | void>;
  targetEvent?: { schId: string; pos: number };
}> = ({ budgetId, dismissHost, targetEvent }) => {
  const open = useOpenReceiptDetail(budgetId, dismissHost);
  return (
    <button data-testid="open" onClick={() => open('rc-9', targetEvent)}>
      open
    </button>
  );
};

beforeEach(() => {
  mockNavigate.mockReset();
});

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('useOpenReceiptDetail', () => {
  it('dismisses the host before navigating to the receipt detail page', async () => {
    const order: string[] = [];
    const dismissHost = vi.fn(() => {
      order.push('dismiss');
    });
    mockNavigate.mockImplementation(() => order.push('navigate'));

    const { getByTestId } = render(
      <Harness budgetId="b1" dismissHost={dismissHost} />,
    );
    fireEvent.click(getByTestId('open'));
    await flush();

    expect(dismissHost).toHaveBeenCalledTimes(1);
    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/receipts/rc-9',
    );
    // Dismiss must precede navigate so the page never renders behind the overlay.
    expect(order).toEqual(['dismiss', 'navigate']);
  });

  it('interpolates the receipt id passed at call time into the path', async () => {
    const { getByTestId } = render(
      <Harness budgetId="budget-xyz" dismissHost={vi.fn()} />,
    );
    fireEvent.click(getByTestId('open'));
    await flush();

    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/budget-xyz/receipts/rc-9',
    );
  });

  it('does NOT navigate when the host vetoes the dismissal (resolves false)', async () => {
    const dismissHost = vi.fn().mockResolvedValue(false);

    const { getByTestId } = render(
      <Harness budgetId="b1" dismissHost={dismissHost} />,
    );
    fireEvent.click(getByTestId('open'));
    await flush();

    expect(dismissHost).toHaveBeenCalledTimes(1);
    expect(mockNavigate).not.toHaveBeenCalled();
  });

  it('navigates when the host confirms the dismissal (resolves true)', async () => {
    const dismissHost = vi.fn().mockResolvedValue(true);

    const { getByTestId } = render(
      <Harness budgetId="b1" dismissHost={dismissHost} />,
    );
    fireEvent.click(getByTestId('open'));
    await flush();

    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/receipts/rc-9',
    );
  });

  it('carries a target event through to the detail path query (slice 8)', async () => {
    const { getByTestId } = render(
      <Harness
        budgetId="b1"
        dismissHost={vi.fn()}
        targetEvent={{ schId: 's-1', pos: 3 }}
      />,
    );
    fireEvent.click(getByTestId('open'));
    await flush();

    expect(mockNavigate).toHaveBeenCalledWith(
      '/tracker/budget/b1/receipts/rc-9?evSch=s-1&evPos=3',
    );
  });
});
