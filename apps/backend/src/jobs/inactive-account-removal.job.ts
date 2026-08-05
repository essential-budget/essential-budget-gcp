import { sql } from '../db/config';
import { createNotificationRepository } from '../repositories/notification.repository';
import {
  runAccountDeletion,
  type AccountDeletionResult,
} from '../services/account-deletion.service';
import { createAccountDeletionDeps } from '../services/account-deletion.deps';
import { sendEmail, brandedEmailHtml } from '../services/email.service';

/**
 * Inactive-account removal (Privacy Policy "Data Retention"): an account
 * with no sign-in for INACTIVITY_MONTHS and no active subscription is
 * removed, with a notice REMOVAL_NOTICE_DAYS beforehand.
 *
 * The design is notice-first and rescindable:
 *
 * 1. NOTICE. When an account first qualifies, the user is notified on
 *    every channel the app has: an EMAIL (the channel the Privacy Policy
 *    promises; sent first, with a per-user idempotency key so a same-day
 *    retry cannot double-send), plus an `account_removal_notice`
 *    notification (in-app row and OS push where the user has push
 *    enabled). `users.removal_notice_sent_at` is stamped ONLY after every
 *    channel succeeds, so a failed notice is retried the next night and
 *    the removal clock never starts silently. Email fails closed when
 *    RESEND_API_KEY / RESEND_FROM_EMAIL are not configured, which pauses
 *    the whole pipeline rather than removing accounts without the
 *    promised email.
 * 2. RESCIND. Signing in clears the stamp (inside fn_update_user_login,
 *    atomic with last_login; migration 116). The job also clears any stamp
 *    the user has signed in after, as a belt for logins recorded outside
 *    that function.
 * 3. REMOVAL. Once the stamp is older than the notice period AND the
 *    account still qualifies (the 12-month test is re-applied at removal
 *    time), the account is removed through the SAME guarded flow as
 *    self-deletion (`runAccountDeletion`): Paddle cancel, Plaid
 *    /item/remove with the removal REFUSED while Plaid cannot confirm
 *    (retried the next night), consent retention, the cascade with the
 *    receipt-image outbox and SSE fan-out, an `account_removed_inactive`
 *    audit entry, and Firebase auth deletion. One account's refusal or
 *    error never blocks the rest.
 *
 * Never eligible: accounts with an active subscription, disabled (banned)
 * accounts (the ban record must outlive the sweep), and manual premium
 * overrides.
 *
 * Removals are capped per run (MAX_REMOVALS_PER_RUN) as a runaway guard: a
 * clock or query defect can cost at most one small batch before the
 * nightly job log makes it visible.
 */

export const INACTIVITY_MONTHS = 12;
export const REMOVAL_NOTICE_DAYS = 30;
export const MAX_REMOVALS_PER_RUN = 25;

export interface InactiveAccountRow {
  id: string;
  email: string;
  firebase_uid: string;
  last_login: Date | null;
}

/**
 * The removal-notice email. Exported for tests; it carries the same facts
 * as the in-app and push wording (notificationPresentation.ts,
 * push-dispatch.service.ts) in a warmer register, since it goes to someone
 * who tried the app and moved on.
 */
export function buildAccountRemovalNoticeEmail(
  graceDays: number,
  appUrl: string = process.env.FRONTEND_URL || 'https://my.eb.app',
): { subject: string; html: string; text: string } {
  const subject = `Your Essential Budget account will be removed in ${graceDays} days`;
  const text =
    `Thanks for trying Essential Budget. It looks like you haven't signed in for ` +
    `${INACTIVITY_MONTHS} months, so your account is scheduled for removal in ${graceDays} days, ` +
    `along with the budgets and data it holds.\n\n` +
    `If you'd like to keep it, signing in again is all it takes, and the removal is ` +
    `canceled automatically: ${appUrl}\n\n` +
    `If you're finished with Essential Budget, no action is needed. Either way, we ` +
    `appreciate you giving it a try.`;
  const html = brandedEmailHtml(
    `<p>Thanks for trying Essential Budget. It looks like you haven't signed in for ` +
      `${INACTIVITY_MONTHS} months, so your account is scheduled for removal in ${graceDays} days, ` +
      `along with the budgets and data it holds.</p>` +
      `<p>If you'd like to keep it, <a href="${appUrl}">signing in again</a> is all it takes, ` +
      `and the removal is canceled automatically.</p>` +
      `<p>If you're finished with Essential Budget, no action is needed. Either way, we ` +
      `appreciate you giving it a try.</p>`,
  );
  return { subject, html, text };
}

