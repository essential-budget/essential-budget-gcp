/**
 * Bill Due Digest Job
 *
 * Hourly cron (POST /cron/bill-due-digests): for every user whose local
 * time matches their delivery hour (default 09:00, from
 * user_settings.timezone + notification_prefs.delivery_hour), compute the
 * expense occurrences due in [today, today + bill_lead_days] across all
 * budgets they can read, and create ONE bill_due_digest notification row
 * (digest, never per-item). Zero bills due means no row: no "all clear"
 * noise.
 *
 * HARD CONSTRAINT (plan 7.2a): occurrence math is the shared
 * ItemEventCalculator, consumed AS-IS. The backend adaptation lives here:
 * the existing repositories already map SQL rows to the calculator's
 * frontend shapes (items with embedded schedules/category/account,
 * frontend-shaped changes), and this job filters the calculator's output.
 * Characterization snapshots in packages/shared pin the calculator's
 * behavior on the frontend test path.
 *
 * Idempotency: one unread digest per user per local day, enforced by the
 * partial unique index (migration 068) + ON CONFLICT DO NOTHING in
 * createBillDueDigestNotification. A pre-check on today's digestDate
 * (read or unread) skips the heavy per-user work on reruns.
 */

import { sql as defaultSql } from '../db/config';
import type { Sql } from 'postgres';
import { calculateItemEvents, resolveChannelPref } from '@my-eb-app/shared';
import type {
  Account,
  Category,
  Item,
  ItemEventChange,
} from '@my-eb-app/shared/types/budget-tracker';
import type {
  BillDueDigestData,
  NotificationPrefs,
} from '@my-eb-app/shared/schemas';
import { createItemRepository } from '../repositories/item.repository';
import { createItemEventChangeRepository } from '../repositories/item-event-change.repository';
import { createAccountRepository } from '../repositories/account.repository';
import { createCategoryRepository } from '../repositories/category.repository';
import { createNotificationRepository } from '../repositories/notification.repository';
import { createUserRepository } from '../repositories/user.repository';

const BATCH_SIZE = 200;
/** Wall-clock budget; the run reports hasMore=true when exceeded. */
const TIME_BUDGET_MS = 60_000;
/** The digest payload caps the per-bill breakdown (schema .max(50)). */
const MAX_BILLS = 50;
/** Covers any local window (max lead 14 days) from the server-now anchor. */
const FORECAST_MONTHS = 2;

export interface BillDueDigestResult {
  processed: number;
  digestsCreated: number;
  skipped: number;
  failed: number;
  hasMore: boolean;
  [key: string]: unknown;
}

interface CandidateRow {
  user_id: string;
  timezone: string;
  bill_lead_days: number;
  delivery_hour: number;
  push_enabled: boolean;
  types: NotificationPrefs['types'];
}

export interface BudgetData {
  items: Item[];
  changes: ItemEventChange[];
  accounts: Account[];
  categories: Category[];
}

export interface BillDueDigestJobDeps {
  sql: Sql;
  loadBudgetData: (pgUserId: string, budgetId: string) => Promise<BudgetData>;
  createDigest: (
    pgUserId: string,
    data: BillDueDigestData,
    firebaseUid?: string,
  ) => Promise<boolean>;
  getFirebaseUid: (pgUserId: string) => Promise<string | null>;
  now: () => Date;
}

function defaultDeps(): BillDueDigestJobDeps {
  return {
    sql: defaultSql,
    loadBudgetData: async (pgUserId, budgetId) => {
      const [items, changes, accounts, categories] = await Promise.all([
        createItemRepository().findByBudgetId(pgUserId, budgetId),
        createItemEventChangeRepository().findByBudgetId(pgUserId, budgetId),
        createAccountRepository().findByBudgetId(pgUserId, budgetId),
        createCategoryRepository().findByBudgetId(pgUserId, budgetId),
      ]);
      return { items, changes, accounts, categories } as BudgetData;
    },
    createDigest: (pgUserId, data, firebaseUid) =>
      createNotificationRepository().createBillDueDigestNotification(
        pgUserId,
        data,
        firebaseUid,
      ),
    getFirebaseUid: (pgUserId) =>
      createUserRepository().getFirebaseUid(pgUserId),
    now: () => new Date(),
  };
}

