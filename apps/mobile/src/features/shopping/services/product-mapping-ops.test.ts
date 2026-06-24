/**
 * Product-mapping refetch-reconciliation guard (D15), the mapping analog of
 * `optimistic-refetch-race.test.ts`. Same guarantee: a committed optimistic
 * mapping change (set / re-point / unmap) must survive a STALE refetch (a
 * pre-commit snapshot from a bootstrap / reconnect / collaborator refresh) and
 * be reverted ONLY when the HTTP request itself fails. Also covers the M8
 * "just this time" override precedence and that persisting a rule clears it.
 *
 * Drives the REAL service + store + reconciler; only ApiClient and the SSE
 * transport are mocked, so mutations "commit" without a network.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({ mockRequest: vi.fn() }));

vi.mock('@/services/api/ApiClient', () => ({
  ApiClient: { getInstance: () => ({ request: mockRequest }) },
  SanitizedApiError: class SanitizedApiError extends Error {},
}));
vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(() => () => {}) },
}));

import { ProductMappingStore } from './ProductMappingStore';
import { ProductMappingApiService } from './ProductMappingApiService';
import type { ProductBudgetMapping } from '@my-eb-app/shared/schemas/budget-tracker';

const BUDGET = 'budget-1';

function mapping(
  id: string,
  prod: string,
  itemId: string,
  over: Partial<ProductBudgetMapping> = {},
): ProductBudgetMapping {
  return {
    id,
    bgt: BUDGET,
    prod,
    taxonomyVer: 1,
    itemId,
    src: 'M',
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    ...over,
  };
}

function rows(store: ProductMappingStore): ProductBudgetMapping[] {
  return store.currentMappings ?? [];
}
function itemFor(store: ProductMappingStore, prod: string): string | undefined {
  return rows(store).find((m) => m.prod === prod)?.itemId;
}

describe('product mapping refetch-reconciliation guard (D15)', () => {
  let store: ProductMappingStore;
  let svc: ProductMappingApiService;

  beforeEach(() => {
    (
      ProductMappingStore as unknown as { instance?: ProductMappingStore }
    ).instance = undefined;
    (
      ProductMappingApiService as unknown as {
        instance?: ProductMappingApiService;
      }
    ).instance = undefined;
    mockRequest.mockReset();
    mockRequest.mockResolvedValue({ success: true });

    svc = ProductMappingApiService.getInstance();
    store = ProductMappingStore.getInstance();
    store.hydrate(BUDGET, []);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('a new mapping is optimistic, confirmed to the server id, and survives a stale refetch', async () => {
    mockRequest.mockResolvedValueOnce(mapping('real-1', 'milk', 'item-A'));
    await svc.setMapping(BUDGET, { prod: 'milk', itemId: 'item-A', src: 'M' });
    expect(itemFor(store, 'milk')).toBe('item-A');
    expect(rows(store).map((m) => m.id)).toContain('real-1'); // temp swapped

    // A stale refetch that predates the mapping must not drop it.
    store.hydrate(BUDGET, []);
    expect(itemFor(store, 'milk')).toBe('item-A');

    // Server catches up -> guard clears.
    store.hydrate(BUDGET, [mapping('real-1', 'milk', 'item-A')]);
    expect(itemFor(store, 'milk')).toBe('item-A');
  });

  it('a failed new mapping rolls back and re-throws', async () => {
    mockRequest.mockRejectedValueOnce(new Error('boom'));
    await expect(
      svc.setMapping(BUDGET, { prod: 'milk', itemId: 'item-A', src: 'M' }),
    ).rejects.toThrow('boom');
    expect(rows(store)).toEqual([]); // temp removed
  });

  it('re-pointing an existing rule survives a stale refetch with the old Item', async () => {
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    mockRequest.mockResolvedValueOnce(
      mapping('m1', 'milk', 'item-B', { ver: 2 }),
    );
    await svc.setMapping(BUDGET, { prod: 'milk', itemId: 'item-B', src: 'M' });
    expect(itemFor(store, 'milk')).toBe('item-B');

    // Stale refetch with the OLD Item must not revert it.
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    expect(itemFor(store, 'milk')).toBe('item-B');

    // Server reflects the new Item -> guard clears.
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-B', { ver: 2 })]);
    expect(itemFor(store, 'milk')).toBe('item-B');
  });

  it('a failed re-point rolls back to the old Item and re-throws', async () => {
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    mockRequest.mockRejectedValueOnce(new Error('nope'));
    await expect(
      svc.setMapping(BUDGET, { prod: 'milk', itemId: 'item-B', src: 'M' }),
    ).rejects.toThrow('nope');
    expect(itemFor(store, 'milk')).toBe('item-A');
  });

  it('an optimistic unmap survives a stale refetch, then the server wins past TTL', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-06-21T00:00:00Z'));
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);

    await svc.deleteMapping(BUDGET, 'm1');
    expect(rows(store)).toEqual([]); // gone

    // Stale refetch still carrying it must not resurrect it.
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    expect(rows(store)).toEqual([]);

    // Past the 15s op TTL the server wins again.
    vi.advanceTimersByTime(16_000);
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    expect(itemFor(store, 'milk')).toBe('item-A');
  });

  it('a failed unmap rolls back and re-throws', async () => {
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    mockRequest.mockRejectedValueOnce(new Error('fail'));
    await expect(svc.deleteMapping(BUDGET, 'm1')).rejects.toThrow('fail');
    expect(itemFor(store, 'milk')).toBe('item-A');
  });

  it('"just this time" overrides the rule for display without changing it (M8)', () => {
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    expect(store.resolveItemId('milk', 1)).toEqual({
      itemId: 'item-A',
      viaOverride: false,
    });

    svc.setJustThisTime('milk', 1, 'item-B');
    expect(store.resolveItemId('milk', 1)).toEqual({
      itemId: 'item-B',
      viaOverride: true,
    });
    // The saved rule is untouched.
    expect(itemFor(store, 'milk')).toBe('item-A');
  });

  it('persisting a rule ("always") clears any one-off override for that product', async () => {
    store.hydrate(BUDGET, [mapping('m1', 'milk', 'item-A')]);
    svc.setJustThisTime('milk', 1, 'item-B');
    expect(store.resolveItemId('milk', 1)?.viaOverride).toBe(true);

    mockRequest.mockResolvedValueOnce(
      mapping('m1', 'milk', 'item-C', { ver: 2 }),
    );
    await svc.setMapping(BUDGET, { prod: 'milk', itemId: 'item-C', src: 'M' });

    const resolved = store.resolveItemId('milk', 1);
    expect(resolved).toEqual({ itemId: 'item-C', viaOverride: false }); // rule, not override
  });

  it('reassign repoints every mapping from one Item to another, surviving a stale refetch (M10)', async () => {
    store.hydrate(BUDGET, [
      mapping('m1', 'milk', 'item-A'),
      mapping('m2', 'eggs', 'item-A'),
      mapping('m3', 'bread', 'item-B'), // already on the target, untouched
    ]);
    mockRequest.mockResolvedValueOnce({ reassigned: 2 });

    const result = await svc.reassignMappings(BUDGET, 'item-A', 'item-B');
    expect(result).toEqual({ reassigned: 2 });
    expect(itemFor(store, 'milk')).toBe('item-B');
    expect(itemFor(store, 'eggs')).toBe('item-B');

    // A stale refetch still carrying the old item-A must not revert the repoint.
    store.hydrate(BUDGET, [
      mapping('m1', 'milk', 'item-A'),
      mapping('m2', 'eggs', 'item-A'),
      mapping('m3', 'bread', 'item-B'),
    ]);
    expect(itemFor(store, 'milk')).toBe('item-B');
    expect(itemFor(store, 'eggs')).toBe('item-B');
  });

  it('a failed reassign rolls back every repoint and re-throws', async () => {
    store.hydrate(BUDGET, [
      mapping('m1', 'milk', 'item-A'),
      mapping('m2', 'eggs', 'item-A'),
    ]);
    mockRequest.mockRejectedValueOnce(new Error('reassign boom'));
    await expect(
      svc.reassignMappings(BUDGET, 'item-A', 'item-B'),
    ).rejects.toThrow('reassign boom');
    expect(itemFor(store, 'milk')).toBe('item-A');
    expect(itemFor(store, 'eggs')).toBe('item-A');
  });

  it('suggestMappings posts the products and returns the AI suggestions (M4)', async () => {
    mockRequest.mockResolvedValueOnce({
      suggestions: [{ prod: 'milk', itemId: 'item-A', confidence: 0.9 }],
    });
    const out = await svc.suggestMappings(BUDGET, [
      { prod: 'milk', nm: 'Whole Milk' },
    ]);
    expect(out).toEqual([{ prod: 'milk', itemId: 'item-A', confidence: 0.9 }]);
    expect(mockRequest).toHaveBeenCalledWith(
      'POST',
      `/api/budgets/${BUDGET}/product-mappings/suggest`,
      { products: [{ prod: 'milk', nm: 'Whole Milk' }] },
    );
  });
});
