import { sql } from '../db/config';
import { createNotificationRepository } from '../repositories/notification.repository';
import { removePlaidConnectionsForUser } from '../services/plaid-teardown.service';
import { sendEmail, brandedEmailHtml } from '../services/email.service';

/**
 * Nightly reaper for bank connections belonging to users who are no longer
 * paying.
 *
 * Why it exists: Plaid charges a monthly subscription per connected Item and
 * keeps charging "even if no API calls are made for the Item or API calls
 * cannot be successfully made for the Item (e.g. because the Item is in an
 * error state)" (plaid.com/docs/account/billing). A lapsed subscriber's
 * connections are switched off the instant their payment fails, because every
 * pull endpoint is premium-gated, but switching them off does not stop the
 * bill. Only /item/remove does.
 *
 * Why the grace period is long: Paddle retries a failed payment up to seven
 * times across a 30-day dunning window, and only cancels the subscription if
 * it never recovers. Reaping earlier than Paddle's window would destroy the
 * bank connections of customers Paddle then successfully recovers, which is
 * precisely who dunning exists to serve.
 *
 * The grace therefore applies only to subscriptions that might still come
 * back (past_due and the like). A CANCELED subscription is final: its
 * cancellation webhook already tore the connections down, and any row still
 * present is one Plaid did not confirm removing then (the teardown keeps
 * those rather than strand a billable Item, D-013). This job retries such
 * rows immediately, with no grace and no warning.
 *
 * So this job is a safety net, not a second deletion policy. It finishes the
 * cancellations a Plaid outage interrupted.
 *
 * It does NOT catch a `subscription.canceled` that never arrived, and never
 * could: its selection is `COALESCE(s.status,'free') <> 'active'`, and a lost
 * cancellation leaves the row `active`. That gap is D-059, and it is closed
 * elsewhere - the hourly `paddle-reconciliation` job re-verifies a rotating
 * page of live subscriptions against the Paddle API and converges the row to
 * `canceled`, at which point this reaper sees it. (This paragraph previously
 * claimed the opposite AND that the reconciliation job was paused in
 * production; both were wrong. See
 * docs/core-platform/features/subscriptions/billing-recovery.md.)
 */

/**
 * Days a subscription must have been lapsed before its bank connections are
 * removed. Comfortably past Paddle's default 30-day dunning window so the job
 * never races Paddle's own cancellation, which handles removal itself.
 * Paddle's window is adjustable in their dashboard: if it is lengthened, raise
 * this to match. Canceled subscriptions skip this grace entirely (D-013):
 * dunning is over, so there is nothing left to race.
 */
export const PLAID_LAPSE_GRACE_DAYS = 35;

/** Days before removal that the user is told it is coming. */
export const PLAID_REMOVAL_WARNING_DAYS = 7;

/**
 * The removal-warning email.
 *
 * EMAIL is the channel that matters here, which is why it leads. By
 * definition this user's subscription has lapsed, so they have most likely
 * stopped opening the app: an in-app row would sit unread, and push only
 * fires for the minority who granted OS permission and hold a live token.
 * The one notice about losing bank connections should not depend on the
 * user coming back on their own.
 *
 * Exported for tests; the copy mirrors the in-app and push wording
 * (notificationPresentation.ts, push-dispatch.service.ts). It names no date,
 * for the reason given at the warn branch below.
 */
export function buildPlaidRemovalWarningEmail(
  connectionCount: number,
  appUrl: string = process.env.FRONTEND_URL || 'https://my.eb.app',
): { subject: string; html: string; text: string } {
  const connections = `${connectionCount} bank connection${connectionCount === 1 ? '' : 's'}`;
  const subject = 'Your bank connections are scheduled for removal';
  const text =
    `Thanks for subscribing to Essential Budget. Your subscription is no longer active, ` +
    `so the ${connections} on your account are scheduled to be removed.\n\n` +
    `If you'd like to keep them connected, renewing is all it takes: ${appUrl}\n\n` +
    `If they are removed, your budgets, transactions, and history all stay. ` +
    `You'd just need to link your bank again to resume automatic updates.`;
  const html = brandedEmailHtml(
    `<p>Thanks for subscribing to Essential Budget. Your subscription is no longer active, ` +
      `so the ${connections} on your account are scheduled to be removed.</p>` +
      `<p>If you'd like to keep them connected, <a href="${appUrl}">renewing</a> is all it takes.</p>` +
      `<p>If they are removed, your budgets, transactions, and history all stay. ` +
      `You'd just need to link your bank again to resume automatic updates.</p>`,
  );
  return { subject, html, text };
}

export interface PlaidLapsedReaperResult {
  /** Index signature so the shared job runner can log the result. */
  [key: string]: unknown;
  /** Lapsed subscriptions given a grace stamp for the first time. */
  adopted: number;
  /** Users warned that removal is approaching (every channel succeeded). */
  warned: number;
  /**
   * Warnings that could not be delivered. The row stays unstamped, so the
   * next run retries; the removal clock never starts on an undelivered
   * notice.
   */
  warnFailures: number;
  /** Users whose connections were removed. */
  reaped: number;
  /** Items Plaid did not confirm as removed; retried on the next run. */
  retained: number;
  failures: string[];
}

interface LapsedRow {
  user_id: string;
  firebase_uid: string | null;
  email: string;
  status: string;
  premium_lapsed_at: Date | null;
  plaid_removal_warned_at: Date | null;
  item_count: number;
}

/**
 * Every user who still holds Plaid items while having no active subscription.
 *
 * `manual_premium_override` users are excluded: the override grants premium
 * without a Paddle subscription, so their status column is not meaningful and
 * reaping them would delete the connections of a fully entitled account.
 */
