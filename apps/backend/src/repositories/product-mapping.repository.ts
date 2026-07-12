/**
 * Product -> budget Flow mapping repository (product-budget-item-mapping +
 * tracked-posting plan, section 4.1, Step 2).
 *
 * Budget-scoped CRUD for the remembered rule (one Flow per canonical product per
 * budget, M2). Every query carries an atomic `budget_access` RLS check (reads
 * need any accepted access; mutations need 'edit'/'owner'); an upsert also
 * verifies the target Flow belongs to the SAME budget so a mapping can never
 * point across budgets. All mutations run in `executeInTransaction()` and are
 * idempotent: the upsert is a single INSERT ... ON CONFLICT keyed by
 * (budget, canonical, taxonomy_version), a repeat delete is a no-op. SSE events
 * carry the complete, version-stamped mapping (D15), routed to collaborators.
 *
 * Item -> Flow rename status: the wire speaks `flowId` only (the legacy
 * `itemId` twins closed in slice 5.1), and migration 107 (slice 6.1) renamed
 * the DB column to `product_budget_mappings.flow_id` referencing `flows`.
 *
 * pgUserId is used for ALL database operations; firebaseUid is used ONLY for SSE
 * routing (it reaches the repo via RepositoryOptions, never as a method arg).
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';
import { createProductMappingEvent } from '../types/events';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import type {
  ProductFlowMapping,
  SetProductMapping,
  BulkSetProductMappingsResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface ProductMappingRow {
  id: string;
  budget_id: string;
  product_canonical: string;
  taxonomy_version: number;
  flow_id: string;
  created_by_user_id: string | null;
  source: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}

function rowToMapping(row: ProductMappingRow): ProductFlowMapping {
  return {
    id: row.id,
    bgt: row.budget_id,
    prod: row.product_canonical,
    taxonomyVer: row.taxonomy_version,
    flowId: row.flow_id,
    ...(row.created_by_user_id && { by: row.created_by_user_id }),
    src: row.source === 'A' ? 'A' : 'M',
    cre: row.created_at,
    upd: row.updated_at,
    ver: row.version,
  };
}

export class ProductMappingRepository extends BaseRepository<ProductFlowMapping> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /** All of a budget's mappings (read-level RLS via budget_access). */
  async getMappings(
    pgUserId: string,
    budgetId: string,
  ): Promise<ProductFlowMapping[]> {
    const rows = await this.sqlClient<ProductMappingRow[]>`
      SELECT m.* FROM product_budget_mappings m
      INNER JOIN budget_access ba ON ba.budget_id = m.budget_id
      WHERE m.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY m.product_canonical
    `;
    return rows.map(rowToMapping);
  }

  /**
   * Remembered-rule lookup for posting (Step 3) / forecast (Step 4): the
   * mappings for a set of canonical products. Read-level RLS via budget_access.
   * Callers match by `prod` within the row's `taxonomyVer`.
   */
  async resolveForCanonicals(
    pgUserId: string,
    budgetId: string,
    canonicals: string[],
  ): Promise<ProductFlowMapping[]> {
    if (canonicals.length === 0) return [];
    const rows = await this.sqlClient<ProductMappingRow[]>`
      SELECT m.* FROM product_budget_mappings m
      INNER JOIN budget_access ba ON ba.budget_id = m.budget_id
      WHERE m.budget_id = ${budgetId}::uuid
        AND m.product_canonical = ANY(${canonicals}::text[])
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return rows.map(rowToMapping);
  }

  /**
   * Upsert one mapping - the picker's "always" path (M8). Atomic INSERT ...
   * ON CONFLICT keyed by (budget, canonical, taxonomy_version): a fresh map
   * inserts, re-mapping the same product updates the Flow and bumps the version.
   * RLS ('edit'/'owner') and the target-Flow-in-budget check are both embedded,
   * so no access (or a Flow from another budget) yields no row -> null. The
   * `inserted` flag (xmax = 0 only on a true INSERT) picks create vs update SSE.
   */
  async upsertMapping(
    pgUserId: string,
    budgetId: string,
    input: SetProductMapping,
  ): Promise<ProductFlowMapping | null> {
    return this.executeInTransaction(() =>
      this.upsertMappingRow(pgUserId, budgetId, input),
    );
  }

  /**
   * Bulk upsert many mappings in ONE atomic transaction - the receipt "Needs
   * mapping" map-many path (free bulk-manual-map + premium accept-all). Reuses
   * the SAME per-row upsert (atomic RLS + flow-in-budget in the WHERE) so a row
   * whose target Flow is not in this budget yields no row and is reported as
   * SKIPPED rather than failing the batch. Each saved row fires one
   * create/update SSE (queued and flushed after commit by executeInTransaction).
   * Either the whole burst commits or it all rolls back.
   */
  async upsertMany(
    pgUserId: string,
    budgetId: string,
    inputs: SetProductMapping[],
  ): Promise<BulkSetProductMappingsResult> {
    return this.executeInTransaction(async () => {
      const mappings: ProductFlowMapping[] = [];
      const skipped: string[] = [];
      for (const input of inputs) {
        const mapping = await this.upsertMappingRow(pgUserId, budgetId, input);
        if (mapping) mappings.push(mapping);
        else skipped.push(input.prod); // no access (whole batch rolls back) or Flow not in budget
      }
      return { mappings, skipped };
    });
  }

  /**
   * One INSERT ... ON CONFLICT upsert with the atomic RLS + target-Flow-in-budget
   * guard embedded in the WHERE, plus its create/update SSE. MUST run inside an
   * executeInTransaction context (its event is queued, not flushed here); both
   * upsertMapping (single) and upsertMany (bulk) wrap it so the SQL lives once.
   * Returns null when access fails or the Flow is not in this budget (no row).
   * The target Flow comes from `flowId`.
   */
  private async upsertMappingRow(
    pgUserId: string,
    budgetId: string,
    input: SetProductMapping,
  ): Promise<ProductFlowMapping | null> {
    const taxonomyVer = input.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
    const flowId = input.flowId;
    // toctou-ignore: atomic upsert; RLS + flow-in-budget embedded in the WHERE
    const [row] = await this.sqlClient<
      Array<ProductMappingRow & { inserted: boolean }>
    >`
      INSERT INTO product_budget_mappings
        (budget_id, product_canonical, taxonomy_version, flow_id, created_by_user_id, source)
      SELECT ${budgetId}::uuid, ${input.prod}, ${taxonomyVer}, ${flowId}::uuid,
             ${pgUserId}::uuid, ${input.src}
      WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        AND EXISTS (
          SELECT 1 FROM flows it
          WHERE it.id = ${flowId}::uuid AND it.budget_id = ${budgetId}::uuid
        )
      ON CONFLICT (budget_id, product_canonical, taxonomy_version)
      DO UPDATE SET
        flow_id = EXCLUDED.flow_id,
        source = EXCLUDED.source,
        created_by_user_id = EXCLUDED.created_by_user_id,
        version = product_budget_mappings.version + 1,
        updated_at = now()
      RETURNING *, (xmax = 0) AS inserted
    `;
    if (!row) return null; // no access, or target Flow not in this budget
    const action = row.inserted ? 'create' : 'update';
    await this.publishMappingEvent(action, pgUserId, budgetId, row);
    return rowToMapping(row);
  }

  /** Delete (unmap) one mapping by id. Idempotent: a second delete is a no-op. */
  async deleteMapping(
    pgUserId: string,
    budgetId: string,
    mappingId: string,
  ): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<ProductMappingRow[]>`
        DELETE FROM product_budget_mappings m
        WHERE m.id = ${mappingId}::uuid
          AND m.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = m.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING *
      `;
      if (!row) return false; // already gone (or no access) - idempotent no-op
      await this.publishMappingEvent('delete', pgUserId, budgetId, row);
      return true;
    });
  }

  /**
   * Reassign every mapping pointing at `fromFlowId` over to `toFlowId` (M10,
   * Step 5) - used before deleting a Flow so its products keep a budget home
   * instead of cascade-unmapping. Atomic + RLS ('edit'/'owner') with both Flows
   * verified in this budget; returns null (so the route 404s) when access fails
   * or either Flow is absent, distinct from a valid no-op (0 mappings).
   *
   * A simple repoint: the UNIQUE(budget, canonical, version) constraint already
   * guarantees a canonical maps to exactly ONE Flow, so the target can never
   * already map a canonical the source maps - the UPDATE cannot conflict (if the
   * invariant were ever broken it would throw, a loud failure, not silent loss).
   * Each repointed row fires an `update` so collaborators' stores reconcile.
   */
  async reassignAllForFlow(
    pgUserId: string,
    budgetId: string,
    fromFlowId: string,
    toFlowId: string,
  ): Promise<{ reassigned: number } | null> {
    return this.executeInTransaction(async () => {
      // Gate: edit access + both Flows live in this budget. Distinguishes a
      // denied/invalid request (-> null -> 404) from a valid 0-mapping no-op.
      // toctou-ignore: false positive (independent review 2026-06-21). This gate
      // SELECT only chooses 404 vs 0-mapping no-op; the UPDATE below re-embeds atomic
      // budget_access + flows-in-budget RLS, so a stale read cannot cause an
      // unauthorized write, making FOR UPDATE here unnecessary.
      const [ok] = await this.sqlClient<Array<{ ok: boolean }>>`
        SELECT true AS ok
        WHERE EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = ${budgetId}::uuid
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND EXISTS (SELECT 1 FROM flows it WHERE it.id = ${fromFlowId}::uuid AND it.budget_id = ${budgetId}::uuid)
          AND EXISTS (SELECT 1 FROM flows it WHERE it.id = ${toFlowId}::uuid AND it.budget_id = ${budgetId}::uuid)
      `;
      if (!ok) return null; // no access, or a Flow is not in this budget

      // Repoint every mapping from -> to. RLS + target-in-budget re-embedded so
      // the UPDATE is atomically safe regardless of the gate above.
      // toctou-ignore: UPDATE with atomic budget_access + target-in-budget EXISTS
      const movedRows = await this.sqlClient<ProductMappingRow[]>`
        UPDATE product_budget_mappings a
        SET flow_id = ${toFlowId}::uuid, version = a.version + 1, updated_at = now()
        WHERE a.flow_id = ${fromFlowId}::uuid
          AND a.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = a.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND EXISTS (SELECT 1 FROM flows it WHERE it.id = ${toFlowId}::uuid AND it.budget_id = ${budgetId}::uuid)
        RETURNING *
      `;
      for (const row of movedRows) {
        await this.publishMappingEvent('update', pgUserId, budgetId, row);
      }
      return { reassigned: movedRows.length };
    });
  }

  // --- SSE -----------------------------------------------------------------

  private async publishMappingEvent(
    action: 'create' | 'update' | 'delete',
    pgUserId: string,
    budgetId: string,
    row: ProductMappingRow,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const shared = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createProductMappingEvent(
        action,
        this.firebaseUid,
        budgetId,
        row.id,
        rowToMapping(row),
        this.correlationId,
        shared,
      ),
    );
  }
}

export function createProductMappingRepository(
  options?: RepositoryOptions,
): ProductMappingRepository {
  return new ProductMappingRepository(options);
}
