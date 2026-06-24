/**
 * useReceiptInsights tests (Plan 2, Phase 2.0b): mount fetch plus the live
 * refresh wiring - a receiptsChanged$ event for THIS budget (or a null global
 * invalidation) refetches after the debounce; an event for another budget does
 * not. Uses a real rxjs Subject and real timers so the debounce is exercised.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';
import { Subject } from 'rxjs';
import type { ReceiptInsightsDashboard } from '@my-eb-app/shared/schemas/budget-tracker';

const { mockGetInsights, holder } = vi.hoisted(() => ({
  mockGetInsights: vi.fn(),
  holder: { subject: null as Subject<string | null> | null },
}));

vi.mock('../services/ReceiptApiService', () => ({
  receiptApiService: {
    getInsights: mockGetInsights,
    get receiptsChanged$() {
      return holder.subject;
    },
  },
}));

import { useReceiptInsights } from './useReceiptInsights';

const DASH = {
  tier: 'premium',
  hasReceipts: true,
  cur: 'USD',
} as unknown as ReceiptInsightsDashboard;

let changed: Subject<string | null>;

beforeEach(() => {
  mockGetInsights.mockReset().mockResolvedValue(DASH);
  changed = new Subject<string | null>();
  holder.subject = changed;
});

describe('useReceiptInsights', () => {
  it('fetches once on mount', async () => {
    const { result } = renderHook(() => useReceiptInsights('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(mockGetInsights).toHaveBeenCalledTimes(1);
    expect(mockGetInsights).toHaveBeenCalledWith('b1');
    expect(result.current.data).toBe(DASH);
  });

  it('refetches on a matching-budget change and on a null global invalidation', async () => {
    const { result } = renderHook(() => useReceiptInsights('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    changed.next('b1');
    await waitFor(() => expect(mockGetInsights).toHaveBeenCalledTimes(2), {
      timeout: 2500,
    });

    changed.next(null);
    await waitFor(() => expect(mockGetInsights).toHaveBeenCalledTimes(3), {
      timeout: 2500,
    });
  });

  it('ignores changes for a different budget', async () => {
    const { result } = renderHook(() => useReceiptInsights('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    changed.next('other-budget');
    // Past the debounce window: still exactly the mount fetch.
    await new Promise((r) => setTimeout(r, 900));
    expect(mockGetInsights).toHaveBeenCalledTimes(1);
  });

  it('surfaces an error and recovers on reload', async () => {
    mockGetInsights.mockReset().mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useReceiptInsights('b1'));
    await waitFor(() => expect(result.current.error).toBe(true));

    mockGetInsights.mockResolvedValueOnce(DASH);
    result.current.reload();
    await waitFor(() => expect(result.current.error).toBe(false));
    expect(result.current.data).toBe(DASH);
  });
});
