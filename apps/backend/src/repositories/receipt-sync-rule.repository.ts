/**
 * Receipt sync rules + build cache repository (receipt-based budgeting v2,
 * slice S3; decision E8).
 *
 * Budget-scoped access to the two migration-127 tables:
 *
 * - `receipt_sync_rules`: durable routing verdicts. kind 'M' rows carry a
 *   merchant verdict (flow set = route, flow NULL = skip); kind 'P' rows are
 *   product SKIP verdicts only (product ROUTING verdicts live in
 *   `product_budget_mappings`, written through ProductMappingRepository - the
 *   127 CHECK makes a product routing row here impossible).
 * - `receipt_sync_build_cache`: validated AI build results keyed by the
 *   residue hash (`hashReceiptBudgetBuildInput`), so a repeat sync with
 *   nothing new makes no AI call (E8).
 *
 * Precedence is enforced at WRITE time: `upsertUserRule` (source 'M') always
 * wins, `upsertAiRule` (source 'A') inserts or updates ONLY rows that are not
 * user-sourced (ON CONFLICT ... WHERE source <> 'M'), so an accepted AI
 * placement can never overwrite a user decision.
 *
 * Every query embeds the atomic budget_access RLS check (reads: any accepted
 * access; mutations: 'edit'/'owner'), and a routing upsert additionally
 * verifies the target flow belongs to the SAME budget. Mutations run in
 * `executeInTransaction()`. No SSE: no client store consumes rules (the S7 UI
 * renders proposals, not rules); when a rule surface ships, events follow the
 * ProductMappingRepository pattern.
 *
 * pgUserId is used for ALL database operations; firebaseUid never reaches
 * this repository.
 */

import { BaseRepository, type RepositoryOptions } from './base.repository';
import type { SyncRuleLite } from '../services/receipt-budget-residue.core';
import type { ValidatedReceiptBudgetBuild } from '../services/receipt-budget-build.core';

/** Newest cache rows kept per budget; older rows are pruned on store. */
export const RECEIPT_SYNC_CACHE_KEEP = 10;

export interface ReceiptSyncRule extends SyncRuleLite {
  id: string;
  bgt: string;
  taxonomyVer: number;
  ver: number;
}

export interface ReceiptSyncRuleInput {
  kind: 'M' | 'P';
  /** merchant_normalized (kind 'M') or product_canonical (kind 'P'). */
  key: string;
  /** Routing target flow; null = skip. kind 'P' MUST be null (127 CHECK). */
  flowId: string | null;
  /** Product taxonomy version; ignored for merchants (pinned 0). */
  taxonomyVer?: number;
}

export interface CachedReceiptBudgetBuild {
  residueHash: string;
  model: string;
  result: ValidatedReceiptBudgetBuild;
}

interface SyncRuleRow {
  id: string;
  budget_id: string;
  kind: string;
  rule_key: string;
  taxonomy_version: number;
  flow_id: string | null;
  created_by_user_id: string | null;
  source: string;
  created_at: Date;
  updated_at: Date;
  version: number;
}

interface CacheRow {
  residue_hash: string;
  model: string;
  result: ValidatedReceiptBudgetBuild;
}

function rowToRule(row: SyncRuleRow): ReceiptSyncRule {
  return {
    id: row.id,
    bgt: row.budget_id,
    kind: row.kind === 'P' ? 'P' : 'M',
    key: row.rule_key,
    taxonomyVer: row.taxonomy_version,
    flowId: row.flow_id,
    source: row.source === 'A' ? 'A' : 'M',
    ver: row.version,
  };
}

