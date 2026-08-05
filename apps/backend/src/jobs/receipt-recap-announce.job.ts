/**
 * Year in Receipts announcement job (receipt Plan 2, 2.0c, decision 5).
 *
 * The ONLY scheduled piece of the recaps feature: a January cron
 * (POST /cron/receipt-recap-announce) that enqueues one opt-in
 * `receipt_recap_annual` notification per user who has eligible receipts in the
 * year that just ended. Recaps themselves are generated ON DEMAND when opened
 * (no per-user batch generation, no cache table); this job only nudges users to
 * go look. The notification deep-links to the budget with the most receipts that
 * year, where the Year in Receipts deck lives.
 *
 * Mirrors the bill-due-digest job: keyset pagination over users, opt-in via the
 * shared channel matrix (`receipt_recap_annual` push/in-app prefs), a wall-clock
 * budget with `hasMore`, and an idempotent creator (one announcement per user
 * per year, pre-checked on data->>'year'). Year = the just-completed year
 * (current UTC year - 1), since the job runs in January.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import { resolveChannelPref } from '@my-eb-app/shared';
import type { NotificationPrefs } from '@my-eb-app/shared/schemas';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createUserRepository } from '../repositories/user.repository';

const BATCH_SIZE = 200;
/** Wall-clock budget; the run reports hasMore=true when exceeded. */
const TIME_BUDGET_MS = 60_000;

export interface RecapAnnounceResult {
  processed: number;
  announced: number;
  skipped: number;
  failed: number;
  hasMore: boolean;
  year: string;
  [key: string]: unknown;
}

interface CandidateRow {
  user_id: string;
  push_enabled: boolean;
  types: NotificationPrefs['types'];
}

interface BestBudgetRow {
  budget_id: string;
  budget_name: string;
  n: number;
}

export interface RecapAnnounceJobDeps {
  sql: Sql;
  createAnnouncement: (
    pgUserId: string,
    data: { budgetId: string; year: string } & Record<string, unknown>,
    firebaseUid?: string,
  ) => Promise<boolean>;
  getFirebaseUid: (pgUserId: string) => Promise<string | null>;
  now: () => Date;
}

function defaultDeps(): RecapAnnounceJobDeps {
  return {
    sql: defaultSql,
    createAnnouncement: (pgUserId, data, firebaseUid) =>
      createNotificationRepository().createReceiptRecapAnnualNotification(
        pgUserId,
        data,
        firebaseUid,
      ),
    getFirebaseUid: (pgUserId) =>
      createUserRepository().getFirebaseUid(pgUserId),
    now: () => new Date(),
  };
}

/** The user's readable budget with the most eligible receipts in `year`. */
async function bestBudgetForYear(
  sql: Sql,
  pgUserId: string,
  year: string,
): Promise<BestBudgetRow | undefined> {
  const start = `${year}-01-01`;
  const end = `${Number(year) + 1}-01-01`;
  // row-security-ignore: scoped to this user's accepted budget_access rows.
  const [row] = await sql<BestBudgetRow[]>`
    SELECT r.budget_id, b.name AS budget_name, COUNT(*)::int AS n
    FROM receipts r
    INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
    INNER JOIN budgets b ON b.id = r.budget_id
    WHERE ba.shared_with_user_id = ${pgUserId}
      AND ba.accepted_at IS NOT NULL
      AND r.parse_status = 'C'
      AND r.needs_review = false
      AND r.receipt_date >= ${start}::date
      AND r.receipt_date < ${end}::date
    GROUP BY r.budget_id, b.name
    ORDER BY n DESC, r.budget_id
    LIMIT 1
  `;
  return row;
}

export async function runReceiptRecapAnnounceJob(
  deps: RecapAnnounceJobDeps = defaultDeps(),
): Promise<RecapAnnounceResult> {
  // Read through the injected clock, like storage-deletion.job.ts, so the
  // budget cutoff is testable rather than wall-clock only.
  const startedAt = deps.now().getTime();
  const year = String(deps.now().getUTCFullYear() - 1);
  const result: RecapAnnounceResult = {
    processed: 0,
    announced: 0,
    skipped: 0,
    failed: 0,
    hasMore: false,
    year,
  };

  let cursor = '00000000-0000-0000-0000-000000000000';

  for (;;) {
    if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
      result.hasMore = true;
      break;
    }

    // row-security-ignore: Cron job - intentional all-users sweep in keyset
    // batches, protected by CRON_AUTH_TOKEN middleware; per-user work below is
    // scoped to each candidate's user_id.
    const candidates = await deps.sql<CandidateRow[]>`
      SELECT
        u.id as user_id,
        COALESCE(np.push_enabled, false) as push_enabled,
        COALESCE(np.types, '{}'::jsonb) as types
      FROM users u
      LEFT JOIN notification_prefs np ON np.user_id = u.id
      WHERE u.id > ${cursor}::uuid
      ORDER BY u.id
      LIMIT ${BATCH_SIZE}
    `;
    if (candidates.length === 0) break;
    cursor = candidates[candidates.length - 1].user_id;

    for (const candidate of candidates) {
      if (deps.now().getTime() - startedAt > TIME_BUDGET_MS) {
        result.hasMore = true;
        break;
      }
      result.processed++;

      try {
        // Opt-in: at least one alert channel enabled for the announcement.
        const channels = resolveChannelPref(
          'receipt_recap_annual',
          candidate.types,
        );
        const pushOn = candidate.push_enabled && channels.push;
        if (!channels.inApp && !pushOn) {
          result.skipped++;
          continue;
        }

        const best = await bestBudgetForYear(deps.sql, candidate.user_id, year);
        if (!best) {
          // No eligible receipts that year: nothing to recap.
          result.skipped++;
          continue;
        }

        const firebaseUid = await deps.getFirebaseUid(candidate.user_id);
        const created = await deps.createAnnouncement(
          candidate.user_id,
          {
            budgetId: best.budget_id,
            budgetName: best.budget_name,
            year,
            receiptsScanned: best.n,
          },
          firebaseUid ?? undefined,
        );
        if (created) {
          result.announced++;
        } else {
          result.skipped++;
        }
      } catch (error) {
        result.failed++;
        console.error('[ReceiptRecapAnnounce] Failed for user:', {
          userId: candidate.user_id,
          error,
        });
      }
    }
  }

  return result;
}
