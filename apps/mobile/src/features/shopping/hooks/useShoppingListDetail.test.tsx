/**
 * useShoppingListDetail: marks the open list, fetches its detail, renders the
 * detail stream (ignoring a stray emit for another list), debounce-refetches on
 * a matching item SSE signal, and after each successful mutation refetches so
 * the change (especially an add) prices in the viewer's context. Service +
 * useApiRequest are mocked.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

const h = vi.hoisted(() => {
  let detailCb: ((v: unknown) => void) | null = null;
  let changedCb: ((v: unknown) => void) | null = null;
  let last: unknown = null;
  return {
    svc: {
      detail$: {
        subscribe: (cb: (v: unknown) => void) => {
          detailCb = cb;
          cb(last);
          return {
            unsubscribe: () => {
              detailCb = null;
            },
          };
        },
      },
      itemsChanged$: {
        subscribe: (cb: (v: unknown) => void) => {
          changedCb = cb;
          return {
            unsubscribe: () => {
              changedCb = null;
            },
          };
        },
      },
      openList: vi.fn(),
      getDetail: vi.fn(async () => ({})),
      addItem: vi.fn(async () => ({})),
      updateItem: vi.fn(async () => ({})),
      deleteItem: vi.fn(async () => {}),
      addRecipesToList: vi.fn(async () => []),
      addReceiptsToList: vi.fn(async () => []),
    },
    pushDetail: (v: unknown) => {
      last = v;
      detailCb?.(v);
    },
    emitChanged: (v: unknown) => changedCb?.(v),
    reset: () => {
      last = null;
    },
  };
});

vi.mock('../services/ShoppingListApiService', () => ({
  shoppingListApiService: h.svc,
}));
// Records every request/requestOrThrow opts object so a test can assert which
// seam a mutation uses (toast-surfacing `request` vs the modal-only
// `requestOrThrow`) and what options it passes.
const reqCalls: Array<{ via: 'request' | 'requestOrThrow'; opts: any }> = [];
// Faithful-enough stand-in for useApiRequest: on a thrown error it routes to
// the version-conflict callback when the error is conflict-shaped (mirroring
// the real hook), then - for `request` - swallows and returns a failure result
// (never throws); `requestOrThrow` re-throws. This lets a test drive the
// onVersionConflict heal-via-refetch branch.
const isConflict = (e: unknown) =>
  e instanceof Error && /version conflict/i.test(e.message);
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: async (fn: (o: unknown) => unknown, opts: any) => {
      reqCalls.push({ via: 'request', opts });
      try {
        const data = await fn({ correlationId: 'c' });
        opts?.onSuccess?.(data);
        return data;
      } catch (e) {
        if (isConflict(e)) opts?.onVersionConflict?.(2, undefined);
        return { ok: false };
      }
    },
    requestOrThrow: async (fn: (o: unknown) => unknown, opts: any) => {
      reqCalls.push({ via: 'requestOrThrow', opts });
      try {
        const data = await fn({ correlationId: 'c' });
        opts?.onSuccess?.(data);
        return data;
      } catch (e) {
        if (isConflict(e)) opts?.onVersionConflict?.(2, undefined);
        throw e;
      }
    },
  }),
}));

import { useShoppingListDetail } from './useShoppingListDetail';

const detailFor = (listId: string) => ({
  list: { id: listId, nm: listId },
  items: [],
  basket: { total: 0, pricedCount: 0, unpricedCount: 0, cur: 'USD' },
});
const anItem = { id: 'i1', nm: 'milk', ver: 4 };

beforeEach(() => {
  h.reset();
  reqCalls.length = 0;
  Object.values(h.svc).forEach((v) => {
    if (typeof v === 'function' && 'mockClear' in v) {
      (v as { mockClear: () => void }).mockClear();
    }
  });
});
afterEach(() => vi.useRealTimers());

describe('useShoppingListDetail', () => {
  it('marks the open list and fetches its detail on mount', () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    expect(h.svc.openList).toHaveBeenCalledWith('l1');
    expect(h.svc.getDetail).toHaveBeenCalledWith('b1', 'l1');

    act(() => h.pushDetail(detailFor('l1')));
    expect(result.current.detail?.list.id).toBe('l1');
  });

  it('ignores a detail emit for a different list', () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    act(() => h.pushDetail(detailFor('OTHER')));
    expect(result.current.detail).toBeNull();
  });

  it('debounce-refetches on a matching item SSE signal only', async () => {
    renderHook(() => useShoppingListDetail('b1', 'l1'));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1);

    act(() => h.emitChanged({ budgetId: 'b1', listId: 'OTHER' }));
    await new Promise((r) => setTimeout(r, 300));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1); // other list ignored

    act(() => h.emitChanged({ budgetId: 'b1', listId: 'l1' }));
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('check-off calls updateItem with the version and then refetches to reprice', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.setItemChecked(anItem as never, true);
    });
    expect(h.svc.updateItem).toHaveBeenCalledWith(
      'b1',
      'l1',
      'i1',
      { chk: true, ver: 4 },
      expect.anything(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('assign calls updateItem with asgn + version and then refetches to reprice', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.assignItem(anItem as never, 'u-sam');
    });
    expect(h.svc.updateItem).toHaveBeenCalledWith(
      'b1',
      'l1',
      'i1',
      { asgn: 'u-sam', ver: 4 },
      expect.anything(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('unassign clears asgn (null) with the version', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.assignItem(anItem as never, null);
    });
    expect(h.svc.updateItem).toHaveBeenCalledWith(
      'b1',
      'l1',
      'i1',
      { asgn: null, ver: 4 },
      expect.anything(),
    );
  });

  // The fix the reviewer demanded: assignment is tap-to-act with no modal, so
  // it must go through the toast-surfacing `request` seam (like check-off), NOT
  // borrow `editItem`'s `requestOrThrow` + `showErrorToast: false`, which would
  // swallow a real failure with no user feedback.
  it('assign uses the toast-surfacing request seam, not the modal-only requestOrThrow', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.assignItem(anItem as never, 'u-sam');
    });
    const call = reqCalls.at(-1)!;
    expect(call.via).toBe('request');
    // Toast must NOT be suppressed (defaults to on) so a failure is visible,
    // and it must name a context for that toast.
    expect(call.opts.showErrorToast).not.toBe(false);
    expect(call.opts.context).toBe('assign item');
    // Version-conflict path also heals via a refetch rather than silently
    // failing.
    expect(typeof call.opts.onVersionConflict).toBe('function');
    expect(call.opts.awaitSSEConfirmation).toBe(true);
  });

  // A stale-version assign heals via the same debounced refetch (instead of
  // failing silently), restoring the row to the true server state.
  it('assign heals via refetch on a version conflict', async () => {
    h.svc.updateItem.mockRejectedValueOnce(new Error('Version conflict'));
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    expect(h.svc.getDetail).toHaveBeenCalledTimes(1);
    await act(async () => {
      await result.current.assignItem(anItem as never, 'u-sam');
    });
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  // Contrast guard: the modal edit path keeps its swallow-and-surface-in-modal
  // contract (requestOrThrow + showErrorToast:false), so the two paths can't be
  // accidentally collapsed back together.
  it('editItem still uses requestOrThrow with the toast suppressed (modal path)', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.editItem(anItem as never, { nm: 'almond milk' });
    });
    const call = reqCalls.at(-1)!;
    expect(call.via).toBe('requestOrThrow');
    expect(call.opts.showErrorToast).toBe(false);
  });

  it('add forwards the input and refetches so the new item prices', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.addItem({ nm: 'eggs' });
    });
    expect(h.svc.addItem).toHaveBeenCalledWith(
      'b1',
      'l1',
      { nm: 'eggs' },
      expect.anything(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('delete forwards the item id', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.deleteItem(anItem as never);
    });
    expect(h.svc.deleteItem).toHaveBeenCalledWith(
      'b1',
      'l1',
      'i1',
      expect.anything(),
    );
  });

  it('addRecipes materializes the recipes and refetches to price them (D16)', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.addRecipes([{ recipeId: 'r1', scale: 2 }]);
    });
    expect(h.svc.addRecipesToList).toHaveBeenCalledWith(
      'b1',
      'l1',
      [{ recipeId: 'r1', scale: 2 }],
      expect.anything(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });

  it('addReceipts materializes the receipts and refetches to price them (D16)', async () => {
    const { result } = renderHook(() => useShoppingListDetail('b1', 'l1'));
    await act(async () => {
      await result.current.addReceipts(['rc1', 'rc2']);
    });
    expect(h.svc.addReceiptsToList).toHaveBeenCalledWith(
      'b1',
      'l1',
      ['rc1', 'rc2'],
      expect.anything(),
    );
    await waitFor(() => expect(h.svc.getDetail).toHaveBeenCalledTimes(2));
  });
});
