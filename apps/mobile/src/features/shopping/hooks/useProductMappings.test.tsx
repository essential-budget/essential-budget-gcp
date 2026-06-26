/**
 * Focused unit test: useProductMappings.setMany (slice 6) + .suggest (slice 7).
 * Confirms the bulk map-many path flows through the same HTTP-authoritative
 * `useApiRequest` seam as setAlways - passing `(opts)` so the correlationId
 * reaches the backend and `awaitSSEConfirmation` is set - and forwards the
 * inputs to the service. `suggest` is a plain read (no SSE confirmation) that
 * still goes through `request` for the offline check + error toast and returns
 * the `ApiResult` so the caller can persist the confident matches. The service's
 * optimistic store reconciliation is covered separately in
 * product-mapping-ops.test.ts; here the observables are stubbed to no-ops so the
 * hook renders without the SSE / store wiring.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const { mockRequest, mockSetMany, mockSuggest, mockGetMappings } = vi.hoisted(
  () => ({
    mockRequest: vi.fn(),
    mockSetMany: vi.fn(),
    mockSuggest: vi.fn(),
    mockGetMappings: vi.fn(),
  }),
);

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('../services/ProductMappingApiService', () => {
  const noop = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    productMappingApiService: {
      mappings$: noop(),
      overrides$: noop(),
      mappingsChanged$: noop(),
      getMappings: mockGetMappings,
      setMany: mockSetMany,
      suggestMappings: mockSuggest,
    },
  };
});
vi.mock('@/services/api/EntityStateStore', () => {
  const noop = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    EntityStateStore: {
      getInstance: () => ({
        currentItems: [],
        currentCategories: [],
        items$: noop(),
        categories$: noop(),
      }),
    },
  };
});

import { useProductMappings } from './useProductMappings';

beforeEach(() => {
  vi.clearAllMocks();
  mockGetMappings.mockResolvedValue([]);
  mockSetMany.mockResolvedValue({ mappings: [], skipped: [] });
  mockSuggest.mockResolvedValue([
    { prod: 'milk', itemId: 'i-1', confidence: 0.9 },
  ]);
  // Mirror useApiRequest.request: run fn(opts), fire onSuccess, return ok.
  mockRequest.mockImplementation(async (fn: any, opts: any) => {
    const data = await fn({ correlationId: 'cid-1' });
    opts?.onSuccess?.(data);
    return { ok: true, data, error: null };
  });
});

it('setMany forwards the inputs + opts to the service with awaitSSEConfirmation', async () => {
  const { result } = renderHook(() => useProductMappings('b-1'));
  const inputs = [
    { prod: 'milk', taxonomyVer: 1, itemId: 'i-1', src: 'M' as const },
    { prod: 'eggs', taxonomyVer: 1, itemId: 'i-1', src: 'M' as const },
  ];
  await act(async () => {
    await result.current.setMany(inputs);
  });
  expect(mockSetMany).toHaveBeenCalledWith('b-1', inputs, {
    correlationId: 'cid-1',
  });
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    awaitSSEConfirmation: true,
    context: 'map products to budget items',
  });
});

it('suggest forwards the products to the service and returns the ApiResult (slice 7)', async () => {
  const { result } = renderHook(() => useProductMappings('b-1'));
  const products = [{ prod: 'milk', nm: 'MILK 2%' }];
  let res: any;
  await act(async () => {
    res = await result.current.suggest(products);
  });
  expect(mockSuggest).toHaveBeenCalledWith('b-1', products);
  expect(res).toMatchObject({ ok: true });
  expect(res.data).toEqual([{ prod: 'milk', itemId: 'i-1', confidence: 0.9 }]);
  // A plain read: no SSE confirmation requested (unlike the mutations).
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    context: 'suggest product mappings with AI',
  });
  expect(mockRequest.mock.calls[0][1].awaitSSEConfirmation).toBeUndefined();
});
