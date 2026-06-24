/**
 * useAssignableMembers (plan 7.1b; D12 model C): fetches the budget's assignable
 * roster once, exposes the members + a `labelFor` resolver, and degrades to an
 * empty roster on failure (best-effort - a non-editor or a transient error must
 * not block the list). The service + useApiRequest are mocked so the hook's own
 * logic is what is under test.
 */
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';
import type { AssignableMember } from '@my-eb-app/shared/schemas/budget-tracker';

const h = vi.hoisted(() => {
  // A faithful enough useApiRequest: runs the call, routes resolve -> onSuccess,
  // reject -> onError, always onSettled. CRUCIALLY `request` is a STABLE
  // reference (like the real useCallback-memoized hook), so the hook's
  // load-dependency does not change every render and re-loop the effect.
  const request = async (
    fn: () => Promise<unknown>,
    opts: {
      onSuccess?: (d: unknown) => void;
      onError?: (e: unknown) => void;
      onSettled?: () => void;
    },
  ) => {
    try {
      const data = await fn();
      opts.onSuccess?.(data);
    } catch (e) {
      opts.onError?.(e);
    } finally {
      opts.onSettled?.();
    }
  };
  return {
    getAssignableMembers: vi.fn<() => Promise<AssignableMember[]>>(),
    request,
  };
});

vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: { getAssignableMembers: h.getAssignableMembers },
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: h.request }),
}));

import { useAssignableMembers } from './useAssignableMembers';

const ME = '11111111-1111-4111-8111-111111111111';
const SAM = '22222222-2222-4222-8222-222222222222';

describe('useAssignableMembers', () => {
  beforeEach(() => {
    h.getAssignableMembers.mockReset();
  });

  it('fetches the roster for the budget and exposes the members', async () => {
    h.getAssignableMembers.mockResolvedValueOnce([
      { pgUserId: ME, label: 'me@x.com' },
      { pgUserId: SAM, label: 'Sam' },
    ]);
    const { result } = renderHook(() => useAssignableMembers('b1'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(h.getAssignableMembers).toHaveBeenCalledWith('b1');
    expect(result.current.members.map((m) => m.label)).toEqual([
      'me@x.com',
      'Sam',
    ]);
  });

  it('resolves a known assignee pgUserId to its label, unknown -> undefined', async () => {
    h.getAssignableMembers.mockResolvedValueOnce([
      { pgUserId: SAM, label: 'Sam' },
    ]);
    const { result } = renderHook(() => useAssignableMembers('b1'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.labelFor(SAM)).toBe('Sam');
    expect(result.current.labelFor('nope')).toBeUndefined();
    expect(result.current.labelFor(undefined)).toBeUndefined();
  });

  it('degrades to an empty roster on a fetch failure (best-effort)', async () => {
    h.getAssignableMembers.mockRejectedValueOnce(new Error('403'));
    const { result } = renderHook(() => useAssignableMembers('b1'));

    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.members).toEqual([]);
    expect(result.current.labelFor(SAM)).toBeUndefined();
  });

  it('refetches when the budget id changes', async () => {
    h.getAssignableMembers.mockResolvedValue([]);
    const { rerender } = renderHook(
      ({ id }: { id: string }) => useAssignableMembers(id),
      { initialProps: { id: 'b1' } },
    );
    await waitFor(() =>
      expect(h.getAssignableMembers).toHaveBeenCalledWith('b1'),
    );
    rerender({ id: 'b2' });
    await waitFor(() =>
      expect(h.getAssignableMembers).toHaveBeenCalledWith('b2'),
    );
  });

  it('reload() re-fetches the roster on demand', async () => {
    h.getAssignableMembers.mockResolvedValue([{ pgUserId: SAM, label: 'Sam' }]);
    const { result } = renderHook(() => useAssignableMembers('b1'));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(h.getAssignableMembers).toHaveBeenCalledTimes(1);

    act(() => result.current.reload());
    await waitFor(() =>
      expect(h.getAssignableMembers).toHaveBeenCalledTimes(2),
    );
  });
});
