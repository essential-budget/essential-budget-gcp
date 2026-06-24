/**
 * Receipt maintenance jobs (receipt plan 1, section 7.11).
 *
 * 1. Stuck-parse reaper (scheduled sweep; the lazy on-read check in the
 *    list route is the fast path): rows in 'P' older than the timeout flip
 *    to 'F' with a retry affordance; quota is untouched (a 'F' row releases
 *    its reservation by definition).
 *
 * 2. Orphaned-object sweep (weekly backstop): Storage objects under
 *    receipts/ whose receipt row no longer exists are deleted. Orphans are
 *    produced only by crashed compensations (upload handler) or failed
 *    post-delete cleanups, both already best-effort - this is the floor.
 *
 * Job execution logging is handled by the runJob wrapper in cron-jobs.ts.
 * Dependencies are injectable for tests.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import { createReceiptRepository } from '../repositories/receipt.repository';
import {
  listReceiptObjectPaths,
  deleteReceiptImages,
} from '../services/receipt-image.service';
import {
  contributorKey,
  resolveContributorSecret,
} from '../services/community-contributor-key';

export const STUCK_PARSE_TIMEOUT_MINUTES = 10;

export interface ReceiptReaperResult {
  reapedCount: number;
  budgetsAffected: number;
}

/** Flip aged 'P' rows to 'F' and notify connected clients. */
export async function runReceiptParseReaper(): Promise<ReceiptReaperResult> {
  const receiptRepository = createReceiptRepository();
  const byBudget = await receiptRepository.failStaleParses(
    STUCK_PARSE_TIMEOUT_MINUTES,
  );
  let reapedCount = 0;
  for (const [budgetId, rows] of byBudget) {
    reapedCount += rows.length;
    await receiptRepository.publishSystemReceiptUpdates(budgetId, rows);
  }
  return { reapedCount, budgetsAffected: byBudget.size };
}

export interface OrphanSweepResult {
  scannedObjects: number;
  orphansDeleted: number;
}

export interface OrphanSweepDeps {
  sql: Sql;
  listObjectPaths: () => Promise<string[]>;
  deleteObjects: (paths: string[]) => Promise<void>;
}

/**
 * Delete Storage objects whose receipt row is gone. Objects younger than
 * the reaper window could belong to an in-flight upload (row insert comes
 * after... no - row comes FIRST per D8; but the row may commit milliseconds
 * before the object write). Path format pins ownership:
 * receipts/{budgetId}/{receiptId}.jpg / _thumb.jpg.
 */
export async function runReceiptOrphanSweep(
  deps: OrphanSweepDeps = {
    sql: defaultSql,
    listObjectPaths: () => listReceiptObjectPaths(),
    deleteObjects: (paths) => deleteReceiptImages(paths),
  },
): Promise<OrphanSweepResult> {
  const { sql, listObjectPaths, deleteObjects } = deps;
  const objectPaths = await listObjectPaths();
  if (objectPaths.length === 0) {
    return { scannedObjects: 0, orphansDeleted: 0 };
  }

  // Extract receipt ids from canonical paths; anything non-canonical under
  // the prefix is treated as an orphan.
  const idByPath = new Map<string, string | null>();
  for (const path of objectPaths) {
    const match = path.match(
      /^receipts\/[0-9a-f-]{36}\/([0-9a-f-]{36})(?:_thumb|_seg[0-9]+)?\.jpg$/,
    );
    idByPath.set(path, match ? match[1] : null);
  }

  const ids = [
    ...new Set([...idByPath.values()].filter((id): id is string => !!id)),
  ];
  // row-security-ignore: system maintenance; compares ids only
  const existing =
    ids.length > 0
      ? await sql<Array<{ id: string }>>`
          SELECT id FROM receipts WHERE id = ANY(${ids}::uuid[])
        `
      : [];
  const existingIds = new Set(existing.map((r) => r.id));

  const orphans = [...idByPath.entries()]
    .filter(([, id]) => id === null || !existingIds.has(id))
    .map(([path]) => path);

  if (orphans.length > 0) {
    await deleteObjects(orphans);
  }
  return { scannedObjects: objectPaths.length, orphansDeleted: orphans.length };
}

export interface ContributionBackstopResult {
  usersScanned: number;
  factsSwept: number;
}

export interface ContributionBackstopDeps {
  sql: Sql;
  secret: string;
}

/**
 * Weekly safety net for the community-price pool (receipt Plan 2.5, incremental
 * model). Account deletion purges a user's facts synchronously by
 * contributor_key, and receipt deletion enqueues a per-receipt delete the
 * contribution job retries until it succeeds, so this only catches the rare
 * miss: facts whose contributor_key belongs to no existing user (a deleted
 * account whose synchronous purge failed).
 *
 * Keyed on user EXISTENCE, not sharing state: a user who opted out but still
 * has an account keeps their frozen facts (opt-out is not erasure). The HMAC is
 * app-layer, so the existing-key set is rebuilt in code rather than via a SQL
 * anti-join. Fine at the current scale and weekly cadence; revisit if the user
 * base grows by orders of magnitude.
 */
export async function runReceiptContributionBackstop(
  deps: ContributionBackstopDeps = {
    sql: defaultSql,
    secret: resolveContributorSecret(),
  },
): Promise<ContributionBackstopResult> {
  const { sql, secret } = deps;
  const keys: string[] = [];
  let cursor = '00000000-0000-0000-0000-000000000000';
  let usersScanned = 0;
  for (;;) {
    // row-security-ignore: system backstop; reads user ids only to rebuild the
    // existing-contributor key set, protected by CRON_AUTH_TOKEN middleware.
    const users = await sql<{ id: string }[]>`
      SELECT id FROM users WHERE id > ${cursor}::uuid ORDER BY id LIMIT 1000
    `;
    if (users.length === 0) break;
    cursor = users[users.length - 1].id;
    for (const u of users) {
      keys.push(contributorKey(u.id, secret));
      usersScanned++;
    }
  }

  // Guard against mass deletion on an empty user set (only a brand-new or empty
  // database, where there are no facts to sweep anyway).
  if (keys.length === 0) {
    return { usersScanned, factsSwept: 0 };
  }

  // row-security-ignore: system backstop; facts carry no user FK and are keyed
  // only by the one-way contributor_key.
  const swept = await sql`
    DELETE FROM shared_price_facts
    WHERE contributor_key <> ALL(${keys}::text[])
    RETURNING id
  `;
  return { usersScanned, factsSwept: swept.length };
}
