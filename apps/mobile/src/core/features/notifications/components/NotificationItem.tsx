/**
 * NotificationItem - Shared component for displaying a single notification
 *
 * Used by both NotificationPanel (modal) and NotificationsPage (full page)
 */

import {
  IonItem,
  IonLabel,
  IonNote,
  IonButton,
  IonSpinner,
} from '@ionic/react';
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
  checkmarkDoneOutline,
  checkmarkCircleOutline,
  timeOutline,
  banOutline,
  refreshOutline,
  exitOutline,
  warningOutline,
  hourglassOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useState } from 'react';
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
} from '@my-eb-app/shared/schemas';
import { useNotifications } from '../contexts/NotificationContext';
import LegalText from '@/core/components/LegalText';

/**
 * Get icon for notification type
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
    case 'budget_invite': return { ionIcon: personAddOutline };
    case 'budget_updated': return { ionIcon: pencilOutline };
    case 'access_changed': return { ionIcon: shieldOutline };
    case 'access_revoked': return { ionIcon: personRemoveOutline };
    case 'budget_deleted': return { icon: 'Trash' };
    case 'user_left': return { ionIcon: exitOutline };
    case 'owner_demoted': return { ionIcon: shieldOutline };
    case 'plaid_reauth_required': return { ionIcon: warningOutline };
    case 'plaid_consent_expiring': return { ionIcon: hourglassOutline };
    case 'plaid_connection_restored': return { ionIcon: checkmarkCircleOutline };
    case 'theme_published': return { ionIcon: colorPaletteOutline };
    case 'icon_set_published': return { ionIcon: brushOutline };
    case 'system': return { ionIcon: megaphoneOutline };
    case 'app_update': return { ionIcon: refreshOutline };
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
      return plaidData.reason === 'permission_revoked'
        ? `Bank Access Revoked`
        : `Bank Reconnection Needed`;
    }
    case 'plaid_consent_expiring':
      return `Bank Connection Expiring`;
    case 'plaid_connection_restored':
      return `Bank Connection Restored`;
    case 'theme_published':
      return `New Theme Available`;
    case 'icon_set_published':
      return `New Icon Set Available`;
    case 'system':
      return (data.title as string) || 'System Notification';
    case 'app_update':
      return `App Update Available`;
    default: {
      const _exhaustive: never = notification.type;
      void _exhaustive;
      return 'Notification';
    }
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
      const perm = inviteData.permission || 'view';
      return `${inviter} invited you to "${budget}" with ${perm} access`;
    }
    case 'budget_updated': {
      const budget = (data.budgetName as string) || unknownBudget;
      const editor = (data.editorUsername as string) || unknownUser;
      return `"${budget}" was updated by ${editor}`;
    }
    case 'access_changed': {
      const budget = (data.budgetName as string) || unknownBudget;
      const oldPerm = data.oldPermission ? `${data.oldPermission} → ` : '';
      const newPerm = (data.newPermission as string) || 'view';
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
      const newPerm = ownerData.newPermission || 'edit';
      return `Your access to "${budget}" changed from owner to ${newPerm} because Premium ended.`;
    }
    case 'plaid_reauth_required': {
      const plaidData = data as Partial<PlaidReauthRequiredData>;
      const institution = plaidData.institutionName || 'your bank';
      if (plaidData.reason === 'permission_revoked') {
        return `Access to ${institution} was revoked at your bank. Re-grant permission there, then reconnect to resume syncing.`;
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
    default: {
      const _exhaustive: never = notification.type;
      void _exhaustive;
      return '';
    }
  }
}

/**
 * Parse ISO timestamp ensuring UTC interpretation
 */
function parseTimestamp(timestamp: string | undefined | null): Date {
  if (!timestamp) {
    return new Date();
  }
  if (/[Z+-]\d{0,4}$/.test(timestamp)) {
    return parseISO(timestamp);
  }
  return parseISO(`${timestamp}Z`);
}

interface NotificationItemProps {
  notification: Notification;
  onRespond: (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean,
  ) => Promise<void>;
  onMarkAsRead: (notificationId: string) => void;
}

