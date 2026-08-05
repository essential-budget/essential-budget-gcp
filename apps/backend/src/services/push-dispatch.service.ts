import type { Notification, NotificationType } from '@my-eb-app/shared/schemas';
import { resolveChannelPref, NumberUtils } from '@my-eb-app/shared';
import { getAdminMessaging } from '../lib/firebase-admin';
import { checkRateLimit, type RateLimitConfig } from '../utils/rate-limiter';
import { createPushTokenRepository } from '../repositories/push-token.repository';
import { createNotificationPrefsRepository } from '../repositories/notification-prefs.repository';

/**
 * Push dispatch service: second delivery channel for notification rows,
 * alongside SSE. Called fire-and-forget from notification.repository.ts
 * right after the SSE publish; a push failure must NEVER fail the mutation
 * or notification insert that triggered it (every path here catches).
 *
 * Messages are DATA-ONLY, never FCM's `notification` payload type: FCM
 * auto-displays notification payloads regardless of app state on iOS PWAs,
 * which would break the same-device dedup done in the service worker. Our
 * SW handlers decide what to display on every platform, including the
 * future native Android app.
 */

/** Backstop against over-eager types or future bugs: 3 pushes/user/day. */
export const PUSH_DAILY_CAP: RateLimitConfig = {
  maxRequests: 3,
  windowSeconds: 86400,
};

const STALE_TOKEN_ERROR_CODES = new Set([
  'messaging/registration-token-not-registered',
  'messaging/invalid-registration-token',
]);

export interface PushContent {
  title: string;
  body: string;
  /** OS-tray collapse key: a re-sent push replaces the previous one. */
  tag: string;
  /** In-app URL the notificationclick handler navigates to. */
  url: string;
}

type PushContentBuilder = (data: Record<string, unknown>) => PushContent;

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

/** "Rent, Internet and 3 more due in the next 3 days across 2 budgets". */
export function buildBillDigestBody(data: Record<string, unknown>): string {
  const bills = Array.isArray(data.bills)
    ? (data.bills as Array<{
        itemName?: unknown;
        budgetId?: unknown;
        dueDate?: unknown;
      }>)
    : [];
  const leadDays = typeof data.leadDays === 'number' ? data.leadDays : 7;

  const names = bills
    .map((bill) => asString(bill.itemName))
    .filter((name): name is string => Boolean(name));
  const shown = names.slice(0, 2);
  const restCount = names.length - shown.length;
  const nameList =
    shown.length === 0
      ? `${names.length} bills`
      : restCount > 0
        ? `${shown.join(', ')} and ${restCount} more`
        : shown.join(shown.length === 2 ? ' and ' : ', ');

  const window =
    leadDays === 1 ? 'today or tomorrow' : `in the next ${leadDays} days`;
  // No combined total: it would sum unrelated budgets. Surface budget breadth
  // instead; per-budget subtotals live in the in-app digest.
  const budgetCount = new Set(
    bills.map((bill) => asString(bill.budgetId)).filter(Boolean),
  ).size;
  const across = budgetCount > 1 ? ` across ${budgetCount} budgets` : '';

  // Bills due before the digest date are overdue; keep the copy honest rather
  // than calling them "due soon".
  const digestDate = asString(data.digestDate);
  const overdue = digestDate
    ? bills.filter((bill) => {
        const due = asString(bill.dueDate);
        return due !== undefined && due < digestDate;
      }).length
    : 0;
  if (overdue > 0 && overdue === bills.length) {
    return `${nameList} overdue${across}`;
  }
  if (overdue > 0) {
    return `${nameList} due or overdue${across}`;
  }
  return `${nameList} due ${window}${across}`;
}

/**
 * Types that may produce a push, with their content builders. Must stay a
 * subset of the push-capable types in the shared channel matrix
 * (packages/shared/src/constants/notification-channels.ts); a unit test
 * pins this. `bill_due_digest` joins this map with the digest engine.
 */
export const PUSH_ELIGIBLE_TYPES: Partial<
  Record<NotificationType, PushContentBuilder>
