import type { Notification } from '@my-eb-app/shared/schemas';

/**
 * Short toast copy for notifications arriving over SSE while the app is
 * open (the "in-app alert" channel). Whether the toast actually shows is
 * decided by resolveChannelPref; this only supplies the words.
 *
 * Keep these in sync with the channel matrix in
 * packages/shared/src/constants/notification-channels.ts.
 */

function asString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

export function getNotificationToastMessage(
  notification: Notification,
): string {
  const data = notification.data ?? {};

  switch (notification.type) {
    case 'budget_invite': {
      const inviter = asString(data.inviterName);
      return inviter
        ? `${inviter} invited you to a budget`
        : 'New budget invitation';
    }
    case 'plaid_reauth_required': {
      const bank = asString(data.institutionName) ?? 'A bank connection';
      // Reconnecting cannot recover a revoked or ended connection, so the
      // toast must not tell those users to try it.
      return data.reason === 'permission_revoked' ||
        data.reason === 'connection_ended'
        ? `${bank} needs attention in Settings`
        : `${bank} needs to be reconnected`;
    }
    case 'plaid_consent_expiring': {
      const bank = asString(data.institutionName) ?? 'a bank';
      return `Your connection to ${bank} is expiring soon`;
    }
    case 'plaid_connection_restored': {
      const bank = asString(data.institutionName) ?? 'Bank';
      return `${bank} connection restored`;
    }
    case 'bill_due_digest': {
      const count = Array.isArray(data.bills) ? data.bills.length : 0;
      if (count === 1) return '1 bill due soon';
      if (count > 1) return `${count} bills due soon`;
      return 'Bills due soon';
    }
    case 'receipt_price_low': {
      const name = asString(data.productName) ?? 'A grocery item';
      return `${name} just hit a new low price`;
    }
    case 'receipt_recap_annual':
      return 'Your Year in Receipts is ready';
    case 'support_reply':
      // Inert until the channel matrix carries the type (support modal A2,
      // Amendment A1 #1: the settings row and the toast land with D).
      return 'Support replied to your message';
    default:
      return 'You have a new notification';
  }
}
