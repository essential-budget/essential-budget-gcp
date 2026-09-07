/**
 * notificationPresentation - pure presentation helpers for notifications.
 *
 * Icon / title / description derivation plus the bill-digest grouping and
 * formatting used by every notification surface (the mobile list row, the
 * bell-icon dialog, and the desktop two-pane page). Kept free of JSX and React
 * so it can be unit-tested in isolation and imported without pulling in a
 * component tree.
 */

import {
  mailOutline,
  mailOpenOutline,
  personAddOutline,
  personRemoveOutline,
  pencilOutline,
  shieldOutline,
  colorPaletteOutline,
  brushOutline,
  megaphoneOutline,
  timeOutline,
  refreshOutline,
  exitOutline,
  warningOutline,
  hourglassOutline,
  checkmarkCircleOutline,
  calendarOutline,
  pricetagOutline,
  sparklesOutline,
  chatbubbleEllipsesOutline,
  chatbubbleOutline,
} from 'ionicons/icons';
import { formatDistanceToNow, parseISO } from 'date-fns';
import type {
  Notification,
  NotificationType,
  BudgetInviteData,
  AppUpdateData,
  OwnerDemotedData,
  PlaidReauthRequiredData,
  PlaidConsentExpiringData,
  PlaidConnectionRestoredData,
  PlaidRemovalScheduledData,
  AccountRemovalNoticeData,
  BillDueDigestData,
  ReceiptPriceLowData,
  ReceiptRecapAnnualData,
  SupportReplyData,
} from '@my-eb-app/shared/schemas';
import { NumberUtils } from '@/core/utils/NumberUtils';
import { ROUTES, supportTicketPath } from '@/core/features/app/Routes';

// Re-exported so callers can render the shared "time ago" clock glyph without
// reaching back into ionicons directly.
export const timeAgoIcon = timeOutline;

/**
 * The one "time ago" text beside that glyph: `"5 minutes ago"` for a valid
 * date, `"Just now"` for an invalid one (a malformed or missing timestamp
 * reads as fresh, never as an error). Used by every notification row, the
 * detail pane, and the in-app error log's rows and dialog, so they never
 * disagree on wording.
 */
export function formatTimeAgo(date: Date): string {
  return Number.isNaN(date.getTime())
    ? 'Just now'
    : formatDistanceToNow(date, { addSuffix: true });
}

/**
 * Get icon for notification type.
 * Returns either ionIcon (ionicons) or icon (Lucide) property.
 *
 * The default branch holds a `_exhaustive: never = type` cast so the next
 * NotificationType added to the schema fails to compile here unless a case
 * is provided. The runtime fallback to mail/mailOpen is defense-in-depth.
 */
export function getNotificationIcon(
  type: NotificationType,
  isRead: boolean,
): { ionIcon?: string; icon?: string } {
  switch (type) {
    case 'budget_invite':
      return { ionIcon: personAddOutline };
    case 'budget_updated':
      return { ionIcon: pencilOutline };
    case 'access_changed':
      return { ionIcon: shieldOutline };
    case 'access_revoked':
      return { ionIcon: personRemoveOutline };
    case 'budget_deleted':
      return { icon: 'Trash' };
    case 'user_left':
      return { ionIcon: exitOutline };
    case 'owner_demoted':
      return { ionIcon: shieldOutline };
    case 'plaid_reauth_required':
      return { ionIcon: warningOutline };
    case 'plaid_consent_expiring':
      return { ionIcon: hourglassOutline };
    case 'plaid_connection_restored':
      return { ionIcon: checkmarkCircleOutline };
    case 'plaid_removal_scheduled':
      return { ionIcon: hourglassOutline };
    case 'account_removal_notice':
      return { ionIcon: warningOutline };
    case 'bill_due_digest':
      return { ionIcon: calendarOutline };
    case 'receipt_price_low':
      return { ionIcon: pricetagOutline };
    case 'receipt_recap_annual':
      return { ionIcon: sparklesOutline };
    case 'theme_published':
      return { ionIcon: colorPaletteOutline };
    case 'icon_set_published':
      return { ionIcon: brushOutline };
    case 'system':
      return { ionIcon: megaphoneOutline };
    case 'app_update':
      return { ionIcon: refreshOutline };
    case 'support_reply':
      // Support modal A2 (representation decision 8): the ellipses mark an
      // unread reply; a read one is the plain bubble.
      return {
        ionIcon: isRead ? chatbubbleOutline : chatbubbleEllipsesOutline,
      };
    default: {
      const _exhaustive: never = type;
      void _exhaustive;
      return { ionIcon: isRead ? mailOpenOutline : mailOutline };
    }
  }
}

