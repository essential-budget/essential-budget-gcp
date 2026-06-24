/**
 * useShoppingLists: renders from the service's lists stream, debounce-refetches
 * (fetching active + archived) on a matching SSE signal but not on another
 * budget's, wires create/archive/reorder to the shared service path, and cleans
 * up its subscription on unmount. The service + useApiRequest are mocked so the
 * hook's own logic is what is under test.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => {
  let listsCb: ((v: unknown) => void) | null = null;
  let changedCb: ((v: unknown) => void) | null = null;
  let last: unknown = null;
  return {
    svc: {
      lists$: {
        subscribe: (cb: (v: unknown) => void) => {
          listsCb = cb;
          cb(last);
          return {
            unsubscribe: () => {
              listsCb = null;
            },
          };
        },
      },
      listsChanged$: {
        subscribe: (cb: (v: unknown) => void) => {
          changedCb = cb;
          return {
            unsubscribe: () => {
              changedCb = null;
            },
          };
        },
      },
      getLists: vi.fn(async () => {}),
      createList: vi.fn(async () => ({})),
      updateList: vi.fn(async () => ({})),
      deleteList: vi.fn(async () => {}),
    },
    pushLists: (v: unknown) => {
      last = v;
      listsCb?.(v);
    },
    emitChanged: (v: unknown) => changedCb?.(v),
    hasChangedSub: () => changedCb !== null,
    reset: () => {
      last = null;
    },
  };
});

vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: h.svc,
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: (fn: (o: unknown) => unknown) => fn({ correlationId: 'c' }),
    requestOrThrow: (fn: (o: unknown) => unknown) => fn({ correlationId: 'c' }),
  }),
}));

import { useShoppingLists } from './useShoppingLists';

const FIXED = new Date('2026-01-01T00:00:00Z'); // stable so toEqual matches
const list = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  bgt: 'b1',
  nm: id,
  arch: false,
  sort: 0,
  itemCount: 0,
  cre: FIXED,
  upd: FIXED,
  ver: 1,
  ...over,
});

beforeEach(() => {
  h.reset();
  h.svc.getLists.mockClear();
  h.svc.createList.mockClear();
  h.svc.updateList.mockClear();
  h.svc.deleteList.mockClear();
});
afterEach(() => vi.useRealTimers());

describe('useShoppingLists', () => {
  it('fetches active + archived on mount and renders the stream', async () => {
    const { result } = renderHook(() => useShoppingLists('b1'));
    expect(h.svc.getLists).toHaveBeenCalledWith('b1', true);

    act(() => h.pushLists([list('a')]));
    expect(result.current.lists).toEqual([list('a')]);
  });

  it('debounce-refetches on a matching SSE signal', async () => {
    renderHook(() => useShoppingLists('b1'));
    expect(h.svc.getLists).toHaveBeenCalledTimes(1);

    act(() => h.emitChanged('b1'));
    await waitFor(() => expect(h.svc.getLists).toHaveBeenCalledTimes(2));
  });

  it('ignores an SSE signal for another budget', async () => {
    renderHook(() => useShoppingLists('b1'));
    act(() => h.emitChanged('other-budget'));
    await new Promise((r) => setTimeout(r, 300)); // past the debounce
    expect(h.svc.getLists).toHaveBeenCalledTimes(1);
  });

  it('wires create and archive to the shared service path', async () => {
    const { result } = renderHook(() => useShoppingLists('b1'));

    await act(async () => {
      await result.current.createList({ nm: 'Groceries' });
    });
    expect(h.svc.createList).toHaveBeenCalledWith(
      'b1',
      { nm: 'Groceries' },
      expect.anything(),
    );

    await act(async () => {
      await result.current.archiveList('l1', true, 3);
    });
    expect(h.svc.updateList).toHaveBeenCalledWith(
      'b1',
      'l1',
      { arch: true, ver: 3 },
      expect.anything(),
    );
  });

  it('reorder only persists lists whose sort changed', async () => {
    const { result } = renderHook(() => useShoppingLists('b1'));
    // a already at index 0 (sort 0, unchanged); b moves to index 1 (sort 5 -> 1).
    await act(async () => {
      await result.current.reorderLists([
        list('a', { sort: 0 }),
        list('b', { sort: 5, ver: 2 }),
      ]);
    });
    expect(h.svc.updateList).toHaveBeenCalledTimes(1);
    expect(h.svc.updateList).toHaveBeenCalledWith(
      'b1',
      'b',
      { sort: 1, ver: 2 },
      expect.anything(),
    );
  });

  it('unsubscribes on unmount so a later SSE signal does not refetch', async () => {
    const { unmount } = renderHook(() => useShoppingLists('b1'));
    expect(h.hasChangedSub()).toBe(true);
    unmount();
    expect(h.hasChangedSub()).toBe(false);
    act(() => h.emitChanged('b1'));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getLists).toHaveBeenCalledTimes(1); // only the mount fetch
  });
});