const NotificationItem: React.FC<NotificationItemProps> = ({
  notification,
  onRespond,
  onMarkAsRead,
}) => {
  const { applyAppUpdate } = useNotifications();
  const [isLoading, setIsLoading] = useState(false);
  const isRead = !!notification.readAt;
  const isActioned = !!notification.actionedAt;
  const isBudgetInvite = notification.type === 'budget_invite';
  const isAppUpdate = notification.type === 'app_update';
  const data = notification.data as BudgetInviteData;

  const handleAccept = async () => {
    if (!data.inviteId) return;

    // Shared budgets are NOT UGC - they're direct person-to-person sharing,
    // not publicly accessible community content. No UGC consent needed.
    setIsLoading(true);
    try {
      await onRespond(notification.id, data.inviteId, 'accept');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDecline = async () => {
    if (!data.inviteId) return;
    setIsLoading(true);
    try {
      await onRespond(notification.id, data.inviteId, 'decline');
    } finally {
      setIsLoading(false);
    }
  };

  const handleDeclineAndBlock = async () => {
    if (!data.inviteId) return;
    setIsLoading(true);
    try {
      await onRespond(notification.id, data.inviteId, 'decline', true);
    } finally {
      setIsLoading(false);
    }
  };

  const handleClick = () => {
    if (!isRead) {
      onMarkAsRead(notification.id);
    }
  };

  const handleApplyUpdate = () => {
    setIsLoading(true);
    // Activate new service worker and reload
    // The SW has already cached new assets; this makes it take control and reload
    applyAppUpdate();
  };

  const createdDate = parseTimestamp(notification.createdAt);
  const isValidDate =
    createdDate instanceof Date && !isNaN(createdDate.getTime());
  const timeAgo = isValidDate
    ? formatDistanceToNow(createdDate, { addSuffix: true })
    : 'Just now';

  const hasActions = isBudgetInvite || isAppUpdate;

  return (
    <IonItem
      className={`notification-item ${isRead ? 'read' : 'unread'}`}
      lines="full"
      button={!hasActions}
      onClick={!hasActions ? handleClick : undefined}
    >
      <Icon
        {...getNotificationIcon(notification.type, isRead)}
        slot="start"
        className="notification-icon"
      />
      <IonLabel className="notification-content">
        <div className="notification-header">
          <h3 className="notification-title">
            {getNotificationTitle(notification)}
          </h3>
          <IonNote className="notification-time">
            <Icon ionIcon={timeOutline} />
            <LegalText>{timeAgo}</LegalText>
          </IonNote>
        </div>
        <p className="notification-description">
          {getNotificationDescription(notification)}
        </p>

        {/* Budget invite actions */}
        {isBudgetInvite && !isActioned && (
          <div className="invite-actions">
            {isLoading ? (
              <div className="invite-actions-loading">
                <IonSpinner name="dots" />
              </div>
            ) : (
              <>
                <div className="invite-actions-primary">
                  <IonButton
                    size="small"
                    fill="solid"
                    color="success"
                    onClick={handleAccept}
                  >
                    Accept
                  </IonButton>
                  <IonButton
                    size="small"
                    fill="outline"
                    color="medium"
                    onClick={handleDecline}
                  >
                    Decline
                  </IonButton>
                </div>
                <button
                  className="invite-actions-block"
                  onClick={handleDeclineAndBlock}
                  type="button"
                >
                  <Icon ionIcon={banOutline} />
                  <span>Decline &amp; block user</span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Show actioned status for budget invites */}
        {isBudgetInvite && isActioned && (
          <div
            className={`notification-actioned ${
              notification.responseAction === 'accepted'
                ? 'accepted'
                : notification.responseAction === 'declined' ||
                    notification.responseAction === 'declined_blocked'
                  ? 'declined'
                  : ''
            }`}
          >
            <Icon
              ionIcon={
                notification.responseAction === 'declined_blocked'
                  ? banOutline
                  : checkmarkDoneOutline
              }
            />
            <span>
              {notification.responseAction === 'accepted' && 'Accepted'}
              {notification.responseAction === 'declined' && 'Declined'}
              {notification.responseAction === 'declined_blocked' &&
                'Declined & blocked user'}
              {!notification.responseAction && 'Responded'}
            </span>
          </div>
        )}

        {/* App update action */}
        {isAppUpdate && (
          <div className="app-update-actions">
            <IonButton
              size="small"
              fill="solid"
              color="primary"
              onClick={handleApplyUpdate}
              disabled={isLoading}
            >
              {isLoading ? (
                <IonSpinner name="dots" />
              ) : (
                <>
                  <Icon ionIcon={refreshOutline} className="update-icon" />
                  Update Now
                </>
              )}
            </IonButton>
          </div>
        )}
      </IonLabel>
    </IonItem>
  );
};

export default NotificationItem;
