/**
 * NotificationItem - Shared component for displaying a single notification
 *
 * Used by both NotificationPanel (popover) and NotificationsPage (full page)
 */

import {
  IonItem,
  IonIcon,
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
  trashOutline,
  shieldOutline,
  colorPaletteOutline,
  brushOutline,
  megaphoneOutline,
  checkmarkDoneOutline,
  timeOutline,
  banOutline,
  refreshOutline,
} from 'ionicons/icons';
import { useState, useCallback } from 'react';
import { formatDistanceToNow, parseISO } from 'date-fns';
import type {
  Notification,
  NotificationType,
  BudgetInviteData,
  AppUpdateData,
} from '@my-eb-app/shared/schemas';
import { applyUpdate } from '@/core/utils/VersionUtils';
import { UGCConsentModal } from '@/core/components/UGCConsentModal/UGCConsentModal';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';

/**
 * Get icon for notification type
 */
export function getNotificationIcon(type: NotificationType, isRead: boolean): string {
  if (type === 'budget_invite') return personAddOutline;
  if (type === 'budget_updated') return pencilOutline;
  if (type === 'access_changed') return shieldOutline;
  if (type === 'access_revoked') return personRemoveOutline;
  if (type === 'budget_deleted') return trashOutline;
  if (type === 'theme_published') return colorPaletteOutline;
  if (type === 'icon_set_published') return brushOutline;
  if (type === 'system') return megaphoneOutline;
  if (type === 'app_update') return refreshOutline;
  return isRead ? mailOpenOutline : mailOutline;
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
    case 'theme_published':
      return `New Theme Available`;
    case 'icon_set_published':
      return `New Icon Set Available`;
    case 'system':
      return (data.title as string) || 'System Notification';
    case 'app_update':
      return `App Update Available`;
    default:
      return 'Notification';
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
    default:
      return '';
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
    blockUser?: boolean
  ) => Promise<void>;
  onMarkAsRead: (notificationId: string) => void;
}

const NotificationItem: React.FC<NotificationItemProps> = ({
  notification,
  onRespond,
  onMarkAsRead,
}) => {
  const [isLoading, setIsLoading] = useState(false);
  const [showUGCConsent, setShowUGCConsent] = useState(false);
  const [pendingAccept, setPendingAccept] = useState(false);
  const isRead = !!notification.readAt;
  const isActioned = !!notification.actionedAt;
  const isBudgetInvite = notification.type === 'budget_invite';
  const isAppUpdate = notification.type === 'app_update';
  const data = notification.data as BudgetInviteData;

  // Handle UGC consent accepted - proceed with invite acceptance
  const handleUGCConsentAccepted = useCallback(async () => {
    setShowUGCConsent(false);
    if (pendingAccept && data.inviteId) {
      setIsLoading(true);
      try {
        await onRespond(notification.id, data.inviteId, 'accept');
      } finally {
        setIsLoading(false);
        setPendingAccept(false);
      }
    }
  }, [pendingAccept, data.inviteId, notification.id, onRespond]);

  // Handle UGC consent dismissed - cancel pending accept
  const handleUGCConsentDismissed = useCallback(() => {
    setShowUGCConsent(false);
    setPendingAccept(false);
  }, []);

  const handleAccept = async () => {
    if (!data.inviteId) return;

    // Check UGC consent before accepting (shared budgets are UGC)
    setIsLoading(true);
    try {
      const hasConsent = await ugcConsentApi.checkConsent();
      if (!hasConsent) {
        // Show UGC consent modal, set pending accept flag
        setPendingAccept(true);
        setShowUGCConsent(true);
        setIsLoading(false);
        return;
      }
      // User has consent, proceed with accept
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
    // Just reload - no need to dismiss in database
    // After reload, frontend will have new version and filter out stale notifications
    applyUpdate();
  };

  const createdDate = parseTimestamp(notification.createdAt);
  const isValidDate = createdDate instanceof Date && !isNaN(createdDate.getTime());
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
      <IonIcon
        icon={getNotificationIcon(notification.type, isRead)}
        slot="start"
        className="notification-icon"
      />
      <IonLabel className="notification-content">
        <div className="notification-header">
          <h3 className="notification-title">
            {getNotificationTitle(notification)}
          </h3>
          <IonNote className="notification-time">
            <IonIcon icon={timeOutline} />
            {timeAgo}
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
                  <IonIcon icon={banOutline} />
                  <span>Decline &amp; block user</span>
                </button>
              </>
            )}
          </div>
        )}

        {/* Show actioned status for budget invites */}
        {isBudgetInvite && isActioned && (
          <div className="notification-actioned">
            <IonIcon icon={checkmarkDoneOutline} />
            <span>Responded</span>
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
                  <IonIcon icon={refreshOutline} className="update-icon" />
                  Update Now
                </>
              )}
            </IonButton>
          </div>
        )}
      </IonLabel>

      {/* UGC Consent Modal - shown once per user for Google Play compliance */}
      {showUGCConsent && (
        <UGCConsentModal
          isOpen={showUGCConsent}
          onAccept={handleUGCConsentAccepted}
          onDismiss={handleUGCConsentDismissed}
        />
      )}
    </IonItem>
  );
};

export default NotificationItem;
