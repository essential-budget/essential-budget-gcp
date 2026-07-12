/**
 * Focused unit test: useProductMappings.setMany (slice 6) + .suggest (slice 7)
 * + the Flow-facing surface from the Item -> Flow rename (slice 3.2): `resolve`
 * returns the mapped budget Flow (override beats rule), and `setAlways` keeps
 * SENDING the legacy `flowId` wire key for the picked Flow. Confirms the
 * mutations flow through the same HTTP-authoritative `useApiRequest` seam -
 * passing `(opts)` so the correlationId reaches the backend and
 * `awaitSSEConfirmation` is set - and forwards the inputs to the service.
 * `suggest` is a plain read (no SSE confirmation) that still goes through
 * `request` for the offline check + error toast and returns the `ApiResult` so
 * the caller can persist the confident matches. The service's optimistic store
 * reconciliation is covered separately in product-mapping-ops.test.ts; here the
 * observables are minimal fake subjects so the hook renders without the real
 * SSE / store wiring.
 */

import { it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act } from '@testing-library/react';

const {
  mockRequest,
  mockSetMapping,
  mockSetMany,
  mockSuggest,
  mockGetMappings,
  mockSetJustThisTime,
  mappingsSubject,
  overridesSubject,
  flowsSubject,
} = vi.hoisted(() => {
  const makeSubject = <T,>(initial: T) => {
    let value = initial;
    const subs = new Set<(v: T) => void>();
    return {
      subscribe: (fn: (v: T) => void) => {
        fn(value);
        subs.add(fn);
        return { unsubscribe: () => subs.delete(fn) };
      },
      next: (v: T) => {
        value = v;
        subs.forEach((f) => f(v));
      },
    };
  };
  return {
    mockRequest: vi.fn(),
    mockSetMapping: vi.fn(),
    mockSetMany: vi.fn(),
    mockSuggest: vi.fn(),
    mockGetMappings: vi.fn(),
    mockSetJustThisTime: vi.fn(),
    mappingsSubject: makeSubject<unknown[]>([]),
    overridesSubject: makeSubject<Map<string, string>>(new Map()),
    flowsSubject: makeSubject<unknown[]>([]),
  };
});

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('../services/ProductMappingApiService', () => {
  const noop = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    productMappingApiService: {
      mappings$: mappingsSubject,
      overrides$: overridesSubject,
      mappingsChanged$: noop(),
      getMappings: mockGetMappings,
      setMapping: mockSetMapping,
      setMany: mockSetMany,
      suggestMappings: mockSuggest,
      setJustThisTime: mockSetJustThisTime,
    },
  };
});
vi.mock('@/services/api/EntityStateStore', () => {
  const noop = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    EntityStateStore: {
      getInstance: () => ({
        currentFlows: [],
        currentCategories: [],
        flows$: flowsSubject,
        categories$: noop(),
      }),
    },
  };
});

import { useProductMappings } from './useProductMappings';

const rule = (prod: string, flowId: string) => ({
  id: `m-${prod}`,
  bgt: 'b-1',
  prod,
  taxonomyVer: 1,
  flowId: flowId, // legacy wire key: the mapped Flow
  src: 'M' as const,
  cre: new Date(),
  upd: new Date(),
  ver: 1,
});

beforeEach(() => {
  vi.clearAllMocks();
  mappingsSubject.next([]);
  overridesSubject.next(new Map());
  flowsSubject.next([]);
  mockGetMappings.mockResolvedValue([]);
  mockSetMapping.mockResolvedValue(rule('milk', 'f-1'));
  mockSetMany.mockResolvedValue({ mappings: [], skipped: [] });
  mockSuggest.mockResolvedValue([
    { prod: 'milk', flowId: 'i-1', confidence: 0.9 },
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
    { prod: 'milk', taxonomyVer: 1, flowId: 'i-1', src: 'M' as const },
    { prod: 'eggs', taxonomyVer: 1, flowId: 'i-1', src: 'M' as const },
  ];
  await act(async () => {
    await result.current.setMany(inputs);
  });
  expect(mockSetMany).toHaveBeenCalledWith('b-1', inputs, {
    correlationId: 'cid-1',
  });
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    awaitSSEConfirmation: true,
    context: 'map products to budget flows',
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
  expect(res.data).toEqual([{ prod: 'milk', flowId: 'i-1', confidence: 0.9 }]);
  // A plain read: no SSE confirmation requested (unlike the mutations).
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    context: 'suggest product mappings with AI',
  });
  expect(mockRequest.mock.calls[0][1].awaitSSEConfirmation).toBeUndefined();
});

it('setAlways sends the picked Flow under the legacy flowId wire key, with the flow toast context', async () => {
  const { result } = renderHook(() => useProductMappings('b-1'));
  await act(async () => {
    await result.current.setAlways('milk', 1, 'f-1');
  });
  expect(mockSetMapping).toHaveBeenCalledWith(
    'b-1',
    { prod: 'milk', taxonomyVer: 1, flowId: 'f-1', src: 'M' },
    { correlationId: 'cid-1' },
  );
  expect(mockRequest.mock.calls[0][1]).toMatchObject({
    awaitSSEConfirmation: true,
    context: 'map product to budget flow',
  });
});

it('setJustThisTime records the one-off Flow override through the service (no request seam)', () => {
  const { result } = renderHook(() => useProductMappings('b-1'));
  result.current.setJustThisTime('milk', 1, 'f-2');
  expect(mockSetJustThisTime).toHaveBeenCalledWith('milk', 1, 'f-2');
  expect(mockRequest).not.toHaveBeenCalled(); // session-only, no HTTP
});

it('resolve returns the mapped Flow from the saved rule; an override beats it; unknown -> null', () => {
  const { result } = renderHook(() => useProductMappings('b-1'));
  act(() => {
    flowsSubject.next([
      { id: 'f-1', nm: 'Groceries' },
      { id: 'f-2', nm: 'Household' },
    ]);
    mappingsSubject.next([rule('milk', 'f-1')]);
  });

  expect(result.current.flows).toHaveLength(2);
  expect(result.current.resolve('milk', 1)).toMatchObject({
    flow: { id: 'f-1', nm: 'Groceries' },
    viaOverride: false,
  });
  expect(result.current.ruleFor('milk', 1)).toMatchObject({ flowId: 'f-1' });

  // A "just this time" override (keyed `${taxonomyVer}:${prod}`) wins.
  act(() => {
    overridesSubject.next(new Map([['1:milk', 'f-2']]));
  });
  expect(result.current.resolve('milk', 1)).toMatchObject({
    flow: { id: 'f-2', nm: 'Household' },
    viaOverride: true,
  });

  // No rule and no override -> null; a rule pointing at a vanished Flow -> null.
  expect(result.current.resolve('eggs', 1)).toBeNull();
  act(() => {
    flowsSubject.next([{ id: 'f-2', nm: 'Household' }]);
    overridesSubject.next(new Map());
  });
  expect(result.current.resolve('milk', 1)).toBeNull();
});
