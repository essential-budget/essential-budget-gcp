/**
 * The list page's data hook (support modal A2, R9 / S6): exactly one
 * `GET /tickets` on mount (never in a bootstrap context, never per render),
 * one more per `reload`, the refusal as a typed error, and a stale answer
 * dropped.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { SupportTicket } from '@my-eb-app/shared/schemas/support';

const { mockListTickets } = vi.hoisted(() => ({ mockListTickets: vi.fn() }));

vi.mock('../services/SupportApiService', () => ({
  supportApiService: { listTickets: mockListTickets },
}));

import { useSupportTickets } from './useSupportTickets';
import { SupportApiError } from '../services/SupportApiError';

const ticket = (id: string): SupportTicket =>
  ({ id, category: 'bug', status: 'open', subject: id }) as SupportTicket;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe('useSupportTickets', () => {
  beforeEach(() => {
    mockListTickets.mockReset();
  });

  it('starts loading with an empty list, calls the service once on mount, then is ready', async () => {
    mockListTickets.mockResolvedValue({ tickets: [ticket('a'), ticket('b')] });
    const { result, rerender } = renderHook(() => useSupportTickets());

    expect(result.current.status).toBe('loading');
    expect(result.current.tickets).toEqual([]);

    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.tickets.map((t) => t.id)).toEqual(['a', 'b']);
    expect(result.current.error).toBeNull();

    rerender();
    rerender();
    expect(mockListTickets).toHaveBeenCalledTimes(1);
  });

  it('reload calls the service again and replaces the list', async () => {
    mockListTickets.mockResolvedValueOnce({ tickets: [ticket('a')] });
    const { result } = renderHook(() => useSupportTickets());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    mockListTickets.mockResolvedValueOnce({
      tickets: [ticket('new'), ticket('a')],
    });
    await act(() => result.current.reload());

    expect(mockListTickets).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('ready');
    expect(result.current.tickets.map((t) => t.id)).toEqual(['new', 'a']);
  });

  it('carries a refusal as the typed error in the error state, keeping the last list', async () => {
    mockListTickets.mockResolvedValueOnce({ tickets: [ticket('a')] });
    const { result } = renderHook(() => useSupportTickets());
    await waitFor(() => expect(result.current.status).toBe('ready'));

    mockListTickets.mockRejectedValueOnce(
      new SupportApiError(403, { code: 'AUTH_ERROR' }),
    );
    await act(() => result.current.reload());

    expect(result.current.status).toBe('error');
    expect(result.current.error?.isGateOff).toBe(true);
    expect(result.current.tickets.map((t) => t.id)).toEqual(['a']);
  });

  it('wraps a non-support failure as a NETWORK error', async () => {
    mockListTickets.mockRejectedValue(new TypeError('Failed to fetch'));
    const { result } = renderHook(() => useSupportTickets());
    await waitFor(() => expect(result.current.status).toBe('error'));
    expect(result.current.error).toBeInstanceOf(SupportApiError);
    expect(result.current.error?.code).toBe('NETWORK');
  });

  it('drops a stale answer: the first load resolving after a reload does not overwrite it', async () => {
    const first = deferred<{ tickets: SupportTicket[] }>();
    const second = deferred<{ tickets: SupportTicket[] }>();
    mockListTickets
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);

    const { result } = renderHook(() => useSupportTickets());
    let reloading!: Promise<void>;
    act(() => {
      reloading = result.current.reload();
    });

    await act(async () => {
      second.resolve({ tickets: [ticket('fresh')] });
      await reloading;
    });
    expect(result.current.tickets.map((t) => t.id)).toEqual(['fresh']);

    await act(async () => {
      first.resolve({ tickets: [ticket('stale')] });
      await first.promise;
    });
    expect(result.current.status).toBe('ready');
    expect(result.current.tickets.map((t) => t.id)).toEqual(['fresh']);
  });

  it('sets nothing after unmount', async () => {
    const pending = deferred<{ tickets: SupportTicket[] }>();
    mockListTickets.mockReturnValue(pending.promise);
    const { result, unmount } = renderHook(() => useSupportTickets());
    const last = result.current;
    unmount();
    await act(async () => {
      pending.resolve({ tickets: [ticket('late')] });
      await pending.promise;
    });
    expect(result.current).toBe(last);
    expect(result.current.status).toBe('loading');
  });
});