> = {
  plaid_reauth_required: (data) => {
    const bank = asString(data.institutionName) ?? 'Your bank';
    // Reconnecting only recovers a sign-in problem. For a revoked or ended
    // connection it is the one thing that will not work, so the push must
    // not ask for it.
    const recoverable =
      data.reason !== 'permission_revoked' &&
      data.reason !== 'connection_ended';
    return {
      title: 'Bank connection needs attention',
      body: recoverable
        ? `${bank} needs to be reconnected to keep your transactions in sync.`
        : `${bank} is no longer connected. Open Settings to sort it out.`,
      tag: 'plaid-reauth',
      url: '/user/notifications',
    };
  },
  plaid_removal_scheduled: (data) => {
    const count = Number(data.connectionCount ?? 0);
    const banks = count === 1 ? 'bank connection' : 'bank connections';
    return {
      title: 'Bank connections ending',
      body: `Your ${banks} stopped when your subscription ended. Renew to keep ${count === 1 ? 'it' : 'them'} rather than linking each bank again.`,
      tag: 'plaid-removal',
      url: '/user/notifications',
    };
  },
  account_removal_notice: (data) => {
    const days = Number(data.graceDays ?? 30);
    return {
      title: 'Your account is scheduled for removal',
      body: `You have not signed in for 12 months, so your account and budgets will be removed in ${days} days. Signing in is all it takes to keep them.`,
      tag: 'account-removal',
      url: '/user/notifications',
    };
  },
  plaid_consent_expiring: (data) => ({
    title: 'Bank access expiring soon',
    body: `Your connection to ${asString(data.institutionName) ?? 'your bank'} is expiring. Renew it to keep syncing.`,
    tag: 'plaid-consent',
    url: '/user/notifications',
  }),
  budget_invite: (data) => {
    const inviter = asString(data.inviterName) ?? 'Someone';
    const budget = asString(data.budgetName);
    return {
      title: 'Budget invitation',
      body: budget
        ? `${inviter} invited you to "${budget}".`
        : `${inviter} invited you to a budget.`,
      tag: 'budget-invite',
      url: '/user/notifications',
    };
  },
  bill_due_digest: (data) => ({
    title: 'Bills due soon',
    body: buildBillDigestBody(data),
    // Constant tag: consecutive days replace yesterday's stale digest in
    // the OS tray instead of stacking.
    tag: 'bill-due-digest',
    url: '/user/notifications',
  }),
  receipt_price_low: (data) => {
    const name = asString(data.productName) ?? 'A grocery item';
    const unitLabel = asString(data.unitLabel);
    const formatted =
      typeof data.priceCents === 'number'
        ? NumberUtils.formatCurrency(
            data.priceCents,
            asString(data.currency) ?? 'USD',
          )
        : null;
    // A measure-priced product shows its rate ("$2.49/gal"); a package price
    // shows the amount alone.
    const price = formatted
      ? unitLabel
        ? `${formatted}/${unitLabel}`
        : formatted
      : null;
    const budgetId = asString(data.budgetId);
    return {
      title: 'Lowest price yet',
      body: price
        ? `${name} just hit the lowest price you've seen (${price}).`
        : `${name} just hit the lowest price you've seen.`,
      tag: 'receipt-price-low',
      url: budgetId
        ? `/tracker/budget/${budgetId}/reports/charts/receipt-prices`
        : '/user/notifications',
    };
  },
  receipt_recap_annual: (data) => {
    const year = asString(data.year);
    const budgetId = asString(data.budgetId);
    return {
      title: 'Your Year in Receipts is ready',
      body: year
        ? `See your ${year} grocery recap: top products, savings, and the prices that moved.`
        : 'See your grocery year in review: top products, savings, and the prices that moved.',
      tag: 'receipt-recap-annual',
      url: budgetId
        ? `/tracker/budget/${budgetId}/reports/charts/receipt-recap`
        : '/user/notifications',
    };
  },
};

export interface PushDispatchResult {
  outcome:
    | 'sent'
    | 'ineligible-type'
    | 'push-disabled'
    | 'type-muted'
    | 'no-tokens'
    | 'capped'
    | 'error';
  sent?: number;
  pruned?: number;
}

/** The slice of firebase-admin BatchResponse the dispatcher consumes. */
export interface MulticastSendResponse {
  failureCount: number;
  responses: Array<{ success: boolean; error?: { code: string } }>;
}

/**
 * Injectable dependencies (default: real repositories / FCM / Redis).
 * Mirrors the credit-reconciliation.service DI pattern so unit tests stay
 * pure (no module mocking).
 */
