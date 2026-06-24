/**
 * useStoreGrid tests (Plan 2.5 / P3): fetches the store cheat-sheet only when
 * enabled (the chart is eligible), refetches on a matching receipts change, and
 * degrades to an empty grid on error.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { Subject } from 'rxjs';
import type { StoreGrid } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetStoreGrid, holder } = vi.hoisted(() => ({
  mockGetStoreGrid: vi.fn(),
  holder: { subject: null as Subject<string | null> | null },
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getStoreGrid: mockGetStoreGrid,
    get receiptsChanged$() {
      return holder.subject;
    },
  },
}));

import { useStoreGrid } from './useStoreGrid';

const GRID: StoreGrid = {
  eligible: true,
  stores: ['Kroger'],
  rows: [
    {
      prod: 'milk',
      name: 'Milk',
      unit: 'gal',
      byStore: { Kroger: 295 },
      areaMedian: 303,
    },
  ],
};

let changed: Subject<string | null>;

beforeEach(() => {
  mockGetStoreGrid.mockReset().mockResolvedValue(GRID);
  changed = new Subject<string | null>();
  holder.subject = changed;
});

describe('useStoreGrid', () => {
  it('does not fetch while disabled (chart not eligible)', () => {
    const { result } = renderHook(() => useStoreGrid('b1', false));
    expect(mockGetStoreGrid).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
  });

  it('fetches when enabled', async () => {
    const { result } = renderHook(() => useStoreGrid('b1', true));
    await waitFor(() => expect(result.current.data).toBe(GRID));
    expect(mockGetStoreGrid).toHaveBeenCalledWith('b1');
  });

  it('refetches on a matching-budget receipts change', async () => {
    renderHook(() => useStoreGrid('b1', true));
    await waitFor(() => expect(mockGetStoreGrid).toHaveBeenCalledTimes(1));
    changed.next('b1');
    await waitFor(() => expect(mockGetStoreGrid).toHaveBeenCalledTimes(2), {
      timeout: 2500,
    });
  });

  it('falls back to an empty grid on error', async () => {
    mockGetStoreGrid.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useStoreGrid('b1', true));
    await waitFor(() => expect(result.current.data?.rows).toHaveLength(0));
    expect(result.current.data?.eligible).toBe(false);
  });

  it('passes the chosen geo level through and refetches when it changes', async () => {
    const { rerender } = renderHook(
      ({ geo }: { geo: 'S' | 'N' }) => useStoreGrid('b1', true, geo),
      { initialProps: { geo: 'S' as 'S' | 'N' } },
    );
    await waitFor(() =>
      expect(mockGetStoreGrid).toHaveBeenCalledWith('b1', 'S'),
    );
    rerender({ geo: 'N' });
    await waitFor(() =>
      expect(mockGetStoreGrid).toHaveBeenCalledWith('b1', 'N'),
    );
  });
});
