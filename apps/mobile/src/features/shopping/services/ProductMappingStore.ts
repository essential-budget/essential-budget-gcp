/**
 * Reactive state for a budget's product -> Flow mappings (product-budget-item-
 * mapping plan, Step 2; D15).
 *
 * The mapping analog of `ShoppingListStore`: it owns the BehaviorSubject the
 * hook renders from and is the ONLY place that applies optimistic changes and
 * reconciles server snapshots, via an `OptimisticOpRegistry` so a refetch never
 * reverts an HTTP-committed change. Every refetch / bootstrap / reconnect /
 * collaborator sink must call `hydrate` (which reconciles), NEVER a raw setter.
 *
 * It also holds the session-scoped "just this time" overrides (M8): a one-off
 * `prod -> flowId` choice that the row display, the forecast (Step 4), and
 * posting (Step 3) honor WITHOUT touching the persisted rule, so a one-off can
 * never corrupt the remembered mapping. Overrides are not persisted and clear on
 * a budget switch or reset. No SSE / fetch / React knowledge lives here.
 *
 * The mapping row's `flowId` wire key is the mapped Flow (the client keeps
 * reading the legacy key until the wire-alias slice).
 */

import { BehaviorSubject } from 'rxjs';
import type { ProductFlowMapping } from '@my-eb-app/shared/schemas/budget-tracker';
import { OptimisticOpRegistry } from '@/services/api/OptimisticOpRegistry';

/** The rule's natural key: a product within the taxonomy version that produced it. */
export function mappingKey(prod: string, taxonomyVer: number): string {
  return `${taxonomyVer}:${prod}`;
}

export class ProductMappingStore {
  private static instance: ProductMappingStore;

  private subject = new BehaviorSubject<ProductFlowMapping[] | null>(null);
  public readonly mappings$ = this.subject.asObservable();

  private ops = new OptimisticOpRegistry<ProductFlowMapping>();
  private budgetId: string | null = null;

  /** Session "just this time" overrides: mappingKey -> budget flow id. */
  private overridesSubject = new BehaviorSubject<Map<string, string>>(
    new Map(),
  );
  public readonly overrides$ = this.overridesSubject.asObservable();

  protected constructor() {}

  static getInstance(): ProductMappingStore {
    if (!ProductMappingStore.instance) {
      ProductMappingStore.instance = new ProductMappingStore();
    }
    return ProductMappingStore.instance;
  }

  /** Reset on a budget switch so stale ops / overrides cannot leak across budgets. */
  private ensureBudget(budgetId: string): void {
    if (this.budgetId === budgetId) return;
    this.budgetId = budgetId;
    this.ops.clearAll();
    this.overridesSubject.next(new Map());
  }

  get currentMappings(): ProductFlowMapping[] | null {
    return this.subject.value;
  }

  /** Apply a server mappings snapshot, reconciled against pending ops. */
  hydrate(budgetId: string, server: ProductFlowMapping[]): void {
    this.ensureBudget(budgetId);
    this.subject.next(this.ops.reconcile(server));
  }

  /** The persisted rule for a product (ignores overrides), or undefined. */
  findByCanonical(
    prod: string,
    taxonomyVer: number,
  ): ProductFlowMapping | undefined {
    return (this.currentMappings ?? []).find(
      (m) => m.prod === prod && m.taxonomyVer === taxonomyVer,
    );
  }

  /** The budget Flow a product currently resolves to: a session override wins
   * over the persisted rule. Null when neither exists. (The rule's `flowId`
   * wire key is the mapped Flow.) */
  resolveFlowId(
    prod: string,
    taxonomyVer: number,
  ): { flowId: string; viaOverride: boolean } | null {
    const ov = this.overridesSubject.value.get(mappingKey(prod, taxonomyVer));
    if (ov) return { flowId: ov, viaOverride: true };
    const rule = this.findByCanonical(prod, taxonomyVer);
    return rule ? { flowId: rule.flowId, viaOverride: false } : null;
  }

  // ============= rule mutations (optimistic, HTTP-authoritative) =============

  /** Optimistically add a new rule; returns the rollback to run on HTTP failure. */
  optimisticAdd(temp: ProductFlowMapping): () => void {
    this.ops.register(temp.id, { kind: 'present', entity: temp });
    const prev = this.currentMappings ?? [];
    this.subject.next([...prev, temp]);
    return () => {
      this.ops.clear(temp.id);
      this.subject.next(
        (this.currentMappings ?? []).filter((m) => m.id !== temp.id),
      );
    };
  }

  /** Swap the temp rule for the server row and re-key its presence op. */
  confirmAdd(tempId: string, real: ProductFlowMapping): void {
    this.ops.clear(tempId);
    this.ops.register(real.id, { kind: 'present', entity: real });
    this.subject.next(
      (this.currentMappings ?? []).map((m) => (m.id === tempId ? real : m)),
    );
  }

  /** Optimistically re-point an existing rule's Flow; returns the rollback. */
  optimisticPatch(id: string, patch: Partial<ProductFlowMapping>): () => void {
    const prev = this.currentMappings ?? [];
    const before = prev.find((m) => m.id === id);
    this.ops.register(id, {
      kind: 'patch',
      patch,
      satisfied: (s) =>
        Object.entries(patch).every(
          ([k, v]) => s[k as keyof ProductFlowMapping] === v,
        ),
    });
    this.subject.next(prev.map((m) => (m.id === id ? { ...m, ...patch } : m)));
    return () => {
      this.ops.clear(id);
      if (before) {
        this.subject.next(
          (this.currentMappings ?? []).map((m) => (m.id === id ? before : m)),
        );
      }
    };
  }

  /** Optimistically delete (unmap) a rule; returns the rollback. The absence op
   * persists past HTTP success so a stale refetch cannot resurrect it. */
  optimisticDelete(id: string): () => void {
    const prev = this.currentMappings ?? [];
    const idx = prev.findIndex((m) => m.id === id);
    const removed = idx >= 0 ? prev[idx] : undefined;
    this.ops.register(id, { kind: 'absent' });
    this.subject.next(prev.filter((m) => m.id !== id));
    return () => {
      this.ops.clear(id);
      if (removed) {
        const next = [...(this.currentMappings ?? [])];
        next.splice(Math.min(idx, next.length), 0, removed);
        this.subject.next(next);
      }
    };
  }

  // ============= "just this time" overrides (M8, session-scoped) =============

  setOverride(prod: string, taxonomyVer: number, flowId: string): void {
    const next = new Map(this.overridesSubject.value);
    next.set(mappingKey(prod, taxonomyVer), flowId);
    this.overridesSubject.next(next);
  }

  clearOverride(prod: string, taxonomyVer: number): void {
    const next = new Map(this.overridesSubject.value);
    if (next.delete(mappingKey(prod, taxonomyVer))) {
      this.overridesSubject.next(next);
    }
  }

  /** Drop everything (sign-out / budget teardown). */
  reset(): void {
    this.ops.clearAll();
    this.budgetId = null;
    this.subject.next(null);
    this.overridesSubject.next(new Map());
  }
}

export const productMappingStore = ProductMappingStore.getInstance();
