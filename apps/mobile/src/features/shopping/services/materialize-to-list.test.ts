/**
 * ShoppingListApiService.addRecipesToList / addReceiptsToList (plan Section 11;
 * D16). The mobile half of the drag-and-drop materialize primitive: it POSTs the
 * chosen recipe / receipt ids to `add-recipes` / `add-receipts`, returns the
 * server's merged items, and - per D15 - never swallows an HTTP failure (it
 * re-throws so the sheet's StandardModalLayout surfaces it and the caller does
 * not refetch). A bulk merge has no useful optimistic placeholder (only the
 * server knows which lines merged), so these are plain HTTP-authoritative calls;
 * the detail refetch the caller triggers prices the merged items.
 *
 * Only ApiClient + the SSE transport + the reconnect signal are mocked, so the
 * real service paths run without a network.
 */
import { describe, it, expect, beforeEach, vi } from 'vitest';

const h = vi.hoisted(() => ({
  mockRequest: vi.fn(),
}));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: h.mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(() => () => {}) },
}));
vi.mock('@/services/api/EntityStateStore', () => ({
  EntityStateStore: {
    getInstance: () => ({
      sseReconnected$: { subscribe: () => ({ unsubscribe: () => {} }) },
    }),
  },
}));

import { ShoppingListApiService } from './ShoppingListApiService';
import { ShoppingListStore } from './ShoppingListStore';
import type { ShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';
const LIST = 'list-1';

function item(id: string): ShoppingListItem {
  return {
    id,
    listId: LIST,
    bgt: BUDGET,
    taxonomyVer: 1,
    nm: id,
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
  };
}

describe('ShoppingListApiService materialize (D16)', () => {
  let svc: ShoppingListApiService;

  beforeEach(() => {
    (
      ShoppingListStore as unknown as { instance?: ShoppingListStore }
    ).instance = undefined;
    (
      ShoppingListApiService as unknown as {
        instance?: ShoppingListApiService;
      }
    ).instance = undefined;
    h.mockRequest.mockReset();
    svc = ShoppingListApiService.getInstance();
  });

  describe('addRecipesToList', () => {
    it('POSTs the recipes payload and returns the merged items', async () => {
      h.mockRequest.mockResolvedValueOnce({
        items: [item('egg'), item('milk')],
      });
      const out = await svc.addRecipesToList(
        BUDGET,
        LIST,
        [{ recipeId: 'r1', scale: 2 }, { recipeId: 'r2' }],
        { correlationId: 'cid-1' },
      );
      expect(out.map((i) => i.id)).toEqual(['egg', 'milk']);
      expect(h.mockRequest).toHaveBeenCalledWith(
        'POST',
        `/api/budgets/${BUDGET}/shopping-lists/${LIST}/add-recipes`,
        { recipes: [{ recipeId: 'r1', scale: 2 }, { recipeId: 'r2' }] },
        { correlationId: 'cid-1' },
      );
    });

    it('re-throws (never swallows) an HTTP failure', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('boom'));
      await expect(
        svc.addRecipesToList(BUDGET, LIST, [{ recipeId: 'r1' }]),
      ).rejects.toThrow('boom');
    });
  });

  describe('addReceiptsToList', () => {
    it('POSTs the receiptIds payload and returns the merged items', async () => {
      h.mockRequest.mockResolvedValueOnce({ items: [item('bread')] });
      const out = await svc.addReceiptsToList(BUDGET, LIST, ['rc1', 'rc2'], {
        correlationId: 'cid-2',
      });
      expect(out.map((i) => i.id)).toEqual(['bread']);
      expect(h.mockRequest).toHaveBeenCalledWith(
        'POST',
        `/api/budgets/${BUDGET}/shopping-lists/${LIST}/add-receipts`,
        { receiptIds: ['rc1', 'rc2'] },
        { correlationId: 'cid-2' },
      );
    });

    it('re-throws (never swallows) an HTTP failure', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('nope'));
      await expect(
        svc.addReceiptsToList(BUDGET, LIST, ['rc1']),
      ).rejects.toThrow('nope');
    });
  });

  describe('getAssignableMembers (7.1b roster)', () => {
    it('GETs the budget roster and returns the validated members', async () => {
      h.mockRequest.mockResolvedValueOnce([
        { pgUserId: '11111111-1111-4111-8111-111111111111', label: 'Sam' },
        { pgUserId: '22222222-2222-4222-8222-222222222222', label: 'a@b.com' },
      ]);
      const out = await svc.getAssignableMembers(BUDGET);
      expect(out).toEqual([
        { pgUserId: '11111111-1111-4111-8111-111111111111', label: 'Sam' },
        { pgUserId: '22222222-2222-4222-8222-222222222222', label: 'a@b.com' },
      ]);
      expect(h.mockRequest).toHaveBeenCalledWith(
        'GET',
        `/api/budgets/${BUDGET}/assignable-members`,
      );
    });

    it('rejects a malformed roster (defensive schema parse)', async () => {
      // A pgUserId that is not a uuid must not slip through to the picker.
      h.mockRequest.mockResolvedValueOnce([
        { pgUserId: 'not-a-uuid', label: 'x' },
      ]);
      await expect(svc.getAssignableMembers(BUDGET)).rejects.toThrow();
    });

    it('re-throws (never swallows) an HTTP failure', async () => {
      h.mockRequest.mockRejectedValueOnce(new Error('403'));
      await expect(svc.getAssignableMembers(BUDGET)).rejects.toThrow('403');
    });
  });
});
