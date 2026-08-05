/**
 * useTripPlan: loads the per-store comparison, remembers the shopper's chosen
 * trip per list on this device, and refuses to apply a remembered plan the
 * current basket can no longer support.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';
import type {
  EnrichedShoppingListItem,
  ListStoreComparison,
} from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => ({
  getStoreComparison: vi.fn(),
}));

vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: { getStoreComparison: h.getStoreComparison },
}));

import { useTripPlan, basketSignature } from './useTripPlan';

const comparison = (
  over: Partial<ListStoreComparison> = {},
): ListStoreComparison => ({
  state: 'ready',
  cur: 'USD',
  basketCount: 1,
  pricedCount: 1,
  cheapestStore: 'Kroger',
  cheapestStoreTotal: 300,
  cheapestStoreCoverage: 1,
  splitTotal: 280,
  savedBySplitting: 20,
  perItem: [],
  stores: [],
  ...over,
});

function item(
  id: string,
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem {
  return {
    id,
    listId: 'l1',
    bgt: 'b1',
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
    ...over,
  };
}

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  h.getStoreComparison.mockResolvedValue(comparison());
});

describe('basketSignature', () => {
  it('changes when a quantity changes', () => {
    expect(basketSignature([item('a', { prod: 'milk', qty: 1 })])).not.toBe(
      basketSignature([item('a', { prod: 'milk', qty: 2 })]),
    );
  });

  it('changes when an item is checked off, since the server prices what is left', () => {
    expect(basketSignature([item('a', { prod: 'milk' })])).not.toBe(
      basketSignature([item('a', { prod: 'milk', chk: true })]),
    );
  });

  it('is stable when nothing relevant moved', () => {
    expect(basketSignature([item('a', { prod: 'milk' })])).toBe(
      basketSignature([item('a', { prod: 'milk', nm: 'renamed' })]),
    );
  });
});

describe('useTripPlan', () => {
  it('loads the comparison for the open list', async () => {
    const { result } = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() => expect(result.current.comparison).not.toBeNull());
    expect(h.getStoreComparison).toHaveBeenCalledWith('b1', 'l1');
  });

  it('leaves the list working when the comparison fails', async () => {
    h.getStoreComparison.mockRejectedValueOnce(new Error('offline'));
    const { result } = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() => expect(h.getStoreComparison).toHaveBeenCalled());
    expect(result.current.comparison).toBeNull();
    expect(result.current.plan).toBeNull();
  });

  it('remembers the chosen plan for that list', async () => {
    const { result, unmount } = renderHook(() =>
      useTripPlan('b1', 'l1', 'sig'),
    );
    await waitFor(() => expect(result.current.comparison).not.toBeNull());

    act(() => result.current.setPlan('split'));
    await waitFor(() => expect(result.current.plan).toBe('split'));
    unmount();

    const second = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() =>
      expect(second.result.current.comparison).not.toBeNull(),
    );
    expect(second.result.current.plan).toBe('split');
  });

  it('keeps each list plan separate', async () => {
    const first = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() => expect(first.result.current.comparison).not.toBeNull());
    act(() => first.result.current.setPlan('onestop'));

    const second = renderHook(() => useTripPlan('b1', 'l2', 'sig'));
    await waitFor(() =>
      expect(second.result.current.comparison).not.toBeNull(),
    );
    expect(second.result.current.plan).toBeNull();
  });

  it('clearing the plan forgets it', async () => {
    const { result } = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() => expect(result.current.comparison).not.toBeNull());

    act(() => result.current.setPlan('split'));
    await waitFor(() => expect(result.current.plan).toBe('split'));
    act(() => result.current.setPlan(null));
    await waitFor(() => expect(result.current.plan).toBeNull());
    expect(localStorage.getItem('shopping.trip.l1')).toBeNull();
  });

  it('does not apply a remembered plan the basket can no longer support', async () => {
    localStorage.setItem('shopping.trip.l1', 'split');
    h.getStoreComparison.mockResolvedValue(comparison({ state: 'sparse' }));

    const { result } = renderHook(() => useTripPlan('b1', 'l1', 'sig'));
    await waitFor(() => expect(result.current.comparison).not.toBeNull());
    expect(result.current.plan).toBeNull();
  });

  it('reprices when the basket signature changes', async () => {
    const { rerender } = renderHook(({ sig }) => useTripPlan('b1', 'l1', sig), {
      initialProps: { sig: 'a' },
    });
    await waitFor(() => expect(h.getStoreComparison).toHaveBeenCalledTimes(1));
    rerender({ sig: 'b' });
    await waitFor(() => expect(h.getStoreComparison).toHaveBeenCalledTimes(2));
  });
});