export interface InactiveAccountRemovalResult {
  /** Index signature so the shared job runner can log the result. */
  [key: string]: unknown;
  /** Notices rescinded because the user signed in after the stamp. */
  rescinded: number;
  /** Notices sent (notification created AND stamp recorded). */
  noticed: number;
  /** Notices that failed to send; retried next run, clock not started. */
  noticeFailures: number;
  removed: number;
  /** Removals refused (Paddle/Plaid unconfirmed) or failed; retried next run. */
  refused: number;
  /** True when the per-run removal cap cut the batch short. */
  hasMore: boolean;
  failures: string[];
}

export interface InactiveAccountRemovalDeps {
  /** Clear every stamp the user has signed in after. Returns count. */
  rescindStaleNotices(): Promise<number>;
  /** Qualifying accounts that have no notice yet. */
  findAccountsToNotice(inactiveSince: Date): Promise<InactiveAccountRow[]>;
  /**
   * Deliver the notice on every channel: email first (the promised
   * channel), then the in-app notification with push riding along. Must
   * throw when any channel fails so the stamp is withheld.
   */
  sendNotice(row: InactiveAccountRow): Promise<void>;
  /** Stamp one account's notice as sent. */
  recordNoticeSent(userId: string): Promise<void>;
  /**
   * Qualifying accounts whose notice is older than the notice period,
   * still inactive past the window. `limit` rows at most.
   */
  findAccountsToRemove(
    noticedBefore: Date,
    inactiveSince: Date,
    limit: number,
  ): Promise<InactiveAccountRow[]>;
  removeAccount(row: InactiveAccountRow): Promise<AccountDeletionResult>;
  log(message: string): void;
}

/**
 * Production wiring; tests pass their own deps.
 *
 * `sqlClient` defaults to the real client and exists so a test can assert the
 * EXEMPTIONS in the two sweep queries below. Those predicates decide whose
 * account gets deleted, and they were reachable by no test at all: the
 * injected-deps suite replaces these implementations wholesale, and the
 * integration test that covered the banned-account case targeted a route that
 * no longer exists (D-032).
 */
