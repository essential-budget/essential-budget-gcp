/**
 * ProductMappingApiService - product -> Flow mapping CRUD + live sync
 * (product-budget-item-mapping plan, Step 2; D15). The wire speaks `flowId`
 * only (the legacy `itemId` window closed in slice 5.1).
 *
 * The HTTP + SSE layer over `ProductMappingStore`. Every mutation is
 * HTTP-authoritative: it applies the optimistic change through the store
 * (registering a reconciliation op), calls the API, and on HTTP FAILURE rolls
 * back and RE-THROWS - it never swallows an error. On success the optimistic op
 * stays registered until a refetch confirms the server reflects it, so a slow /
 * missed / absent SSE echo can never revert a committed change.
 *
 * Liveness mirrors the shopping-list service: a `product-mapping` SSE event (or
 * an SSE reconnect) emits a `mappingsChanged$` signal and the hook
 * debounce-refetches. All refetch sinks land in the store's reconciling
 * `hydrate`, never a raw setter.
 */

import { Subject } from 'rxjs';
import { ApiClient } from '@/services/api/ApiClient';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { dataSyncSSE } from '@/services/DataSyncSSEService';
import { generateCorrelationId } from '@eb-app/sse-client';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import type {
  ProductFlowMapping,
  SetProductMapping,
  BulkSetProductMappingsResult,
  ReassignProductMappingsResult,
  ProductMappingSuggestion,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';
import { ProductMappingStore, mappingKey } from './ProductMappingStore';

export class ProductMappingApiService {
  private static instance: ProductMappingApiService;

  private apiClient = ApiClient.getInstance();
  private store = ProductMappingStore.getInstance();

  private mappingsChangedSubject = new Subject<string | null>();
  /** Fires the budgetId whose mappings changed (null = reconnect: refetch anyway). */
  public readonly mappingsChanged$ = this.mappingsChangedSubject.asObservable();

  public readonly mappings$ = this.store.mappings$;
  public readonly overrides$ = this.store.overrides$;

  protected constructor() {
    EntityStateStore.getInstance().sseReconnected$.subscribe(() => {
      this.mappingsChangedSubject.next(null);
    });
    dataSyncSSE.subscribe('product-mapping', (event) =>
      this.mappingsChangedSubject.next(
        (event as { budgetId: string }).budgetId,
      ),
    );
  }

  static getInstance(): ProductMappingApiService {
    if (!ProductMappingApiService.instance) {
      ProductMappingApiService.instance = new ProductMappingApiService();
    }
    return ProductMappingApiService.instance;
  }

  // ============= reads (hydrate the store, reconciled) =============

  /**
   * AI placement (M4, Step 6, PREMIUM): ask the server which budget Flow each
   * product best maps to. Suggest-only - the caller confirms via setMapping.
   * The endpoint is premium-gated (403 for free users) and draws the unified AI
   * budget; this is a plain read (no store hydration).
   */
  async suggestMappings(
    budgetId: string,
    products: Array<{ prod: string; nm: string }>,
  ): Promise<ProductMappingSuggestion[]> {
    const { suggestions } = await this.apiClient.request<{
      suggestions: ProductMappingSuggestion[];
    }>('POST', `/api/budgets/${budgetId}/product-mappings/suggest`, {
      products,
    });
    return suggestions;
  }

  async getMappings(budgetId: string): Promise<ProductFlowMapping[]> {
    const { mappings } = await this.apiClient.request<{
      mappings: ProductFlowMapping[];
    }>('GET', `/api/budgets/${budgetId}/product-mappings`);
    this.store.hydrate(budgetId, mappings);
    return mappings;
  }

  // ============= mutations (optimistic, HTTP-authoritative) =============

  /**
   * Set (or re-point) a product's persisted rule - the "always" path (M8). When
   * a rule already exists for the canonical it is patched in place; otherwise a
   * new rule is added with a temp id that the server row replaces.
   */
  async setMapping(
    budgetId: string,
    input: SetProductMapping,
    opts?: ApiCallOptions,
  ): Promise<ProductFlowMapping> {
    const taxonomyVer = input.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
    const existing = this.store.findByCanonical(input.prod, taxonomyVer);
    // A persisted rule clears any "just this time" override for that product.
    this.store.clearOverride(input.prod, taxonomyVer);

    if (existing) {
      const rollback = this.store.optimisticPatch(existing.id, {
        flowId: input.flowId,
        src: input.src,
      });
      try {
        return await this.apiClient.request<ProductFlowMapping>(
          'PUT',
          `/api/budgets/${budgetId}/product-mappings`,
          { ...input, taxonomyVer },
          { correlationId: opts?.correlationId },
        );
      } catch (error) {
        rollback();
        throw error;
      }
    }

    const tempId = `temp-${opts?.correlationId ?? generateCorrelationId()}`;
    const rollback = this.store.optimisticAdd(
      this.makeTempMapping(tempId, budgetId, input, taxonomyVer),
    );
    try {
      const real = await this.apiClient.request<ProductFlowMapping>(
        'PUT',
        `/api/budgets/${budgetId}/product-mappings`,
        { ...input, taxonomyVer },
        { correlationId: opts?.correlationId },
      );
      this.store.confirmAdd(tempId, real);
      return real;
    } catch (error) {
      rollback();
      throw error;
    }
  }

  /**
   * Bulk-upsert many product rules at once - the receipt "Needs mapping" map-many
   * path (slice 6 free bulk-manual-map; the same atomic endpoint also serves the
   * premium accept-all, slice 7). Optimistically applies every row through the
   * store (a new add or a re-point, exactly like setMapping), calls the atomic
   * bulk endpoint, and on HTTP FAILURE rolls every row back and re-throws
   * (HTTP-authoritative - it never swallows an error). On success each new row's
   * temp id is swapped for its server row; any canonical the server SKIPPED (its
   * target Flow is not in this budget) has its optimistic op rolled back so the
   * product returns to Needs-mapping. Inputs are de-duplicated by canonical (last
   * wins) so one product is never double-applied. Returns the bulk result.
   */
  async setMany(
    budgetId: string,
    inputs: SetProductMapping[],
    opts?: ApiCallOptions,
  ): Promise<BulkSetProductMappingsResult> {
    // De-dupe by canonical so each product yields exactly one optimistic op.
    const byKey = new Map<string, SetProductMapping>();
    for (const input of inputs) {
      const taxonomyVer = input.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
      byKey.set(mappingKey(input.prod, taxonomyVer), { ...input, taxonomyVer });
    }
    const rows = Array.from(byKey.values());

    // Apply each row optimistically, tracking its rollback (+ temp id for adds).
    const pending = rows.map((input) => {
      const taxonomyVer = input.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
      // A persisted rule clears any "just this time" override for that product.
      this.store.clearOverride(input.prod, taxonomyVer);
      const existing = this.store.findByCanonical(input.prod, taxonomyVer);
      if (existing) {
        const rollback = this.store.optimisticPatch(existing.id, {
          flowId: input.flowId,
          src: input.src,
        });
        return { input, taxonomyVer, rollback, tempId: undefined };
      }
      const tempId = `temp-${generateCorrelationId()}`;
      const rollback = this.store.optimisticAdd(
        this.makeTempMapping(tempId, budgetId, input, taxonomyVer),
      );
      return { input, taxonomyVer, rollback, tempId };
    });

    let result: BulkSetProductMappingsResult;
    try {
      result = await this.apiClient.request<BulkSetProductMappingsResult>(
        'PUT',
        `/api/budgets/${budgetId}/product-mappings/bulk`,
        { mappings: rows },
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      pending.forEach((p) => p.rollback());
      throw error;
    }

    const skipped = new Set(result.skipped);
    const savedByKey = new Map(
      result.mappings.map((m) => [mappingKey(m.prod, m.taxonomyVer), m]),
    );
    for (const p of pending) {
      if (skipped.has(p.input.prod)) {
        // Server rejected this canonical (Flow not in budget) -> revert its op.
        p.rollback();
        continue;
      }
      if (p.tempId) {
        const real = savedByKey.get(mappingKey(p.input.prod, p.taxonomyVer));
        if (real) this.store.confirmAdd(p.tempId, real);
      }
      // Existing re-point rows: their patch op clears on the next reconciling refetch.
    }
    return result;
  }

  /** Delete (unmap) a product's persisted rule by mapping id. */
  async deleteMapping(
    budgetId: string,
    mappingId: string,
    opts?: ApiCallOptions,
  ): Promise<void> {
    const rollback = this.store.optimisticDelete(mappingId);
    try {
      await this.apiClient.request(
        'DELETE',
        `/api/budgets/${budgetId}/product-mappings/${mappingId}`,
        undefined,
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollback();
      throw error;
    }
  }

  /**
   * Reassign every product mapped to `from` over to `to` (M10, Step 5) - run
   * before deleting a Flow so its products keep a budget home instead of
   * cascade-unmapping. Optimistically repoints the affected rules in the store
   * (so any open shopping view updates) and rolls back on HTTP failure.
   */
  async reassignMappings(
    budgetId: string,
    from: string,
    to: string,
    opts?: ApiCallOptions,
  ): Promise<ReassignProductMappingsResult> {
    const affected = (this.store.currentMappings ?? []).filter(
      (m) => m.flowId === from,
    );
    const rollbacks = affected.map((m) =>
      this.store.optimisticPatch(m.id, { flowId: to }),
    );
    try {
      return await this.apiClient.request<ReassignProductMappingsResult>(
        'PUT',
        `/api/budgets/${budgetId}/product-mappings/reassign`,
        { from, to },
        { correlationId: opts?.correlationId },
      );
    } catch (error) {
      rollbacks.forEach((rb) => rb());
      throw error;
    }
  }

  /** Record a session "just this time" override (no server call, no rule change). */
  setJustThisTime(prod: string, taxonomyVer: number, flowId: string): void {
    this.store.setOverride(prod, taxonomyVer, flowId);
  }

  private makeTempMapping(
    id: string,
    budgetId: string,
    input: SetProductMapping,
    taxonomyVer: number,
  ): ProductFlowMapping {
    return {
      id,
      bgt: budgetId,
      prod: input.prod,
      taxonomyVer,
      flowId: input.flowId,
      src: input.src ?? 'M',
      cre: new Date(),
      upd: new Date(),
      ver: 1,
    };
  }
}

export const productMappingApiService = ProductMappingApiService.getInstance();
