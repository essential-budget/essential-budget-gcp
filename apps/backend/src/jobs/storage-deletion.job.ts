/**
 * Durable storage-deletion drain (Fix A,
 * 2026-06-21-receipt-storage-and-contribution-integrity.md).
 *
 * Drains the `pending_storage_deletions` outbox: deletes each queued object from
 * Storage and removes the queue row ONLY once Storage confirms (a missing object
 * counts as confirmed - that is the desired end state and absorbs the immediate
 * best-effort attempt having already removed it). A failed delete bumps
 * `attempts` + records `last_error` and stays queued (retried next run; backoff
 * via the growing attempts count). A row that reaches the poison-pill cap is
 * left in place and surfaced (logged + counted) rather than retried forever, so
 * a permanently-bad path is visible instead of silently looping.
 *
 * Mirrors the contribution job's structure (FIFO batches, per-run skip set, time
 * budget). The post-commit `scheduleReceiptImageCleanup` is only a best-effort
 * first attempt; THIS drain is the "no permanent orphans" guarantee for budget /
 * receipt / account deletes. The weekly orphan sweep stays as defense in depth
 * for any path that never reached the outbox.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import {
  deleteStorageObjectsReporting,
  type StorageDeleteOutcome,
} from '../services/receipt-image.service';

const BATCH_SIZE = 200;
/**
 * Wall-clock budget; the run reports hasMore=true when exceeded.
 *
 * Sized for a NIGHTLY cadence. It was 120s when this ran every 5 minutes,
 * where the budget's job was to stop one run overlapping the next. Nightly
 * there is nothing to overlap, and a capped run is actively harmful: a backlog
 * larger than one budget would then take one night per budget to clear. The
 * 2026-08-05 outage produced exactly that backlog, and the first run after the
 * fix took 1m48s against the 120s cap, i.e. it stopped with work still queued.
 *
 * The ceiling is the runner's own deadline (`DEFAULT_JOB_DEADLINE_MS`, 840s),
 * not Cloud Run's 900s task timeout: overrunning that deadline means the job is
 * abandoned without reporting `hasMore`, so the budget must leave the run time
 * to finish its bookkeeping and return. `storage-deletion.job.test.ts` pins
 * that relationship, because the two constants live in different modules and
 * nothing else would notice them drifting together.
 */
export const TIME_BUDGET_MS = 600_000;
/**
 * After this many failed attempts a row is poisoned: left queued + surfaced for
 * investigation, but no longer retried, so one permanently-bad path is visible
 * rather than looping forever.
 */
export const STORAGE_DELETION_POISON_ATTEMPTS = 5;

export interface StorageDeletionDrainResult {
  /** Rows attempted this run. */
  processed: number;
  /** Rows confirmed deleted from Storage and removed from the queue. */
  deleted: number;
  /** Rows that failed this run (left queued, attempts incremented). */
  failed: number;
  /** Standing backlog of poison-capped rows (left queued, not retried). */
  poisoned: number;
  hasMore: boolean;
  [key: string]: unknown;
}

export interface StorageDeletionDrainDeps {
  sql: Sql;
  deleteObjects: (paths: string[]) => Promise<StorageDeleteOutcome[]>;
  now: () => Date;
}

function defaultDeps(): StorageDeletionDrainDeps {
  return {
    sql: defaultSql,
    deleteObjects: (paths) => deleteStorageObjectsReporting(paths),
    now: () => new Date(),
  };
}

export async function runStorageDeletionDrain(
  deps: StorageDeletionDrainDeps = defaultDeps(),
): Promise<StorageDeletionDrainResult> {
  const startedAt = deps.now().getTime();
  const result: StorageDeletionDrainResult = {
    processed: 0,
    deleted: 0,
    failed: 0,
    poisoned: 0,
    hasMore: false,
  };

  // Per-run skip set: a path that fails this run is excluded from re-selection
  // within the run (it stays queued for the next run), so one bad path cannot
  // stall the FIFO head in a tight loop inside a single run.
  const skip: string[] = [];

  for (;;) {
    if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
      result.hasMore = true;
      break;
    }

    // row-security-ignore: Cron job - drains the outbox in FIFO batches under
    // the poison cap, protected by CRON_AUTH_TOKEN middleware.
    const batch = await deps.sql<{ object_path: string }[]>`
      SELECT object_path
      FROM pending_storage_deletions
      WHERE attempts < ${STORAGE_DELETION_POISON_ATTEMPTS}
        AND object_path <> ALL(${skip}::text[])
      ORDER BY enqueued_at
      LIMIT ${BATCH_SIZE}
    `;
    if (batch.length === 0) break;

    const outcomes = await deps.deleteObjects(batch.map((r) => r.object_path));
    const okPaths = outcomes.filter((o) => o.ok).map((o) => o.path);
    const failures = outcomes.filter((o) => !o.ok);

    if (okPaths.length > 0) {
      // row-security-ignore: Cron job - removes only the confirmed-deleted rows.
      const removed = await deps.sql`
        DELETE FROM pending_storage_deletions
        WHERE object_path = ANY(${okPaths}::text[])
        RETURNING id
      `;
      result.deleted += removed.length;
    }

    for (const f of failures) {
      // row-security-ignore: Cron job - backoff bookkeeping on a still-queued row.
      await deps.sql`
        UPDATE pending_storage_deletions
        SET attempts = attempts + 1,
            last_attempt_at = now(),
            last_error = ${f.error ?? 'unknown error'}
        WHERE object_path = ${f.path}
      `;
      result.failed++;
      skip.push(f.path);
    }

    result.processed += outcomes.length;
    if (result.hasMore) break;
  }

  // Surface the standing poison backlog (rows at/over the cap, this run or a
  // prior one): left queued, not retried, so a permanently-bad path is visible
  // in the job log + result rather than silently dropped.
  // row-security-ignore: Cron job - counts poisoned rows for alerting.
  const [poison] = await deps.sql<{ count: string }[]>`
    SELECT count(*)::text AS count
    FROM pending_storage_deletions
    WHERE attempts >= ${STORAGE_DELETION_POISON_ATTEMPTS}
  `;
  result.poisoned = Number(poison?.count ?? 0);
  if (result.poisoned > 0) {
    console.error(
      `[StorageDeletionDrain] ${result.poisoned} object path(s) exceeded ${STORAGE_DELETION_POISON_ATTEMPTS} delete attempts and are no longer retried; investigate pending_storage_deletions.last_error`,
    );
  }

  return result;
}
