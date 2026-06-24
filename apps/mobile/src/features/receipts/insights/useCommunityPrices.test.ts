/**
 * useCommunityPrices tests (Plan 2.5): mount fetch + the live-refresh wiring
 * (a receiptsChanged$ event for this budget, or a null global invalidation,
 * refetches after the debounce; another budget does not), and the error
 * fallback to the LOCKED state (never silently surfaces pooled data on error).
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { Subject } from 'rxjs';
import type { CommunityDashboard } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetCommunity, holder } = vi.hoisted(() => ({
  mockGetCommunity: vi.fn(),
  holder: { subject: null as Subject<string | null> | null },
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getCommunityDashboard: mockGetCommunity,
    get receiptsChanged$() {
      return holder.subject;
    },
  },
}));

import { useCommunityPrices } from './useCommunityPrices';

const DASH: CommunityDashboard = {
  access: { sharing: true, hasRecentReceipt: true, eligible: true },
  area: { country: 'US', state: 'ID', city: 'Boise', postal: '83702' },
  level: null,
  availableLevels: [],
  areaProgressPercent: null,
  comparisons: [],
  summary: null,
};

let changed: Subject<string | null>;

beforeEach(() => {
  mockGetCommunity.mockReset().mockResolvedValue(DASH);
  changed = new Subject<string | null>();
  holder.subject = changed;
});

describe('useCommunityPrices', () => {
  it('fetches once on mount', async () => {
    const { result } = renderHook(() => useCommunityPrices('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGetCommunity).toHaveBeenCalledWith('b1');
    expect(result.current.data).toBe(DASH);
  });

  it('refetches on a matching-budget change and on a null invalidation', async () => {
    renderHook(() => useCommunityPrices('b1'));
    await waitFor(() => expect(mockGetCommunity).toHaveBeenCalledTimes(1));

    changed.next('b1');
    await waitFor(() => expect(mockGetCommunity).toHaveBeenCalledTimes(2), {
      timeout: 2500,
    });

    changed.next(null);
    await waitFor(() => expect(mockGetCommunity).toHaveBeenCalledTimes(3), {
      timeout: 2500,
    });
  });

  it('ignores changes for a different budget', async () => {
    renderHook(() => useCommunityPrices('b1'));
    await waitFor(() => expect(mockGetCommunity).toHaveBeenCalledTimes(1));
    changed.next('other');
    await new Promise((r) => setTimeout(r, 900));
    expect(mockGetCommunity).toHaveBeenCalledTimes(1);
  });

  it('falls back to the LOCKED state on error (never surfaces pooled data)', async () => {
    mockGetCommunity.mockReset().mockRejectedValue(new Error('boom'));
    const { result } = renderHook(() => useCommunityPrices('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.data?.access.eligible).toBe(false);
    expect(result.current.data?.comparisons).toEqual([]);
  });
});
