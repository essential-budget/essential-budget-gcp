/**
 * Rule-write hooks for the receipt attach/confirm paths (receipt-based
 * budgeting v2, slice S3; decision E8: every user decision writes a durable
 * mapping rule).
 *
 * Three user actions carry routing information today, and each now leaves a
 * durable `receipt_sync_rules` verdict so the Sync engine never re-asks (and
 * never re-pays for) a question the user already answered:
 *
 * - ATTACH (single or bulk): linking a receipt to a schedule's event says
 *   "receipts from this merchant belong to that schedule's flow" - a merchant
 *   ROUTING rule.
 * - CONFIRM-ASSOCIATION (the itemized split commit): the user routed this
 *   merchant's receipt per product, so the merchant itself gets a SKIP rule
 *   (mixed basket: no blanket flow; products route individually via
 *   `product_budget_mappings`).
 * - PRODUCT MAPPING upsert (single or bulk): the mapping IS the durable
 *   product verdict; any kind-'P' AI skip row for the product is cleared so a
 *   later unmap re-opens the product instead of leaving it invisibly covered.
 *
 * All hooks are user-sourced ('M') upserts: the LATEST user decision wins,
 * replacing an earlier user or AI rule (attach after itemize flips skip back
 * to a route, and vice versa). Detach deliberately writes nothing: the
 * correction path is attaching to the right flow, which overwrites.
 *
 * The hooks run AFTER the primary mutation commits and are NON-FATAL: rules
 * are derived memory, so a failed hook logs and degrades to "the merchant
 * re-enters the residue and gets re-asked" - it never fails the user's
 * request. Rule keys go through `merchantRuleKey` (the ONE shared derivation
 * in `receipt-merchant-key.ts`, which the facts row mappings also import) so
 * a hook-written rule is byte-identical to the residue's grouping key;
 * receipts with no merchant at all are skipped (nothing durable to key on).
 *
 * Test seam (the receiptQuotaContextDeps pattern): unit tests swap the
 * factories/sql directly instead of mock.module, which is process-global and
 * leaks across the pinned-order unit suite (D-034/D-035). Defaults are
 * call-time wrappers so live-binding rewires still apply.
 */

import type postgres from 'postgres';
import { sql as defaultSql } from '../db/config';
import { createReceiptSyncRuleRepository } from '../repositories/receipt-sync-rule.repository';
import { merchantRuleKey } from './receipt-merchant-key';
import type { RepositoryOptions } from '../repositories/base.repository';
import type { SetProductMapping } from '@my-eb-app/shared/schemas/budget-tracker';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';

export const receiptSyncRuleHookDeps = {
  createReceiptSyncRuleRepository: ((options?: RepositoryOptions) =>
    createReceiptSyncRuleRepository(
      options,
    )) as typeof createReceiptSyncRuleRepository,
  getSql: (() => defaultSql) as () => postgres.Sql | postgres.TransactionSql,
};

interface HookScope {
  pgUserId: string;
  budgetId: string;
}

/** The receipt's merchant rule key, RLS-scoped; null = no access/no merchant. */
async function fetchMerchantKey(
  scope: HookScope,
  receiptId: string,
): Promise<string | null> {
  const [row] = await receiptSyncRuleHookDeps.getSql()<
    Array<{ merchant_normalized: string | null; merchant_raw: string | null }>
  >`
    SELECT r.merchant_normalized, r.merchant_raw
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    WHERE r.id = ${receiptId}::uuid
      AND r.budget_id = ${scope.budgetId}::uuid
      AND ba.shared_with_user_id = ${scope.pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
  `;
  if (!row) return null;
  const key = merchantRuleKey(row.merchant_normalized, row.merchant_raw);
  return key === '' ? null : key;
}

/**
 * Attach hook: record "this merchant routes to the attached schedule's flow".
 * Resolves the schedule's flow within this budget (RLS-scoped); a vanished
 * schedule or an empty merchant is a silent no-op.
 */
export async function recordMerchantRuleFromAttach(
  scope: HookScope,
  receiptId: string,
  scheduleId: string,
  options?: RepositoryOptions,
): Promise<void> {
  try {
    const [key, [scheduleRow]] = await Promise.all([
      fetchMerchantKey(scope, receiptId),
      receiptSyncRuleHookDeps.getSql()<Array<{ flow_id: string }>>`
        SELECT s.flow_id
        FROM schedules s
        INNER JOIN flows f ON f.id = s.flow_id
        INNER JOIN budget_access ba ON ba.budget_id = f.budget_id
        WHERE s.id = ${scheduleId}::uuid
          AND f.budget_id = ${scope.budgetId}::uuid
          AND ba.shared_with_user_id = ${scope.pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
      `,
    ]);
    if (!key || !scheduleRow) return;
    await receiptSyncRuleHookDeps
      .createReceiptSyncRuleRepository(options)
      .upsertUserRule(scope.pgUserId, scope.budgetId, {
        kind: 'M',
        key,
        flowId: scheduleRow.flow_id,
      });
  } catch (error) {
    console.error('[ReceiptSyncRules] attach hook failed (non-fatal):', error);
  }
}

/**
 * Itemize-confirm hook: record "this merchant is routed per product" - a
 * merchant SKIP rule. An empty merchant is a silent no-op.
 */
export async function recordMerchantSkipFromItemize(
  scope: HookScope,
  receiptId: string,
  options?: RepositoryOptions,
): Promise<void> {
  try {
    const key = await fetchMerchantKey(scope, receiptId);
    if (!key) return;
    await receiptSyncRuleHookDeps
      .createReceiptSyncRuleRepository(options)
      .upsertUserRule(scope.pgUserId, scope.budgetId, {
        kind: 'M',
        key,
        flowId: null,
      });
  } catch (error) {
    console.error('[ReceiptSyncRules] itemize hook failed (non-fatal):', error);
  }
}

/**
 * Product-mapping hook: clear kind-'P' skip rules for freshly mapped
 * products, keyed per taxonomy version (mappings default to the current
 * PRODUCT_TAXONOMY_VERSION exactly like the mapping upsert itself).
 */
export async function clearProductSkipsForMappings(
  scope: HookScope,
  mappings: ReadonlyArray<Pick<SetProductMapping, 'prod' | 'taxonomyVer'>>,
  options?: RepositoryOptions,
): Promise<void> {
  if (mappings.length === 0) return;
  try {
    const byVersion = new Map<number, string[]>();
    for (const mapping of mappings) {
      const version = mapping.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
      const list = byVersion.get(version);
      if (list) list.push(mapping.prod);
      else byVersion.set(version, [mapping.prod]);
    }
    const repo =
      receiptSyncRuleHookDeps.createReceiptSyncRuleRepository(options);
    for (const [version, canonicals] of byVersion) {
      await repo.deleteProductSkips(
        scope.pgUserId,
        scope.budgetId,
        canonicals,
        version,
      );
    }
  } catch (error) {
    console.error(
      '[ReceiptSyncRules] mapping skip-clear hook failed (non-fatal):',
      error,
    );
  }
}