async function findLapsedUsersWithItems(): Promise<LapsedRow[]> {
  // row-security-ignore: Cron job - system-wide sweep, protected by CRON_AUTH_TOKEN middleware
  return (await sql`
    SELECT
      u.id AS user_id,
      u.firebase_uid,
      u.email,
      COALESCE(s.status, 'free') AS status,
      s.premium_lapsed_at,
      s.plaid_removal_warned_at,
      COUNT(pi.id)::int AS item_count
    FROM users u
    INNER JOIN plaid_items pi ON pi.user_id = u.id
    LEFT JOIN subscriptions s ON s.user_id = u.id
    WHERE COALESCE(u.manual_premium_override, FALSE) = FALSE
      AND COALESCE(s.status, 'free') <> 'active'
    GROUP BY u.id, u.firebase_uid, u.email, s.status, s.premium_lapsed_at, s.plaid_removal_warned_at
  `) as unknown as LapsedRow[];
}

function daysSince(from: Date, now: Date): number {
  return (now.getTime() - from.getTime()) / 86_400_000;
}

export async function runPlaidLapsedReaper(
  now: Date = new Date(),
  // Injectable for tests: bun's mock.module is process-global, so module-
  // mocking the teardown here would replace it for every later test file in
  // the same run (the teardown has its own unit suite).
  removeConnections: typeof removePlaidConnectionsForUser = removePlaidConnectionsForUser,
  // Injectable for the same reason as removeConnections above, and so tests
  // never depend on RESEND_API_KEY being present.
  send: typeof sendEmail = sendEmail,
): Promise<PlaidLapsedReaperResult> {
  const rows = await findLapsedUsersWithItems();
  const result: PlaidLapsedReaperResult = {
    adopted: 0,
    warned: 0,
    warnFailures: 0,
    reaped: 0,
    retained: 0,
    failures: [],
  };

  const notificationRepo = createNotificationRepository();

  const reap = async (userId: string) => {
    const teardown = await removeConnections(userId, {
      // Keep the row when Plaid does not confirm: the access token is the
      // only way to end the charge, so discarding it would strand a
      // billable Item permanently.
      keepOnRemoteFailure: true,
    });
    if (teardown.removed > 0) result.reaped++;
    result.retained += teardown.retained;
    result.failures.push(...teardown.failures);
  };

  for (const row of rows) {
    // A canceled subscription is final: its cancellation webhook already
    // tore the connections down, so any row still here is one Plaid did not
    // confirm removing then. Retry it immediately, with no adoption, grace,
    // or warning: the grace exists only so the reaper never races Paddle's
    // dunning for a subscription that might still recover, which a canceled
    // one cannot, and the user already asked for these connections to go
    // (D-013).
    if (row.status === 'canceled') {
      await reap(row.user_id);
      continue;
    }

    // No stamp: the lapse predates this job, or the subscription row was
    // written before the column existed. Adopt it by stamping now, which
    // deliberately grants a full fresh grace period rather than deleting a
    // backlog of connections the moment this ships.
    if (!row.premium_lapsed_at) {
      // row-security-ignore: Cron job - stamping a row selected by the sweep above
      await sql`
        UPDATE subscriptions
        SET premium_lapsed_at = ${now}
        WHERE user_id = ${row.user_id}::uuid
          AND premium_lapsed_at IS NULL
      `;
      result.adopted++;
      continue;
    }

    const lapsedDays = daysSince(row.premium_lapsed_at, now);

    if (lapsedDays >= PLAID_LAPSE_GRACE_DAYS) {
      await reap(row.user_id);
      continue;
    }

    // The warning deliberately names no date. In the normal path Paddle
    // auto-cancels at the end of dunning and cancellation removes the
    // connections immediately, days before this job's own deadline, so any
    // date in the copy would be a promise the app cannot keep. What holds
    // under every path is that renewing keeps them.
    const warnAfter = PLAID_LAPSE_GRACE_DAYS - PLAID_REMOVAL_WARNING_DAYS;
    if (lapsedDays >= warnAfter && !row.plaid_removal_warned_at) {
      // EMAIL FIRST, then the in-app row and its push. A lapsed subscriber
      // has most likely stopped opening the app, so email is the channel
      // this notice actually reaches them on; the others are a bonus for
      // whoever is still around. A send failure throws, which leaves the row
      // unstamped and retries the whole notice tomorrow, exactly as the
      // inactive-account notice behaves.
      try {
        const email = buildPlaidRemovalWarningEmail(row.item_count);
        await send({
          to: row.email,
          subject: email.subject,
          html: email.html,
          text: email.text,
          // Resend dedupes on this for 24 hours, so a retry after a
          // later-channel failure cannot double-send the same warning.
          idempotencyKey: `plaid-removal-warning-${row.user_id}`,
        });
        await notificationRepo.create(
          row.user_id,
          'plaid_removal_scheduled',
          { connectionCount: row.item_count },
          row.firebase_uid ?? undefined,
        );

        // Stamped only after every channel succeeded, so a failure to notify
        // leaves the row unwarned and the next run tries again. The warning
        // clock must never start on a notice the user did not receive.
        // row-security-ignore: Cron job - stamping a row selected by the sweep above
        await sql`
          UPDATE subscriptions
          SET plaid_removal_warned_at = ${now}
          WHERE user_id = ${row.user_id}::uuid
        `;
        result.warned++;
      } catch (error) {
        // One user's failed notice must not abandon the rest of the sweep,
        // and must not stop the reaping pass for users already past grace.
        result.warnFailures++;
        result.failures.push(
          `warn ${row.user_id}: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }

  return result;
}
