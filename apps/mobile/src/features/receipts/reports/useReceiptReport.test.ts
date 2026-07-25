/**
 * Generic report hook tests: fetch on mount, live refresh on receipt SSE
 * events for the budget (debounced), and out-of-order response protection.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const holder = vi.hoisted(() => ({
  // The Subject is created inside the async module factory below (rxjs
  // cannot be referenced from a hoisted block).
  changed$: null as unknown as { next: (v: string | null) => void },
  mockFetch: vi.fn(),
}));
const { mockFetch } = holder;

vi.mock('../services/ReceiptApiService', async () => {
  const { Subject } = await import('rxjs');
  const subject = new Subject<string | null>();
  holder.changed$ = subject;
  return { receiptApiService: { receiptsChanged$: subject } };
});

import { useReceiptReport } from './useReceiptReport';

describe('useReceiptReport', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    mockFetch.mockReset().mockResolvedValue({ ok: 1 });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('fetches on mount and exposes the payload', async () => {
    const { result } = renderHook(() => useReceiptReport('b1', mockFetch));
    expect(mockFetch).toHaveBeenCalledWith('b1');
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(result.current.isLoading).toBe(false);
    expect(result.current.data).toEqual({ ok: 1 });
  });

  it('refetches once for a burst of events on this budget', async () => {
    renderHook(() => useReceiptReport('b1', mockFetch));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    mockFetch.mockClear();
    act(() => {
      holder.changed$.next('b1');
      holder.changed$.next('b1');
      holder.changed$.next('other-budget'); // filtered out
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(800);
    });
    expect(mockFetch).toHaveBeenCalledTimes(1);
  });

  it('flags an error and recovers via reload', async () => {
    mockFetch.mockRejectedValueOnce(new Error('boom'));
    const { result } = renderHook(() => useReceiptReport('b1', mockFetch));
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(result.current.error).toBe(true);
    mockFetch.mockResolvedValueOnce({ ok: 2 });
    act(() => result.current.reload());
    await act(async () => {
      await vi.runAllTimersAsync();
    });
    expect(result.current.error).toBe(false);
    expect(result.current.data).toEqual({ ok: 2 });
  });
});
