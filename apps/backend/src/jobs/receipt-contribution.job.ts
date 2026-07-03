/**
 * Community price contribution job (receipt Plan 2, phase 2.5; incremental
 * model, migration 086).
 *
 * Drains the `shared_price_contribution_queue` outbox instead of rebuilding the
 * whole pool every run, so its work scales with CHANGED receipts. Triggers on
 * `receipts` enqueue a receipt_id when its contribution eligibility could have
 * changed (gated on the scanner currently sharing) or when it is deleted.
 *
 * Per queued receipt:
 *   - op 'D': delete that receipt's facts by `receipt_key` (HMAC of the receipt
 *     id). A no-op when no facts exist (e.g. a non-sharer's deleted receipt).
 *   - op 'U': delete-by-receipt-key, then re-insert the receipt's currently
 *     eligible line-item facts. If the receipt is no longer eligible or the
 *     scanner stopped sharing, the insert selects zero rows, so the net effect
 *     is a delete. This keeps the original idempotent delete-then-reinsert, but
 *     scoped to one receipt rather than the entire pool.
 *
 * Privacy + integrity rules (unchanged from the original design):
 *   - NO user FK is written. A fact carries only the one-way salted
 *     `contributor_key` (for k-anonymity counting + per-user bulk purge) and the
 *     one-way `receipt_key` (for per-receipt upsert/delete). Both are internal:
 *     the facts table is read solely by the rollup job.
 *   - EXCLUDED entirely: user-corrected / user-entered receipts (one predicate,
 *     `r.user_corrected = false`, covers both edit paths), duplicates,
 *     restored/imported receipts (`r.contribution_exempt = false`, Fix C - a
 *     recovered RECORD is not an original capture), and anything not completed,
 *     reviewed, dated, geo-placeable, canonical, or priced. Attribution is the
 *     SCANNER (`receipts.created_by_user_id`).
 *
 * Opt-out does NOT delete a user's facts (they freeze): the capture trigger is
 * gated on sharing, so a non-sharer's receipts never enqueue, and an enqueued
 * receipt whose scanner has since stopped sharing nets to a delete on its next
 * change only. Erasure of a user's facts happens at account deletion (purged by
 * contributor_key in the deletion path) and via the weekly backstop sweep.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import {
  contributorKey,
  receiptKey,
  resolveContributorSecret,
} from '../services/community-contributor-key';

const BATCH_SIZE = 200;
/** Wall-clock budget; the run reports hasMore=true when exceeded. */
const TIME_BUDGET_MS = 120_000;

export interface ContributionResult {
  processed: number;
  factsInserted: number;
  factsDeleted: number;
  failed: number;
  hasMore: boolean;
  [key: string]: unknown;
}

export interface ContributionJobDeps {
  sql: Sql;
  /** HMAC secret resolver (injectable for deterministic tests). */
  secret: string;
  now: () => Date;
}

function defaultDeps(): ContributionJobDeps {
  return {
    sql: defaultSql,
    secret: resolveContributorSecret(),
    now: () => new Date(),
  };
}

/**
 * Apply an 'U' (upsert/re-evaluate) for one receipt: delete its facts by
 * receipt_key, then re-insert its currently eligible lines. The delete + insert
 * + queue-row delete all commit together, or none do. Returns rows changed.
 */
