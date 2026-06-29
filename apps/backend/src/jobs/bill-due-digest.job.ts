/**
 * Bill Due Digest Job
 *
 * Hourly cron (POST /cron/bill-due-digests): for every user whose local
 * time matches their delivery hour (default 09:00, from
 * user_settings.timezone + notification_prefs.delivery_hour), compute the
 * expense occurrences due in the user's digest window (a frequency-based
 * upcoming window plus an optional past-due lookback) across all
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
/**
 * Forecast horizon (FUTURE tail). The digest's upcoming window is at most 7
 * days (weekly). Anchored on server-now, the user's local window ends at most
 * ~8 days out (7 + ~1 day of timezone skew); one month is always >= 28 days,
 * so a 1-month horizon covers it with margin.
 */
const FORECAST_MONTHS = 1;

/** Upcoming window for a daily digest: today + tomorrow. */
const DAILY_UPCOMING_DAYS = 1;
/** Upcoming window for a weekly digest: the next 7 days. */
const WEEKLY_UPCOMING_DAYS = 7;

/**
 * Past-due lookback: when a user opts in, the digest includes unpaid
 * (scheduled, unresolved) expense occurrences up to this many days overdue,
 * matching the in-app Upcoming Bills surface.
 */
const PAST_DUE_DAYS = 30;

/**
 * Lower bound passed to the calculator as startDate: the past-due lookback
 * plus a small timezone-skew buffer. It is ALWAYS the widest possible window
 * (independent of each user's frequency or past-due toggle) so the per-budget
 * cache stays valid for every user in the run; the per-user date filter in
 * selectDueBills then narrows to that user's actual window. Without it the
 * calculator walks each schedule from its original start date (potentially
 * years of history); with it those older occurrences are skipped while every
 * in-window occurrence is still emitted with correct positions.
 */
const WINDOW_FLOOR_DAYS = PAST_DUE_DAYS + 2;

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
  digest_frequency: NotificationPrefs['digestFrequency'];
  digest_weekday: number;
  include_past_due: boolean;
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
): { hour: number; date: string; weekday: number } {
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
  const date = `${get('year')}-${get('month')}-${get('day')}`;
  // Weekday (0=Sun..6=Sat) of the user's LOCAL date.
  const weekday = new Date(`${date}T12:00:00.000Z`).getUTCDay();
  return { hour, date, weekday };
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
 * [digestDate - pastDueDays, digestDate + upcomingDays], user-local date
 * strings. The past tail (0 unless the user opted in) surfaces unpaid overdue
 * bills; the future tail is the frequency's upcoming window.
 */
export function selectDueBills(
  events: ReturnType<typeof calculateItemEvents>,
  budget: { id: string; name: string },
  digestDate: string,
  window: { upcomingDays: number; pastDueDays: number },
): BillDueDigestData['bills'] {
  const windowStart = addDaysToIsoDate(digestDate, -window.pastDueDays);
  const windowEnd = addDaysToIsoDate(digestDate, window.upcomingDays);
  const bills: BillDueDigestData['bills'] = [];

  for (const event of events) {
    if (event.sts !== 'S') continue; // exclude paid/resolved (deleted never emitted)
    const item = event.item as Item | undefined;
    if (item?.category?.typ !== 'E') continue; // expenses only
    const dueDate = event.payOn.toISOString().slice(0, 10);
    if (dueDate < windowStart || dueDate > windowEnd) continue;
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
  // Calculator lower bound: noon UTC, WINDOW_FLOOR_DAYS before server-now.
  // Date.UTC handles month/year rollover when subtracting days.
  const calcStartDate = new Date(
    Date.UTC(
      now.getUTCFullYear(),
      now.getUTCMonth(),
      now.getUTCDate() - WINDOW_FLOOR_DAYS,
      12,
    ),
  );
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

  // Per-run cache of calculator output keyed by budget id. A budget shared by
  // several users (e.g. a household) is loaded and computed ONCE per run; each
  // user then windows the same events with their own digestDate/lead_days.
  // Reuse is safe: budget data is identical for every authorized reader, and a
  // user only ever reaches a budget id that came from their own budget_access
  // query below, so this never widens access. Bounded by the run's wall-clock
  // budget (TIME_BUDGET_MS), which caps how many distinct budgets a run touches.
  const budgetEventsCache = new Map<
    string,
    ReturnType<typeof calculateItemEvents>
  >();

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
        COALESCE(np.digest_frequency, 'daily') as digest_frequency,
        COALESCE(np.digest_weekday, 1) as digest_weekday,
        COALESCE(np.include_past_due, false) as include_past_due,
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
        // Weekly digests fire only on the user's chosen weekday.
        if (
          candidate.digest_frequency === 'weekly' &&
          local.weekday !== candidate.digest_weekday
        ) {
          result.skipped++;
          continue;
        }
        const digestDate = local.date;
        const upcomingDays =
          candidate.digest_frequency === 'weekly'
            ? WEEKLY_UPCOMING_DAYS
            : DAILY_UPCOMING_DAYS;
        const pastDueDays = candidate.include_past_due ? PAST_DUE_DAYS : 0;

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
          // Compute (or reuse) this budget's events once per run. The cache is
          // keyed by budget id, so a budget shared across users is calculated a
          // single time; an item-less budget caches an empty array so it is
          // never reloaded either.
          let events = budgetEventsCache.get(budget.id);
          if (events === undefined) {
            const data = await deps.loadBudgetData(
              candidate.user_id,
              budget.id,
            );
            events =
              data.items.length === 0
                ? []
                : calculateItemEvents({
                    items: data.items,
                    changes: data.changes,
                    accounts: data.accounts,
                    categories: data.categories,
                    forecastMonths: FORECAST_MONTHS,
                    startDate: calcStartDate,
                  });
            budgetEventsCache.set(budget.id, events);
          }
          if (events.length === 0) continue;
          bills.push(
            ...selectDueBills(events, budget, digestDate, {
              upcomingDays,
              pastDueDays,
            }),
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
          leadDays: upcomingDays,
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
