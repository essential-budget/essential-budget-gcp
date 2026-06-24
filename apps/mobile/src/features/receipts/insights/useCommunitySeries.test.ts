/**
 * useCommunitySeries tests (Plan 2.5 correction): fetches the weekly series for
 * the selected product/geo, refetches when either changes, skips fetching when
 * there is no product, and degrades to a suppressed series on error (never
 * invents data).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import type { CommunityProductSeries } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetSeries } = vi.hoisted(() => ({ mockGetSeries: vi.fn() }));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: { getCommunitySeries: mockGetSeries },
}));

import { useCommunitySeries } from './useCommunitySeries';

const SERIES: CommunityProductSeries = {
  product: 'milk',
  level: 'P',
  unit: 'gal',
  weeks: [
    {
      week: '2026-05-04',
      median: 290,
      p25: 280,
      p75: 300,
      meetsThreshold: true,
    },
  ],
  suppressed: false,
};

beforeEach(() => {
  mockGetSeries.mockReset().mockResolvedValue(SERIES);
});

describe('useCommunitySeries', () => {
  it('does not fetch when there is no product', () => {
    const { result } = renderHook(() => useCommunitySeries('b1', null));
    expect(mockGetSeries).not.toHaveBeenCalled();
    expect(result.current.data).toBeNull();
  });

  it('fetches for the product + geo and exposes the series', async () => {
    const { result } = renderHook(() => useCommunitySeries('b1', 'milk', 'S'));
    await waitFor(() => expect(result.current.data).toBe(SERIES));
    expect(mockGetSeries).toHaveBeenCalledWith('b1', 'milk', 'S');
  });

  it('refetches when the product changes', async () => {
    const { rerender } = renderHook(
      ({ p }: { p: string }) => useCommunitySeries('b1', p),
      { initialProps: { p: 'milk' } },
    );
    await waitFor(() =>
      expect(mockGetSeries).toHaveBeenCalledWith('b1', 'milk'),
    );
    rerender({ p: 'bread' });
    await waitFor(() =>
      expect(mockGetSeries).toHaveBeenCalledWith('b1', 'bread'),
    );
  });

  it('falls back to a suppressed series on error', async () => {
    mockGetSeries.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useCommunitySeries('b1', 'milk'));
    await waitFor(() => expect(result.current.data?.suppressed).toBe(true));
    expect(result.current.data?.weeks).toHaveLength(0);
  });
});
