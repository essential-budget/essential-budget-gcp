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

/**
 * The slice of the receipt repository the reaper uses. Narrow on purpose: a
 * test supplies these two methods rather than a whole repository.
 */
export interface ParseReaperDeps {
  receiptRepository: Pick<
    ReturnType<typeof createReceiptRepository>,
    'failStaleParses' | 'publishSystemReceiptUpdates'
  >;
}

/** Flip aged 'P' rows to 'F' and notify connected clients. */
export async function runReceiptParseReaper(
  deps: ParseReaperDeps = { receiptRepository: createReceiptRepository() },
): Promise<ReceiptReaperResult> {
  const { receiptRepository } = deps;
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
 * One prefix's sweep policy.
 *
 * Every field is REQUIRED and there are no defaults, on purpose. This sweep
 * deletes anything under the prefix it scans that fails `pattern`, so a policy
 * that inherited a prefix or a pattern from somewhere else would delete a
 * different tree's live objects. Adding a prefix means writing all three here.
 */
interface OrphanSweepPolicy {
  /** Storage prefix to list. Never widened, never defaulted. */
  prefix: string;
  /** Must match the canonical path AND capture the owning row id. Anything
   *  under the prefix that fails this is treated as an orphan and deleted. */
  pattern: RegExp;
  /** Which of the captured ids still exist. */
  findExisting: (sql: Sql, ids: string[]) => Promise<Set<string>>;
}

async function sweepPrefix(
  deps: OrphanSweepDeps,
  policy: OrphanSweepPolicy,
): Promise<OrphanSweepResult> {
  const { sql, listObjectPaths, deleteObjects } = deps;
  const objectPaths = await listObjectPaths();
  if (objectPaths.length === 0) {
    return { scannedObjects: 0, orphansDeleted: 0 };
  }

  // Anything non-canonical under the prefix is treated as an orphan. A path
  // from a DIFFERENT prefix cannot match this pattern, so if a listing ever
  // over-reaches, every foreign path would be deleted: that is why the listing
  // and the pattern are declared together and never defaulted.
  const idByPath = new Map<string, string | null>();
  for (const path of objectPaths) {
    const match = path.match(policy.pattern);
    idByPath.set(path, match ? match[1]! : null);
  }

  const ids = [
    ...new Set([...idByPath.values()].filter((id): id is string => !!id)),
  ];
  const existingIds =
    ids.length > 0 ? await policy.findExisting(sql, ids) : new Set<string>();

  const orphans = [...idByPath.entries()]
    .filter(([, id]) => id === null || !existingIds.has(id))
    .map(([path]) => path);

  if (orphans.length > 0) {
    await deleteObjects(orphans);
  }
  return { scannedObjects: objectPaths.length, orphansDeleted: orphans.length };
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
    listObjectPaths: () => listReceiptObjectPaths('receipts/'),
    deleteObjects: (paths) => deleteReceiptImages(paths),
  },
): Promise<OrphanSweepResult> {
  return sweepPrefix(deps, {
    prefix: 'receipts/',
    pattern:
      /^receipts\/[0-9a-f-]{36}\/([0-9a-f-]{36})(?:_thumb|_seg[0-9]+)?\.jpg$/,
    // row-security-ignore: system maintenance; compares ids only
    findExisting: async (sql, ids) =>
      new Set(
        (
          await sql<Array<{ id: string }>>`
            SELECT id FROM receipts WHERE id = ANY(${ids}::uuid[])
          `
        ).map((r) => r.id),
      ),
  });
}

/**
 * The same sweep for recipe photos (recipe photos plan, slice P.6b).
 *
 * SEPARATE PASS, separate prefix, separate pattern, separate table. It is not a
 * widening of the receipt pass: photos live under `recipes/`, and the receipt
 * pattern cannot match a `recipes/` path, so scanning both trees with one
 * policy would delete every object in whichever tree the pattern did not
 * describe.
 *
 * Path format pins ownership:
 * recipes/{budgetId}/{recipeId}/{imageId}.jpg and `_thumb`.
 */
export async function runRecipePhotoOrphanSweep(
  deps: OrphanSweepDeps = {
    sql: defaultSql,
    listObjectPaths: () => listReceiptObjectPaths('recipes/'),
    deleteObjects: (paths) => deleteReceiptImages(paths),
  },
): Promise<OrphanSweepResult> {
  return sweepPrefix(deps, {
    prefix: 'recipes/',
    pattern:
      /^recipes\/[0-9a-f-]{36}\/[0-9a-f-]{36}\/([0-9a-f-]{36})(?:_thumb)?\.jpg$/,
    // row-security-ignore: system maintenance; compares ids only
    findExisting: async (sql, ids) =>
      new Set(
        (
          await sql<Array<{ id: string }>>`
            SELECT id FROM recipe_images WHERE id = ANY(${ids}::uuid[])
          `
        ).map((r) => r.id),
      ),
  });
}

/**
 * The same sweep for PUBLISHED photo copies (recipe photos plan, slice P.9a).
 *
 * A third prefix, a third pattern, a third table, declared together like the
 * other two. `published/` objects outlive the publisher's own gallery on
 * purpose (decision 8: the snapshot is frozen), so they can only be judged
 * against `published_item_sets`, never against `recipe_images` - joining them to
 * the recipe table would delete the published copy the moment the publisher
 * deleted their original, which is exactly the behaviour copying exists to
 * prevent.
 *
 * The id captured is the PUBLISHED ROW's, not the image's. A photo dropped by a
 * re-publish still sits under a live row, so this pass would never collect it;
 * that is why the repository enqueues those copies explicitly when it overwrites
 * a snapshot, and this pass is only the backstop for a whole publish that went
 * away without its objects.
 *
 * Path format pins ownership: published/{publishedId}/{imageId}.jpg and `_thumb`.
 */
export async function runPublishedPhotoOrphanSweep(
  deps: OrphanSweepDeps = {
    sql: defaultSql,
    listObjectPaths: () => listReceiptObjectPaths('published/'),
    deleteObjects: (paths) => deleteReceiptImages(paths),
  },
): Promise<OrphanSweepResult> {
  return sweepPrefix(deps, {
    prefix: 'published/',
    pattern: /^published\/([0-9a-f-]{36})\/[0-9a-f-]{36}(?:_thumb)?\.jpg$/,
    // row-security-ignore: system maintenance; compares ids only
    findExisting: async (sql, ids) =>
      new Set(
        (
          await sql<Array<{ id: string }>>`
            SELECT id FROM published_item_sets WHERE id = ANY(${ids}::uuid[])
          `
        ).map((r) => r.id),
      ),
  });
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