/**
 * Get title for notification
 */
export function getNotificationTitle(notification: Notification): string {
  const data = notification.data as Record<string, unknown>;

  switch (notification.type) {
    case 'budget_invite':
      return `Budget Invitation`;
    case 'budget_updated':
      return `Budget Updated`;
    case 'access_changed':
      return `Access Changed`;
    case 'access_revoked':
      return `Access Removed`;
    case 'budget_deleted':
      return `Budget Deleted`;
    case 'user_left':
      return `User Left Budget`;
    case 'owner_demoted':
      return `Owner Access Ended`;
    case 'plaid_reauth_required': {
      const plaidData = data as Partial<PlaidReauthRequiredData>;
      if (plaidData.reason === 'permission_revoked')
        return `Bank Access Revoked`;
      if (plaidData.reason === 'connection_ended')
        return `Bank Connection Ended`;
      return `Bank Reconnection Needed`;
    }
    case 'plaid_consent_expiring':
      return `Bank Connection Expiring`;
    case 'plaid_connection_restored':
      return `Bank Connection Restored`;
    case 'plaid_removal_scheduled':
      return `Bank Connections Ending`;
    case 'account_removal_notice':
      return `Account Removal Notice`;
    case 'bill_due_digest':
      return `Bills Due Soon`;
    case 'receipt_price_low':
      return `Lowest Price Yet`;
    case 'receipt_recap_annual':
      return `Your Year in Receipts`;
    case 'theme_published':
      return `New Theme Available`;
    case 'icon_set_published':
      return `New Icon Set Available`;
    case 'system':
      return (data.title as string) || 'System Notification';
    case 'app_update':
      return `App Update Available`;
    case 'support_reply':
      return `Support replied`;
    default: {
      const _exhaustive: never = notification.type;
      void _exhaustive;
      return 'Notification';
    }
  }
}

/**
 * The permission words the sharing dialog shows; internal permission ids
 * must never leak into notification copy.
 */
function permissionLabel(permission: string): string {
  switch (permission) {
    case 'owner':
      return 'Owner';
    case 'edit':
      return 'Can Edit';
    case 'view':
      return 'View Only';
    default:
      return permission;
  }
}

/**
 * Get description for notification
 * Uses fallback values for any missing data to handle legacy notifications
 */
