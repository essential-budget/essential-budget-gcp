/**
 * Product -> budget Flow mapping state hook (product-budget-item-mapping plan,
 * Step 2; D15).
 *
 * Holds a budget's mapping rules + the session "just this time" overrides from
 * the reconciled store, plus the budget's Flows (from `EntityStateStore`) so a
 * caller can resolve "what Flow does this product map to" for display. Mutations
 * go through the service (HTTP-authoritative, optimistic) via `useApiRequest`
 * passing `(opts)` with `awaitSSEConfirmation`; a `product-mapping` SSE event (or
 * reconnect) triggers a debounced refetch into the store's reconciling hydrate.
 *
 * Wire note: the mapping rule's `flowId` key is the mapped Flow (the legacy
 * `itemId` wire window closed in slice 5.1).
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Flow, Category } from '@my-eb-app/shared/types/budget-tracker';
import type {
  ProductFlowMapping,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { productMappingApiService } from '../services/ProductMappingApiService';
import { mappingKey } from '../services/ProductMappingStore';

export const MAPPINGS_REFETCH_DEBOUNCE_MS = 250;

export interface ResolvedMapping {
  flow: Flow;
  viaOverride: boolean; // true = a "just this time" override, not the saved rule
}

export function useProductMappings(budgetId: string) {
  const [mappings, setMappings] = useState<ProductFlowMapping[]>([]);
  const [overrides, setOverrides] = useState<Map<string, string>>(new Map());
  // EntityStateStore's `items$`/`currentItems` are the budget Flows (the
  // store's member names are keyed to the legacy 'item' wire contract).
  const [flows, setFlows] = useState<Flow[]>(
    () => EntityStateStore.getInstance().currentFlows ?? [],
  );
  const [categories, setCategories] = useState<Category[]>(
    () => EntityStateStore.getInstance().currentCategories ?? [],
  );
  const { request } = useApiRequest();

  useEffect(() => {
    const sub = productMappingApiService.mappings$.subscribe((m) =>
      setMappings(m ?? []),
    );
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    const sub = productMappingApiService.overrides$.subscribe((o) =>
      setOverrides(new Map(o)),
    );
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    const sub = EntityStateStore.getInstance().flows$.subscribe((f) =>
      setFlows(f ?? []),
    );
    return () => sub.unsubscribe();
  }, []);

  useEffect(() => {
    const sub = EntityStateStore.getInstance().categories$.subscribe((c) =>
      setCategories(c ?? []),
    );
    return () => sub.unsubscribe();
  }, []);

  const load = useCallback(() => {
    void productMappingApiService.getMappings(budgetId).catch(() => {
      // Reconnect / focus healing is the backstop.
    });
  }, [budgetId]);

  useEffect(() => {
    load();
  }, [load]);

  const refetchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scheduleRefetch = useCallback(() => {
    if (refetchTimer.current) clearTimeout(refetchTimer.current);
    refetchTimer.current = setTimeout(() => {
      refetchTimer.current = null;
      load();
    }, MAPPINGS_REFETCH_DEBOUNCE_MS);
  }, [load]);

  useEffect(() => {
    const sub = productMappingApiService.mappingsChanged$.subscribe((sig) => {
      if (sig !== null && sig !== budgetId) return;
      scheduleRefetch();
    });
    return () => {
      sub.unsubscribe();
      if (refetchTimer.current) clearTimeout(refetchTimer.current);
    };
  }, [budgetId, scheduleRefetch]);

  /** The budget Flow a product currently resolves to (override beats rule). */
  const resolve = useCallback(
    (prod: string, taxonomyVer: number): ResolvedMapping | null => {
      const ov = overrides.get(mappingKey(prod, taxonomyVer));
      const flowId =
        ov ??
        mappings.find((m) => m.prod === prod && m.taxonomyVer === taxonomyVer)
          ?.flowId;
      if (!flowId) return null;
      const flow = flows.find((f) => f.id === flowId);
      return flow ? { flow, viaOverride: ov !== undefined } : null;
    },
    [mappings, overrides, flows],
  );

  /** Persist (or re-point) a product's rule - the "always" path (M8). */
  const setAlways = useCallback(
    (prod: string, taxonomyVer: number, flowId: string) =>
      request(
        (opts) =>
          productMappingApiService.setMapping(
            budgetId,
            { prod, taxonomyVer, flowId, src: 'M' },
            opts,
          ),
        {
          context: 'map product to budget flow',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, request, scheduleRefetch],
  );

  /**
   * Ask the AI which budget Flow each product best maps to (premium accept-all,
   * slice 7). A plain read (no store hydration, no optimism, no SSE
   * confirmation), but it goes through the same `request` seam for the offline
   * check + the error toast (a lapsed-premium 403 / daily-limit 429 surfaces).
   * Returns the `ApiResult` so the caller can persist the confident suggestions
   * via `setMany`; the route is `requirePremium`, so the client gate is a
   * fast pre-check, not the security boundary.
   */
  const suggest = useCallback(
    (products: Array<{ prod: string; nm: string }>) =>
      request(
        () => productMappingApiService.suggestMappings(budgetId, products),
        {
          context: 'suggest product mappings with AI',
        },
      ),
    [budgetId, request],
  );

  /**
   * Persist many product rules at once - the receipt "Needs mapping" bulk
   * map-many path (slice 6). One atomic request through the same
   * HTTP-authoritative seam as setAlways; refetches on success.
   */
  const setMany = useCallback(
    (inputs: SetProductMapping[]) =>
      request(
        (opts) => productMappingApiService.setMany(budgetId, inputs, opts),
        {
          context: 'map products to budget flows',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, request, scheduleRefetch],
  );

  /** Record a one-off override that does NOT change the saved rule (M8). */
  const setJustThisTime = useCallback(
    (prod: string, taxonomyVer: number, flowId: string) =>
      productMappingApiService.setJustThisTime(prod, taxonomyVer, flowId),
    [],
  );

  /** Remove a product's saved rule (unmap). */
  const unmap = useCallback(
    (mappingId: string) =>
      request(
        (opts) =>
          productMappingApiService.deleteMapping(budgetId, mappingId, opts),
        {
          context: 'unmap product',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, request, scheduleRefetch],
  );

  /** The saved rule for a product (ignores overrides), or undefined. */
  const ruleFor = useCallback(
    (prod: string, taxonomyVer: number): ProductFlowMapping | undefined =>
      mappings.find((m) => m.prod === prod && m.taxonomyVer === taxonomyVer),
    [mappings],
  );

  return {
    mappings,
    flows,
    categories,
    resolve,
    ruleFor,
    setAlways,
    setMany,
    suggest,
    setJustThisTime,
    unmap,
  };
}