/**
 * The user's current local hour (0-23) and local date (YYYY-MM-DD) via
 * Intl, so a malformed timezone string degrades to UTC instead of failing
 * the whole run (and instead of a per-row SQL error).
 */
export function getLocalParts(
  now: Date,
  timezone: string,
): { hour: number; date: string } {
  let tz = timezone || 'UTC';
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
  } catch {
    tz = 'UTC';
    parts = new Intl.DateTimeFormat('en-US', {
      timeZone: tz,
      hour: 'numeric',
      hour12: false,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(now);
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  // 'h23' quirk: some ICU versions report hour 24 for midnight.
  const hour = Number(get('hour')) % 24;
  return { hour, date: `${get('year')}-${get('month')}-${get('day')}` };
}

/** YYYY-MM-DD + N days, pure UTC date math (no DST involvement). */
export function addDaysToIsoDate(isoDate: string, days: number): string {
  const base = new Date(`${isoDate}T12:00:00.000Z`);
  base.setUTCDate(base.getUTCDate() + days);
  return base.toISOString().slice(0, 10);
}

/**
 * Filter one budget's calculator output down to digest bills: scheduled
 * (not paid/resolved/deleted) expense occurrences whose due date falls in
 * [digestDate, digestDate + leadDays], user-local date strings.
 */
export function selectDueBills(
  events: ReturnType<typeof calculateItemEvents>,
  budget: { id: string; name: string },
  digestDate: string,
  leadDays: number,
): BillDueDigestData['bills'] {
  const windowEnd = addDaysToIsoDate(digestDate, leadDays);
  const bills: BillDueDigestData['bills'] = [];

  for (const event of events) {
    if (event.sts !== 'S') continue; // exclude paid/resolved (deleted never emitted)
    const item = event.item as Item | undefined;
    if (item?.category?.typ !== 'E') continue; // expenses only
    const dueDate = event.payOn.toISOString().slice(0, 10);
    if (dueDate < digestDate || dueDate > windowEnd) continue;
    bills.push({
      budgetId: budget.id,
      budgetName: budget.name,
      itemId: item.id,
      itemName: event.nm,
      // effAmt, not amt: for tracking items with inserted transactions the
      // budgeted amount understates the bill — effAmt is the same
      // period-aggregation amount the in-app Upcoming Bills surface shows
      // (see ItemEventSchema field contract).
      amount: Math.abs(event.effAmt),
      dueDate,
    });
  }

  return bills;
}

export async function runBillDueDigestJob(
  deps: BillDueDigestJobDeps = defaultDeps(),
): Promise<BillDueDigestResult> {
  const startedAt = Date.now();
  const now = deps.now();
  const result: BillDueDigestResult = {
    processed: 0,
    digestsCreated: 0,
    skipped: 0,
    failed: 0,
    hasMore: false,
  };

  // Keyset pagination over users. Default-ON semantics: a user with no
  // notification_prefs row (or no bill_due_digest key) counts as
  // in-app-enabled; only an explicit opt-out of BOTH channels excludes.
  let cursor = '00000000-0000-0000-0000-000000000000';

  for (;;) {
    if (Date.now() - startedAt > TIME_BUDGET_MS) {
      result.hasMore = true;
      break;
    }

    // row-security-ignore: Cron job - intentional all-users sweep in keyset
    // batches, protected by CRON_AUTH_TOKEN middleware; per-user work below
    // is scoped to each candidate's user_id.
    const candidates = await deps.sql<CandidateRow[]>`
      SELECT
        u.id as user_id,
        COALESCE(us.timezone, 'UTC') as timezone,
        COALESCE(np.bill_lead_days, 3) as bill_lead_days,
        COALESCE(np.delivery_hour, 9) as delivery_hour,
        COALESCE(np.push_enabled, false) as push_enabled,
        COALESCE(np.types, '{}'::jsonb) as types
      FROM users u
      LEFT JOIN user_settings us ON us.user_id = u.id
      LEFT JOIN notification_prefs np ON np.user_id = u.id
      WHERE u.id > ${cursor}::uuid
      ORDER BY u.id
      LIMIT ${BATCH_SIZE}
    `;
    if (candidates.length === 0) break;
    cursor = candidates[candidates.length - 1].user_id;

    for (const candidate of candidates) {
      if (Date.now() - startedAt > TIME_BUDGET_MS) {
        result.hasMore = true;
        break;
      }
      result.processed++;

      try {
        // Digest generation requires at least one alert channel enabled
        // (the one exception to "rows are unconditional": a reminder
        // nobody asked to be alerted about is pure noise).
        const channels = resolveChannelPref('bill_due_digest', candidate.types);
        const pushOn = candidate.push_enabled && channels.push;
        if (!channels.inApp && !pushOn) {
          result.skipped++;
          continue;
        }

        // Deliver at the user's local hour only.
        const local = getLocalParts(now, candidate.timezone);
        if (local.hour !== candidate.delivery_hour) {
          result.skipped++;
          continue;
        }
        const digestDate = local.date;

        // Saves the heavy work on reruns; the unique index is the actual
        // guarantee. Checks read AND unread so an already-read digest is
        // not re-created within the same hour.
        const [existing] = await deps.sql<Array<{ exists: boolean }>>`
          SELECT true as exists FROM notifications
          WHERE user_id = ${candidate.user_id}
            AND type = 'bill_due_digest'
            AND data->>'digestDate' = ${digestDate}
          LIMIT 1
        `;
        if (existing) {
          result.skipped++;
          continue;
        }

        // All budgets the user can read (any accepted budget_access row).
        const budgets = await deps.sql<Array<{ id: string; name: string }>>`
          SELECT b.id, b.name
          FROM budgets b
          INNER JOIN budget_access ba ON b.id = ba.budget_id
          WHERE ba.shared_with_user_id = ${candidate.user_id}
            AND ba.accepted_at IS NOT NULL
        `;

        const bills: BillDueDigestData['bills'] = [];
        for (const budget of budgets) {
          const data = await deps.loadBudgetData(candidate.user_id, budget.id);
          if (data.items.length === 0) continue;
          const events = calculateItemEvents({
            items: data.items,
            changes: data.changes,
            accounts: data.accounts,
            categories: data.categories,
            forecastMonths: FORECAST_MONTHS,
          });
          bills.push(
            ...selectDueBills(
              events,
              budget,
              digestDate,
              candidate.bill_lead_days,
            ),
          );
        }

        if (bills.length === 0) {
          result.skipped++;
          continue;
        }

        bills.sort((a, b) => a.dueDate.localeCompare(b.dueDate));
        const capped = bills.slice(0, MAX_BILLS);
        const digestData: BillDueDigestData = {
          digestDate,
          leadDays: candidate.bill_lead_days,
          totalAmount: bills.reduce((sum, bill) => sum + bill.amount, 0),
          bills: capped,
        };

        const firebaseUid = await deps.getFirebaseUid(candidate.user_id);
        const created = await deps.createDigest(
          candidate.user_id,
          digestData,
          firebaseUid ?? undefined,
        );
        if (created) {
          result.digestsCreated++;
        } else {
          result.skipped++;
        }
      } catch (error) {
        result.failed++;
        console.error('[BillDueDigest] Failed for user:', {
          userId: candidate.user_id,
          error,
        });
      }
    }
  }

  return result;
}