export function getNotificationDescription(notification: Notification): string {
  const data = notification.data as Record<string, unknown>;
  const unknownBudget = 'a budget';
  const unknownUser = 'someone';

  switch (notification.type) {
    case 'budget_invite': {
      const inviteData = data as BudgetInviteData;
      const inviter = inviteData.inviterUsername || unknownUser;
      const budget = inviteData.budgetName || unknownBudget;
      const perm = permissionLabel(inviteData.permission || 'view');
      return `${inviter} invited you to "${budget}" with ${perm} access`;
    }
    case 'budget_updated': {
      const budget = (data.budgetName as string) || unknownBudget;
      const editor = (data.editorUsername as string) || unknownUser;
      return `"${budget}" was updated by ${editor}`;
    }
    case 'access_changed': {
      const budget = (data.budgetName as string) || unknownBudget;
      const oldPerm = data.oldPermission
        ? `${permissionLabel(data.oldPermission as string)} to `
        : '';
      const newPerm = permissionLabel((data.newPermission as string) || 'view');
      return `Your access to "${budget}" changed: ${oldPerm}${newPerm}`;
    }
    case 'access_revoked': {
      const budget = (data.budgetName as string) || unknownBudget;
      const revoker = (data.revokedByUsername as string) || unknownUser;
      return `Your access to "${budget}" was removed by ${revoker}`;
    }
    case 'budget_deleted': {
      const budget = (data.budgetName as string) || unknownBudget;
      const deleter = (data.deletedByUsername as string) || unknownUser;
      return `"${budget}" was deleted by ${deleter}`;
    }
    case 'user_left': {
      const budget = (data.budgetName as string) || unknownBudget;
      const leftBy = (data.leftByUsername as string) || unknownUser;
      return `${leftBy} left "${budget}"`;
    }
    case 'owner_demoted': {
      const ownerData = data as Partial<OwnerDemotedData>;
      const budget = ownerData.budgetName || unknownBudget;
      const newPerm = permissionLabel(ownerData.newPermission || 'edit');
      return `Your access to "${budget}" changed from Owner to ${newPerm} because Premium ended.`;
    }
    case 'plaid_reauth_required': {
      const plaidData = data as Partial<PlaidReauthRequiredData>;
      const institution = plaidData.institutionName || 'your bank';
      if (plaidData.reason === 'permission_revoked') {
        return `Access to ${institution} was revoked at your bank. Re-grant permission there, then reconnect to resume syncing.`;
      }
      if (plaidData.reason === 'connection_ended') {
        return `Your connection to ${institution} has ended and cannot be restored by signing in again. Disconnect it in Settings, then add it again.`;
      }
      return `${institution} needs to be reconnected to keep your transactions in sync.`;
    }
    case 'plaid_consent_expiring': {
      const plaidData = data as Partial<PlaidConsentExpiringData>;
      const institution = plaidData.institutionName || 'your bank';
      return `Your connection to ${institution} is expiring soon. Reconnect to keep transactions syncing.`;
    }
    case 'plaid_connection_restored': {
      const plaidData = data as Partial<PlaidConnectionRestoredData>;
      const institution = plaidData.institutionName || 'your bank';
      return `${institution} reconnected automatically. No action needed.`;
    }
    case 'plaid_removal_scheduled': {
      const removal = data as Partial<PlaidRemovalScheduledData>;
      const count = removal.connectionCount ?? 0;
      if (count === 1) {
        return `Your bank connection stopped when your subscription ended. Renew to keep it, or it will be removed and the bank will need linking again.`;
      }
      return `Your ${count} bank connections stopped when your subscription ended. Renew to keep them, or they will be removed and each bank will need linking again.`;
    }
    case 'account_removal_notice': {
      const notice = data as Partial<AccountRemovalNoticeData>;
      const days = notice.graceDays ?? 30;
      return `You have not signed in for 12 months, so your account and everything in it will be removed in ${days} days. Signing in again is all it takes to keep it.`;
    }
    case 'bill_due_digest': {
      const digest = data as Partial<BillDueDigestData>;
      const bills = Array.isArray(digest.bills) ? digest.bills : [];
      const count = bills.length;
      const leadDays = digest.leadDays ?? 7;
      const window =
        leadDays === 1 ? 'today or tomorrow' : `in the next ${leadDays} days`;
      if (count === 0) return `No bills due ${window}`;
      // Totals are shown per budget in the breakdown, never mixed here.
      const budgetCount = new Set(bills.map((b) => b.budgetId)).size;
      const across = budgetCount > 1 ? ` across ${budgetCount} budgets` : '';
      // Bills due before the digest date are overdue; the rest are upcoming.
      // Keep them apart so the copy never calls an overdue bill "due soon".
      const digestDate = digest.digestDate;
      const overdue = digestDate
        ? bills.filter((b) => b.dueDate < digestDate).length
        : 0;
      const upcoming = count - overdue;
      if (overdue > 0 && upcoming > 0) {
        return `${overdue} overdue, ${upcoming} due ${window}${across}`;
      }
      if (overdue > 0) {
        return `${overdue} ${overdue === 1 ? 'bill' : 'bills'} overdue${across}`;
      }
      return `${upcoming} ${upcoming === 1 ? 'bill' : 'bills'} due ${window}${across}`;
    }
    case 'theme_published': {
      const theme = (data.themeName as string) || 'a theme';
      const publisher = (data.publisherUsername as string) || unknownUser;
      return `"${theme}" by ${publisher}`;
    }
    case 'icon_set_published': {
      const iconSet = (data.iconSetName as string) || 'an icon set';
      const publisher = (data.publisherUsername as string) || unknownUser;
      return `"${iconSet}" by ${publisher}`;
    }
    case 'system': {
      return (data.message as string) || '';
    }
    case 'app_update': {
      const updateData = data as AppUpdateData;
      return `Version ${updateData.newVersion} is available (you're on ${updateData.currentVersion})`;
    }
    case 'receipt_price_low': {
      const low = data as Partial<ReceiptPriceLowData>;
      const name = low.productName || 'A grocery item';
      const price =
        typeof low.priceCents === 'number'
          ? NumberUtils.formatCurrency(low.priceCents, low.currency || 'USD')
          : null;
      return price
        ? `${name} just hit the lowest price you've seen (${price}).`
        : `${name} just hit the lowest price you've seen.`;
    }
    case 'receipt_recap_annual': {
      const recap = data as Partial<ReceiptRecapAnnualData>;
      return recap.year
        ? `Your ${recap.year} grocery recap is ready: top products, savings, and the prices that moved.`
        : `Your grocery year in review is ready.`;
    }
    case 'support_reply':
      // The reply's body is never copied into the row (it is read through
      // /api/support behind the beta gate); the row only points at it.
      return `Open the message to read the reply.`;
    default: {
      const _exhaustive: never = notification.type;
      void _exhaustive;
      return '';
    }
  }
}

