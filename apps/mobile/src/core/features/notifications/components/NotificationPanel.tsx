/**
 * NotificationPanel - Slide-out panel showing notifications
 *
 * Features:
 * - Lists all notifications (budget invites, updates, etc.)
 * - Accept/Decline/Block actions for budget invites
 * - Mark as read on interaction
 * - Visual distinction for unread notifications
 */

import {
  IonContent,
  IonList,
  IonItem,
  IonIcon,
  IonLabel,
  IonNote,
  IonButton,
  IonSpinner,
  IonItemDivider,
  IonPopover,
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
import { useState, useRef } from 'react';
import { useNotifications } from '../contexts/NotificationContext';
import { formatDistanceToNow, parseISO } from 'date-fns';
import type {
  Notification,
  NotificationType,
  BudgetInviteData,
  AppUpdateData,
} from '@my-eb-app/shared/schemas';
import { applyUpdate } from '@/core/utils/VersionUtils';
import './NotificationPanel.scss';

interface NotificationPanelProps {
  /**
   * ID of the trigger element (for positioning)
   */
  triggerId: string;
}

/**
 * Get icon for notification type
 */
function getNotificationIcon(type: NotificationType, isRead: boolean): string {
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
function getNotificationTitle(notification: Notification): string {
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
function getNotificationDescription(notification: Notification): string {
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
 * Single notification item component
 */
const NotificationItem: React.FC<{
  notification: Notification;
  onRespond: (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean
  ) => Promise<void>;
  onMarkAsRead: (notificationId: string) => void;
  onApplyUpdate: (appUpdateId: string) => Promise<void>;
}> = ({ notification, onRespond, onMarkAsRead, onApplyUpdate }) => {
  const [isLoading, setIsLoading] = useState(false);
  const isRead = !!notification.readAt;
  const isActioned = !!notification.actionedAt;
  const isBudgetInvite = notification.type === 'budget_invite';
  const isAppUpdate = notification.type === 'app_update';
  const data = notification.data as BudgetInviteData;

  const handleAccept = async () => {
    if (!data.inviteId) return;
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

  // Parse ISO timestamp ensuring UTC interpretation
  // Backend sends ISO strings with Z suffix (UTC), but if missing, treat as UTC anyway
  // This fixes timezone issues where timestamps without Z are interpreted as local time
  const parseTimestamp = (timestamp: string | undefined | null): Date => {
    if (!timestamp) {
      return new Date(); // Fallback to now if no timestamp
    }
    // If timestamp already has timezone info (Z or +/-offset), parse directly
    if (/[Z+-]\d{0,4}$/.test(timestamp)) {
      return parseISO(timestamp);
    }
    // Otherwise, append Z to ensure UTC interpretation
    return parseISO(`${timestamp}Z`);
  };

  const createdDate = parseTimestamp(notification.createdAt);
  // Handle invalid dates gracefully
  const isValidDate = createdDate instanceof Date && !isNaN(createdDate.getTime());
  const timeAgo = isValidDate
    ? formatDistanceToNow(createdDate, { addSuffix: true })
    : 'Just now';

  // Check if item is actionable (not budget invite or app update)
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
              onClick={() => onApplyUpdate(notification.id)}
              disabled={isLoading}
            >
              {isLoading ? (
                <IonSpinner name="dots" />
              ) : (
                <>
                  <IonIcon slot="start" icon={refreshOutline} />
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

const NotificationPanel: React.FC<NotificationPanelProps> = ({ triggerId }) => {
  const {
    notifications,
    unreadCount,
    isPanelOpen,
    isLoading,
    closePanel,
    markAsRead,
    markAllAsRead,
    respondToInvite,
    dismissAppUpdate,
  } = useNotifications();

  // eslint-disable-next-line no-undef
  const popoverRef = useRef<HTMLIonPopoverElement>(null);

  const handleMarkAsRead = (notificationId: string) => {
    markAsRead([notificationId]);
  };

  const handleRespond = async (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean
  ) => {
    await respondToInvite(notificationId, inviteId, action, blockUser);
  };

  /**
   * Handle clicking "Update Now" on an app update notification
   * Dismisses the notification first, then reloads to apply the update
   */
  const handleApplyUpdate = async (appUpdateId: string) => {
    try {
      // Dismiss first so if the reload fails, user won't be stuck
      await dismissAppUpdate(appUpdateId);
    } catch {
      // Even if dismiss fails, we should still reload
      console.warn('[NotificationPanel] Failed to dismiss app update, reloading anyway');
    }
    // Reload to apply the update
    applyUpdate();
  };

  const handleMarkAllAsRead = () => {
    markAllAsRead();
  };

  const handleDismiss = () => {
    closePanel();
  };

  return (
    <IonPopover
      ref={popoverRef}
      className="notification-panel-popover"
      trigger={triggerId}
      isOpen={isPanelOpen}
      onDidDismiss={handleDismiss}
      showBackdrop={true}
      side="bottom"
      alignment="end"
    >
      <IonContent className="notification-panel-content">
        {/* Header */}
        <div className="notification-panel-header">
          <h2>Notifications</h2>
          {unreadCount > 0 && (
            <IonButton
              fill="clear"
              size="small"
              onClick={handleMarkAllAsRead}
              className="mark-all-read-button"
            >
              <IonIcon slot="start" icon={checkmarkDoneOutline} />
              Mark all read
            </IonButton>
          )}
        </div>

        {/* Loading state */}
        {isLoading && notifications.length === 0 && (
          <div className="notification-loading">
            <IonSpinner name="dots" />
            <p>Loading notifications...</p>
          </div>
        )}

        {/* Empty state */}
        {!isLoading && notifications.length === 0 && (
          <div className="notification-empty">
            <IonIcon icon={mailOpenOutline} />
            <p>No notifications yet</p>
          </div>
        )}

        {/* Notification list */}
        {notifications.length > 0 && (
          <IonList className="notification-list">
            {/* Unread notifications */}
            {notifications.filter((n) => !n.readAt).length > 0 && (
              <>
                <IonItemDivider sticky>
                  <IonLabel>Unread ({unreadCount})</IonLabel>
                </IonItemDivider>
                {notifications
                  .filter((n) => !n.readAt)
                  .map((notification) => (
                    <NotificationItem
                      key={notification.id}
                      notification={notification}
                      onRespond={handleRespond}
                      onMarkAsRead={handleMarkAsRead}
                      onApplyUpdate={handleApplyUpdate}
                    />
                  ))}
              </>
            )}

            {/* Read notifications */}
            {notifications.filter((n) => !!n.readAt).length > 0 && (
              <>
                <IonItemDivider sticky>
                  <IonLabel>Earlier</IonLabel>
                </IonItemDivider>
                {notifications
                  .filter((n) => !!n.readAt)
                  .map((notification) => (
                    <NotificationItem
                      key={notification.id}
                      notification={notification}
                      onRespond={handleRespond}
                      onMarkAsRead={handleMarkAsRead}
                      onApplyUpdate={handleApplyUpdate}
                    />
                  ))}
              </>
            )}
          </IonList>
        )}
      </IonContent>
    </IonPopover>
  );
};

export default NotificationPanel;