export interface PushDispatchDeps {
  getPrefs: (pgUserId: string) => Promise<{
    pushEnabled: boolean;
    types: Record<string, { inApp?: boolean; push?: boolean }>;
  }>;
  getTokens: (pgUserId: string) => Promise<Array<{ token: string }>>;
  deleteTokens: (pgUserId: string, tokens: string[]) => Promise<number>;
  touchTokens: (pgUserId: string, tokens: string[]) => Promise<void>;
  checkCap: (
    key: string,
    config: RateLimitConfig,
  ) => ReturnType<typeof checkRateLimit>;
  send: (message: {
    tokens: string[];
    data: Record<string, string>;
  }) => Promise<MulticastSendResponse>;
}

function defaultDeps(): PushDispatchDeps {
  const prefsRepo = createNotificationPrefsRepository();
  const tokenRepo = createPushTokenRepository();
  return {
    getPrefs: (pgUserId) => prefsRepo.get(pgUserId),
    getTokens: (pgUserId) => tokenRepo.findByUserId(pgUserId),
    deleteTokens: (pgUserId, tokens) =>
      tokenRepo.deleteTokens(pgUserId, tokens),
    touchTokens: (pgUserId, tokens) => tokenRepo.touchTokens(pgUserId, tokens),
    checkCap: checkRateLimit,
    send: (message) => getAdminMessaging().sendEachForMulticast(message),
  };
}

/**
 * Send a data-only push for a freshly inserted notification row to all of
 * the user's registered devices. Never throws.
 *
 * Order of the cheap checks matters: the daily-cap counter is only
 * consumed after eligibility/prefs/tokens pass, so muted types and
 * token-less users never burn quota.
 */
export async function dispatchPushForNotification(
  pgUserId: string,
  notification: Notification,
  deps: PushDispatchDeps = defaultDeps(),
): Promise<PushDispatchResult> {
  try {
    const builder = PUSH_ELIGIBLE_TYPES[notification.type];
    if (!builder) {
      return { outcome: 'ineligible-type' };
    }

    const prefs = await deps.getPrefs(pgUserId);
    if (!prefs.pushEnabled) {
      return { outcome: 'push-disabled' };
    }
    if (!resolveChannelPref(notification.type, prefs.types).push) {
      return { outcome: 'type-muted' };
    }

    const tokens = await deps.getTokens(pgUserId);
    if (tokens.length === 0) {
      return { outcome: 'no-tokens' };
    }

    const cap = await deps.checkCap(`push-daily:${pgUserId}`, PUSH_DAILY_CAP);
    if (!cap.allowed) {
      console.warn('[PushDispatch] Daily cap reached, skipping push:', {
        pgUserId,
        type: notification.type,
        resetInSeconds: cap.resetInSeconds,
      });
      return { outcome: 'capped' };
    }

    const content = builder(notification.data);
    const response = await deps.send({
      tokens: tokens.map((t) => t.token),
      // Data-only on purpose; see module docblock.
      data: {
        notificationId: notification.id,
        type: notification.type,
        title: content.title,
        body: content.body,
        tag: content.tag,
        url: content.url,
      },
    });

    const staleTokens: string[] = [];
    const sentTokens: string[] = [];
    response.responses.forEach((result, index) => {
      if (result.success) {
        sentTokens.push(tokens[index].token);
      } else if (
        result.error &&
        STALE_TOKEN_ERROR_CODES.has(result.error.code)
      ) {
        staleTokens.push(tokens[index].token);
      } else {
        console.error('[PushDispatch] Send failed for a token:', {
          pgUserId,
          type: notification.type,
          code: result.error?.code,
        });
      }
    });

    if (staleTokens.length > 0) {
      await deps.deleteTokens(pgUserId, staleTokens);
    }
    if (sentTokens.length > 0) {
      await deps.touchTokens(pgUserId, sentTokens);
    }

    // Structured log for monitoring (sent/pruned counts; alert on pruned
    // spikes, which indicate a payload or registration bug).
    console.log('[PushDispatch] Dispatched:', {
      pgUserId,
      type: notification.type,
      sent: sentTokens.length,
      pruned: staleTokens.length,
      failed: response.failureCount - staleTokens.length,
    });

    return {
      outcome: 'sent',
      sent: sentTokens.length,
      pruned: staleTokens.length,
    };
  } catch (error) {
    // Fire-and-forget contract: log and swallow.
    console.error('[PushDispatch] Dispatch failed (non-fatal):', {
      pgUserId,
      type: notification.type,
      error,
    });
    return { outcome: 'error' };
  }
}