export class ReceiptSyncRuleRepository extends BaseRepository<ReceiptSyncRule> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  /** All of a budget's sync rules (read-level RLS via budget_access). */
  async getRules(
    pgUserId: string,
    budgetId: string,
  ): Promise<ReceiptSyncRule[]> {
    const rows = await this.sqlClient<SyncRuleRow[]>`
      SELECT sr.* FROM receipt_sync_rules sr
      INNER JOIN budget_access ba ON ba.budget_id = sr.budget_id
      WHERE sr.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY sr.kind, sr.rule_key
    `;
    return rows.map(rowToRule);
  }

  /**
   * Upsert one USER verdict (source 'M'). The latest user decision always
   * wins: it replaces any prior rule for the key, user- or AI-sourced.
   * Returns null when access fails or a routing target flow is not in this
   * budget (no row written).
   */
  async upsertUserRule(
    pgUserId: string,
    budgetId: string,
    input: ReceiptSyncRuleInput,
  ): Promise<ReceiptSyncRule | null> {
    return this.executeInTransaction(() =>
      this.upsertRuleRow(pgUserId, budgetId, input, 'M'),
    );
  }

  /**
   * Upsert one ACCEPTED-AI verdict (source 'A'). Precedence: never overwrites
   * a user rule - the ON CONFLICT update is guarded by `source <> 'M'`, so a
   * conflicting user row survives byte-for-byte and null is returned (which
   * callers treat as "already answered by the user").
   */
  async upsertAiRule(
    pgUserId: string,
    budgetId: string,
    input: ReceiptSyncRuleInput,
  ): Promise<ReceiptSyncRule | null> {
    return this.executeInTransaction(() =>
      this.upsertRuleRow(pgUserId, budgetId, input, 'A'),
    );
  }

  /**
   * One INSERT ... ON CONFLICT upsert with the atomic RLS ('edit'/'owner')
   * and, for routing verdicts, the target-flow-in-budget guard embedded in
   * the WHERE. Merchant keys pin taxonomy_version 0 (127 CHECK). MUST run
   * inside an executeInTransaction context; both public upserts wrap it so
   * the SQL lives once.
   */
  private async upsertRuleRow(
    pgUserId: string,
    budgetId: string,
    input: ReceiptSyncRuleInput,
    source: 'M' | 'A',
  ): Promise<ReceiptSyncRule | null> {
    const taxonomyVer = input.kind === 'M' ? 0 : (input.taxonomyVer ?? 1);
    const overwriteUserRules = source === 'M';
    // toctou-ignore: atomic upsert; RLS + flow-in-budget embedded in the WHERE
    const [row] = await this.sqlClient<SyncRuleRow[]>`
      INSERT INTO receipt_sync_rules
        (budget_id, kind, rule_key, taxonomy_version, flow_id, created_by_user_id, source)
      SELECT ${budgetId}::uuid, ${input.kind}, ${input.key}, ${taxonomyVer},
             ${input.flowId}::uuid, ${pgUserId}::uuid, ${source}
      WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        AND (
          ${input.flowId}::uuid IS NULL
          OR EXISTS (
            SELECT 1 FROM flows f
            WHERE f.id = ${input.flowId}::uuid AND f.budget_id = ${budgetId}::uuid
          )
        )
      ON CONFLICT (budget_id, kind, rule_key, taxonomy_version)
      DO UPDATE SET
        flow_id = EXCLUDED.flow_id,
        source = EXCLUDED.source,
        created_by_user_id = EXCLUDED.created_by_user_id,
        version = receipt_sync_rules.version + 1,
        updated_at = now()
      WHERE ${overwriteUserRules} OR receipt_sync_rules.source <> 'M'
      RETURNING *
    `;
    return row ? rowToRule(row) : null;
  }

  /**
   * Delete kind-'P' skip rules for the given product canonicals - the
   * product-mapping confirm hook: once a user maps a product, the mapping IS
   * the durable verdict, and a stale AI skip must not keep covering the
   * product after a later unmap. Idempotent; returns rows removed.
   */
  async deleteProductSkips(
    pgUserId: string,
    budgetId: string,
    productCanonicals: string[],
    taxonomyVer: number,
  ): Promise<number> {
    if (productCanonicals.length === 0) return 0;
    return this.executeInTransaction(async () => {
      const rows = await this.sqlClient<Array<{ id: string }>>`
        DELETE FROM receipt_sync_rules sr
        WHERE sr.budget_id = ${budgetId}::uuid
          AND sr.kind = 'P'
          AND sr.rule_key = ANY(${productCanonicals}::text[])
          AND sr.taxonomy_version = ${taxonomyVer}
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = sr.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING sr.id
      `;
      return rows.length;
    });
  }

  /** Cached validated build for a residue hash, or null (read-level RLS). */
  async getCachedBuild(
    pgUserId: string,
    budgetId: string,
    residueHash: string,
  ): Promise<CachedReceiptBudgetBuild | null> {
    const [row] = await this.sqlClient<CacheRow[]>`
      SELECT bc.residue_hash, bc.model, bc.result
      FROM receipt_sync_build_cache bc
      INNER JOIN budget_access ba ON ba.budget_id = bc.budget_id
      WHERE bc.budget_id = ${budgetId}::uuid
        AND bc.residue_hash = ${residueHash}
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    if (!row) return null;
    return {
      residueHash: row.residue_hash,
      model: row.model,
      result: row.result,
    };
  }

  /**
   * Store a validated build under its residue hash and prune the budget's
   * cache to the newest RECEIPT_SYNC_CACHE_KEEP rows. Idempotent: a same-hash
   * re-store is ON CONFLICT DO NOTHING (identical input implies an identical
   * validated result). RLS 'edit'/'owner' on both statements.
   */
  async storeCachedBuild(
    pgUserId: string,
    budgetId: string,
    residueHash: string,
    model: string,
    result: ValidatedReceiptBudgetBuild,
  ): Promise<void> {
    await this.executeInTransaction(async () => {
      // toctou-ignore: atomic INSERT with RLS embedded in the WHERE
      // The result binds as an OBJECT: porsager types the ::jsonb placeholder
      // and would store a pre-stringified value as a jsonb STRING scalar (the
      // migration-121 double-encoding class).
      await this.sqlClient`
        INSERT INTO receipt_sync_build_cache
          (budget_id, residue_hash, model, result, created_by_user_id)
        SELECT ${budgetId}::uuid, ${residueHash}, ${model},
               ${result as never}::jsonb, ${pgUserId}::uuid
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        ON CONFLICT (budget_id, residue_hash) DO NOTHING
      `;
      // toctou-ignore: atomic DELETE with the same RLS embedded
      await this.sqlClient`
        DELETE FROM receipt_sync_build_cache bc
        WHERE bc.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = bc.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
          AND bc.id NOT IN (
            SELECT keep.id FROM receipt_sync_build_cache keep
            WHERE keep.budget_id = ${budgetId}::uuid
            ORDER BY keep.created_at DESC, keep.id
            LIMIT ${RECEIPT_SYNC_CACHE_KEEP}
          )
      `;
    });
  }
}

export function createReceiptSyncRuleRepository(
  options?: RepositoryOptions,
): ReceiptSyncRuleRepository {
  return new ReceiptSyncRuleRepository(options);
}