/** Format cents for display (digest amounts are stored in cents). */
export function formatCents(cents: number): string {
  return NumberUtils.formatCurrency(cents, 'USD');
}

export interface BillGroup {
  budgetId: string;
  budgetName: string;
  total: number;
  bills: BillDueDigestData['bills'];
}

/**
 * Group the flat digest bill list by budget, preserving the backend's
 * due-date order (so the first group holds the soonest bill). Each group
 * carries its own subtotal; budget amounts are never summed together.
 */
export function groupBillsByBudget(
  bills: BillDueDigestData['bills'],
): BillGroup[] {
  const groups = new Map<string, BillGroup>();
  for (const bill of bills) {
    let group = groups.get(bill.budgetId);
    if (!group) {
      group = {
        budgetId: bill.budgetId,
        budgetName: bill.budgetName,
        total: 0,
        bills: [],
      };
      groups.set(bill.budgetId, group);
    }
    group.total += bill.amount;
    group.bills.push(bill);
  }
  return Array.from(groups.values());
}

/** Read the typed bill list off a notification, tolerating legacy/blank data. */
export function getDigestBills(
  notification: Notification,
): BillDueDigestData['bills'] {
  if (notification.type !== 'bill_due_digest') return [];
  const data = notification.data as Partial<BillDueDigestData>;
  return Array.isArray(data.bills) ? (data as BillDueDigestData).bills : [];
}

/**
 * Parse ISO timestamp ensuring UTC interpretation
 */
export function parseTimestamp(timestamp: string | undefined | null): Date {
  if (!timestamp) {
    return new Date();
  }
  if (/[Z+-]\d{0,4}$/.test(timestamp)) {
    return parseISO(timestamp);
  }
  return parseISO(`${timestamp}Z`);
}

/**
 * Where a notification points, when it points at something of its own
 * (support modal A2, R11 / S9).
 *
 * `null` means "this type has no destination of its own": the View action
 * falls back to the notifications list and the row stays a plain read
 * toggle, which is every type's behaviour except `support_reply`. A
 * `support_reply` row whose payload lost its ticket id still points
 * somewhere useful (the caller's own messages) rather than nowhere.
 */
export function notificationDeepLink(
  notification: Notification,
): string | null {
  if (notification.type !== 'support_reply') return null;
  const { ticketId } = notification.data as Partial<SupportReplyData>;
  return typeof ticketId === 'string' && ticketId.length > 0
    ? supportTicketPath(ticketId)
    : ROUTES.USER_SUPPORT;
}

/** The destination of a notification's View action, per type (R11). */
export function notificationDestination(notification: Notification): string {
  return notificationDeepLink(notification) ?? ROUTES.USER_NOTIFICATIONS;
}
