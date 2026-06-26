/**
 * Product -> budget Item mapping state hook (product-budget-item-mapping plan,
 * Step 2; D15).
 *
 * Holds a budget's mapping rules + the session "just this time" overrides from
 * the reconciled store, plus the budget's Items (from `EntityStateStore`) so a
 * caller can resolve "what Item does this product map to" for display. Mutations
 * go through the service (HTTP-authoritative, optimistic) via `useApiRequest`
 * passing `(opts)` with `awaitSSEConfirmation`; a `product-mapping` SSE event (or
 * reconnect) triggers a debounced refetch into the store's reconciling hydrate.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import type { Item, Category } from '@my-eb-app/shared/types/budget-tracker';
import type {
  ProductBudgetMapping,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { useApiRequest } from '@/core/hooks/useApiRequest';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { productMappingApiService } from '../services/ProductMappingApiService';
import { mappingKey } from '../services/ProductMappingStore';

export const MAPPINGS_REFETCH_DEBOUNCE_MS = 250;

export interface ResolvedMapping {
  item: Item;
  viaOverride: boolean; // true = a "just this time" override, not the saved rule
}

export function useProductMappings(budgetId: string) {
  const [mappings, setMappings] = useState<ProductBudgetMapping[]>([]);
  const [overrides, setOverrides] = useState<Map<string, string>>(new Map());
  const [items, setItems] = useState<Item[]>(
    () => EntityStateStore.getInstance().currentItems ?? [],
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
    const sub = EntityStateStore.getInstance().items$.subscribe((i) =>
      setItems(i ?? []),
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

  /** The budget Item a product currently resolves to (override beats rule). */
  const resolve = useCallback(
    (prod: string, taxonomyVer: number): ResolvedMapping | null => {
      const ov = overrides.get(mappingKey(prod, taxonomyVer));
      const itemId =
        ov ??
        mappings.find((m) => m.prod === prod && m.taxonomyVer === taxonomyVer)
          ?.itemId;
      if (!itemId) return null;
      const item = items.find((i) => i.id === itemId);
      return item ? { item, viaOverride: ov !== undefined } : null;
    },
    [mappings, overrides, items],
  );

  /** Persist (or re-point) a product's rule - the "always" path (M8). */
  const setAlways = useCallback(
    (prod: string, taxonomyVer: number, itemId: string) =>
      request(
        (opts) =>
          productMappingApiService.setMapping(
            budgetId,
            { prod, taxonomyVer, itemId, src: 'M' },
            opts,
          ),
        {
          context: 'map product to budget item',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, request, scheduleRefetch],
  );

  /**
   * Ask the AI which budget Item each product best maps to (premium accept-all,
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
          context: 'map products to budget items',
          awaitSSEConfirmation: true,
          onSuccess: scheduleRefetch,
        },
      ),
    [budgetId, request, scheduleRefetch],
  );

  /** Record a one-off override that does NOT change the saved rule (M8). */
  const setJustThisTime = useCallback(
    (prod: string, taxonomyVer: number, itemId: string) =>
      productMappingApiService.setJustThisTime(prod, taxonomyVer, itemId),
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
    (prod: string, taxonomyVer: number): ProductBudgetMapping | undefined =>
      mappings.find((m) => m.prod === prod && m.taxonomyVer === taxonomyVer),
    [mappings],
  );

  return {
    mappings,
    items,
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