export function defaultInactiveAccountRemovalDeps(
  sqlClient: typeof sql = sql,
): InactiveAccountRemovalDeps {
  const notificationRepo = createNotificationRepository();
  return {
    rescindStaleNotices: async () => {
      // row-security-ignore: Cron job - system-wide sweep, protected by CRON_AUTH_TOKEN middleware
      const rows = await sqlClient`
        UPDATE users
        SET removal_notice_sent_at = NULL
        WHERE removal_notice_sent_at IS NOT NULL
          AND last_login > removal_notice_sent_at
        RETURNING id
      `;
      return rows.length;
    },
    findAccountsToNotice: async (inactiveSince) => {
      // disabled_at IS NULL: banned accounts are exempt, because removing
      // the row would erase the ban while the Firebase account survives.
      // row-security-ignore: Cron job - system-wide sweep, protected by CRON_AUTH_TOKEN middleware
      return (await sqlClient`
        SELECT id, email, firebase_uid, last_login
        FROM users
        WHERE last_login < ${inactiveSince}
          AND removal_notice_sent_at IS NULL
          AND manual_premium_override = FALSE
          AND disabled_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM subscriptions
            WHERE user_id = users.id
              AND status IN ('active')
          )
      `) as unknown as InactiveAccountRow[];
    },
    sendNotice: async (row) => {
      // Email first: it is the channel the Privacy Policy promises, so its
      // success is what earns the stamp. The idempotency key means a retry
      // after a later-channel failure cannot double-send within Resend's
      // 24-hour window.
      const email = buildAccountRemovalNoticeEmail(REMOVAL_NOTICE_DAYS);
      await sendEmail({
        to: row.email,
        subject: email.subject,
        html: email.html,
        text: email.text,
        idempotencyKey: `account-removal-notice-${row.id}`,
      });
      await notificationRepo.create(
        row.id,
        'account_removal_notice',
        { graceDays: REMOVAL_NOTICE_DAYS },
        row.firebase_uid,
      );
    },
    recordNoticeSent: async (userId) => {
      // row-security-ignore: Cron job - stamping a row selected by the sweep above
      await sqlClient`
        UPDATE users
        SET removal_notice_sent_at = NOW()
        WHERE id = ${userId}::uuid
      `;
    },
    findAccountsToRemove: async (noticedBefore, inactiveSince, limit) => {
      // Every qualifier is re-applied at removal time; the notice only
      // starts the clock, it never locks in an outcome.
      // row-security-ignore: Cron job - system-wide sweep, protected by CRON_AUTH_TOKEN middleware
      return (await sqlClient`
        SELECT id, email, firebase_uid, last_login
        FROM users
        WHERE removal_notice_sent_at < ${noticedBefore}
          AND last_login < ${inactiveSince}
          AND manual_premium_override = FALSE
          AND disabled_at IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM subscriptions
            WHERE user_id = users.id
              AND status IN ('active')
          )
        ORDER BY removal_notice_sent_at
        LIMIT ${limit}
      `) as unknown as InactiveAccountRow[];
    },
    removeAccount: (row) =>
      runAccountDeletion(
        createAccountDeletionDeps({
          repositoryOptions: {
            correlationId: `inactive-account-removal-${row.id}`,
          },
          auditMetadata: {
            lastLogin: row.last_login,
            noticeDays: REMOVAL_NOTICE_DAYS,
            reason: 'account_removed_inactive',
          },
        }),
        { pgUserId: row.id, firebaseUid: row.firebase_uid },
      ),
    log: (message) => console.log(message),
  };
}

export async function runInactiveAccountRemoval(
  deps: InactiveAccountRemovalDeps = defaultInactiveAccountRemovalDeps(),
  now: Date = new Date(),
): Promise<InactiveAccountRemovalResult> {
  const inactiveSince = new Date(now);
  inactiveSince.setMonth(inactiveSince.getMonth() - INACTIVITY_MONTHS);
  const noticedBefore = new Date(
    now.getTime() - REMOVAL_NOTICE_DAYS * 86_400_000,
  );

  const result: InactiveAccountRemovalResult = {
    rescinded: 0,
    noticed: 0,
    noticeFailures: 0,
    removed: 0,
    refused: 0,
    hasMore: false,
    failures: [],
  };

  result.rescinded = await deps.rescindStaleNotices();

  for (const row of await deps.findAccountsToNotice(inactiveSince)) {
    try {
      // Notification first, stamp second: the removal clock must never
      // start for a user who was not actually notified.
      await deps.sendNotice(row);
      await deps.recordNoticeSent(row.id);
      result.noticed++;
    } catch (error) {
      result.noticeFailures++;
      const reason = error instanceof Error ? error.message : String(error);
      result.failures.push(`notice ${row.id}: ${reason}`);
    }
  }

  // limit + 1 so the cap is observable: a full page means more remain.
  const due = await deps.findAccountsToRemove(
    noticedBefore,
    inactiveSince,
    MAX_REMOVALS_PER_RUN + 1,
  );
  result.hasMore = due.length > MAX_REMOVALS_PER_RUN;

  for (const row of due.slice(0, MAX_REMOVALS_PER_RUN)) {
    try {
      const outcome = await deps.removeAccount(row);
      if (outcome.ok) {
        result.removed++;
        deps.log(`[inactive-account-removal] Removed account ${row.id}`);
      } else {
        result.refused++;
        result.failures.push(`remove ${row.id}: ${outcome.code}`);
      }
    } catch (error) {
      result.refused++;
      const reason = error instanceof Error ? error.message : String(error);
      result.failures.push(`remove ${row.id}: ${reason}`);
    }
  }

  return result;
}