async function processUpsert(
  sql: Sql,
  receiptId: string,
  secret: string,
): Promise<{ inserted: number; deleted: number }> {
  const rk = receiptKey(receiptId, secret);
  return sql.begin(async (tx) => {
    const [r] = await tx<[{ created_by_user_id: string | null } | undefined]>`
      SELECT created_by_user_id FROM receipts WHERE id = ${receiptId}::uuid
    `;
    // row-security-ignore: Cron job - facts carry no user FK; scoped to the
    // single receipt via the one-way receipt_key.
    const deleted = await tx`
      DELETE FROM shared_price_facts WHERE receipt_key = ${rk} RETURNING id
    `;
    let inserted = 0;
    if (r?.created_by_user_id) {
      const ck = contributorKey(r.created_by_user_id, secret);
      // row-security-ignore: Cron job - copies only this scanner's eligible,
      // non-corrected, parser-extracted lines, and only while they are sharing.
      const ins = await tx`
        INSERT INTO shared_price_facts
          (contributor_key, receipt_key, product_canonical, taxonomy_version,
           unit, unit_price, currency, week, country, state, city, postal)
        SELECT
          ${ck},
          ${rk},
          rli.product_canonical,
          rli.taxonomy_version,
          rli.unit,
          CASE
            WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0
              THEN rli.unit_price
            WHEN rli.quantity IS NOT NULL AND rli.quantity > 0
              THEN round(rli.total_price::numeric / rli.quantity)::int
            ELSE rli.total_price
          END AS unit_price,
          r.currency,
          date_trunc('week', r.receipt_date)::date AS week,
          r.store_country,
          fn_normalize_us_state(r.store_state) AS state,
          r.store_city,
          r.store_postal
        FROM receipt_line_items rli
        INNER JOIN receipts r ON r.id = rli.receipt_id
        WHERE r.id = ${receiptId}::uuid
          AND r.parse_status = 'C'
          AND r.needs_review = false
          AND r.user_corrected = false        -- excludes corrected + user-entered
          AND r.duplicate_of_receipt_id IS NULL -- dups never feed the pool
          AND r.contribution_exempt = false   -- restored/imported receipts (Fix C)
          AND r.receipt_date IS NOT NULL
          AND r.store_country IS NOT NULL      -- must be placeable at >= national
          AND rli.product_canonical IS NOT NULL
          AND rli.product_canonical <> 'other' -- catch-all never feeds pricing (103)
          AND rli.is_discount = false
          AND CASE
                WHEN rli.unit_price IS NOT NULL AND rli.unit_price > 0
                  THEN rli.unit_price
                WHEN rli.quantity IS NOT NULL AND rli.quantity > 0
                  THEN round(rli.total_price::numeric / rli.quantity)::int
                ELSE rli.total_price
              END > 0
          AND EXISTS (
            SELECT 1 FROM receipt_share_settings s
            WHERE s.user_id = r.created_by_user_id AND s.enabled
          )
        RETURNING id
      `;
      inserted = ins.length;
    }
    await tx`
      DELETE FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
    `;
    return { inserted, deleted: deleted.length };
  });
}

/** Apply a 'D' (delete) for one receipt: drop its facts by receipt_key. */
async function processDelete(
  sql: Sql,
  receiptId: string,
  secret: string,
): Promise<number> {
  const rk = receiptKey(receiptId, secret);
  return sql.begin(async (tx) => {
    // row-security-ignore: Cron job - keyed only by the one-way receipt_key.
    const deleted = await tx`
      DELETE FROM shared_price_facts WHERE receipt_key = ${rk} RETURNING id
    `;
    await tx`
      DELETE FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
    `;
    return deleted.length;
  });
}

export async function runReceiptContributionJob(
  deps: ContributionJobDeps = defaultDeps(),
): Promise<ContributionResult> {
  const startedAt = deps.now().getTime();
  const result: ContributionResult = {
    processed: 0,
    factsInserted: 0,
    factsDeleted: 0,
    failed: 0,
    hasMore: false,
  };

  // Per-run skip set: a receipt that errors stays in the queue (retried next
  // run) but is excluded from re-selection this run, so a single poison row
  // cannot stall the FIFO head within a run.
  const failed: string[] = [];

  for (;;) {
    if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
      result.hasMore = true;
      break;
    }

    // row-security-ignore: Cron job - drains the outbox in FIFO batches,
    // protected by CRON_AUTH_TOKEN middleware.
    const batch = await deps.sql<{ receipt_id: string; op: string }[]>`
      SELECT receipt_id, op
      FROM shared_price_contribution_queue
      WHERE receipt_id <> ALL(${failed}::uuid[])
      ORDER BY enqueued_at
      LIMIT ${BATCH_SIZE}
    `;
    if (batch.length === 0) break;

    for (const row of batch) {
      if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
        result.hasMore = true;
        break;
      }
      try {
        if (row.op === 'D') {
          result.factsDeleted += await processDelete(
            deps.sql,
            row.receipt_id,
            deps.secret,
          );
        } else {
          const { inserted, deleted } = await processUpsert(
            deps.sql,
            row.receipt_id,
            deps.secret,
          );
          result.factsInserted += inserted;
          result.factsDeleted += deleted;
        }
        result.processed++;
      } catch (error) {
        result.failed++;
        failed.push(row.receipt_id);
        console.error('[ReceiptContribution] Failed for receipt:', {
          receiptId: row.receipt_id,
          op: row.op,
          error,
        });
      }
    }
    if (result.hasMore) break;
  }

  return result;
}
