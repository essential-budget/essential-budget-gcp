/**
 * NotificationPanel - Slide-out panel showing notifications
 *
 * Features:
 * - Lists all notifications (budget invites, updates, etc.)
 * - Accept/Decline/Block actions for budget invites
 * - Mark as read on interaction
 * - Visual distinction for unread notifications
 * - Link to full notifications page
 */

import {
  IonContent,
  IonList,
  IonIcon,
  IonLabel,
  IonButton,
  IonSpinner,
  IonItemDivider,
  IonPopover,
  useIonRouter,
} from '@ionic/react';
import {
  mailOpenOutline,
  checkmarkDoneOutline,
  expandOutline,
  checkmarkCircleOutline,
  closeCircleOutline,
} from 'ionicons/icons';
import { useRef } from 'react';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import { ROUTES } from '@/core/features/app/Routes';
import NotificationItem from './NotificationItem';
import './NotificationPanel.scss';

interface NotificationPanelProps {
  /**
   * ID of the trigger element (for positioning)
   */
  triggerId: string;
}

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
  } = useNotifications();

  const {
    pendingInvites,
    isBulkLoading,
    handleAcceptAll,
    handleDeclineAll,
  } = useBulkInviteActions();

  const ionRouter = useIonRouter();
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

  const handleMarkAllAsRead = () => {
    markAllAsRead();
  };

  const handleDismiss = () => {
    closePanel();
  };

  const handleExpandToPage = () => {
    closePanel();
    ionRouter.push(ROUTES.USER_NOTIFICATIONS, 'forward', 'push');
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
          <div className="header-actions">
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
            <IonButton
              fill="clear"
              size="small"
              onClick={handleExpandToPage}
              className="expand-button"
              title="Open in full page"
            >
              <IonIcon slot="icon-only" icon={expandOutline} />
            </IonButton>
          </div>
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

        {/* Bulk invite actions */}
        {pendingInvites.length >= 2 && !isBulkLoading && (
          <div className="bulk-invite-actions">
            <IonButton
              fill="solid"
              size="small"
              color="success"
              onClick={handleAcceptAll}
            >
              <IonIcon slot="start" icon={checkmarkCircleOutline} />
              Accept All ({pendingInvites.length})
            </IonButton>
            <IonButton
              fill="outline"
              size="small"
              color="medium"
              onClick={handleDeclineAll}
            >
              <IonIcon slot="start" icon={closeCircleOutline} />
              Decline All
            </IonButton>
          </div>
        )}

        {isBulkLoading && (
          <div className="bulk-loading">
            <IonSpinner name="dots" />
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
