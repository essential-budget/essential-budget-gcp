/**
 * NotificationPanel - Dialog showing notifications
 *
 * Features:
 * - Lists all notifications (budget invites, updates, etc.)
 * - Accept/Decline/Block actions for budget invites
 * - Mark as read on interaction
 * - Visual distinction for unread notifications
 * - Link to full notifications page
 */

import {
  IonList,
  IonLabel,
  IonButton,
  IonSpinner,
  IonItemDivider,
  useIonRouter,
} from '@ionic/react';
import {
  mailOpenOutline,
  checkmarkDoneOutline,
  checkmarkCircleOutline,
  closeCircleOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import { ROUTES } from '@/core/features/app/Routes';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import NotificationItem from './NotificationItem';
import './NotificationPanel.scss';

const NotificationPanel: React.FC = () => {
  const {
    notifications,
    unreadCount,
    isPanelOpen,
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
    <StandardModalLayout
      isOpen={isPanelOpen}
      onClose={handleDismiss}
      onExpand={handleExpandToPage}
      title="Notifications"
      className="notification-panel-modal"
    >
      <div className="notification-panel-content">
        {/* Loading state - shown only when notifications haven't loaded yet */}
        {notifications === null && (
          <div className="notification-loading">
            <IonSpinner name="dots" />
            <p>Loading notifications...</p>
          </div>
        )}

        {/* Empty state */}
        {notifications !== null && notifications.length === 0 && (
          <div className="notification-empty">
            <Icon ionIcon={mailOpenOutline} />
            <p>No notifications yet</p>
          </div>
        )}

        {/* Mark all read button */}
        {unreadCount > 0 && (
          <div className="mark-all-read-container">
            <IonButton
              fill="clear"
              size="small"
              onClick={handleMarkAllAsRead}
              className="mark-all-read-button"
            >
              <Icon slot="start" ionIcon={checkmarkDoneOutline} />
              Mark all read
            </IonButton>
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
              <Icon slot="start" ionIcon={checkmarkCircleOutline} />
              Accept All ({pendingInvites.length})
            </IonButton>
            <IonButton
              fill="outline"
              size="small"
              color="medium"
              onClick={handleDeclineAll}
            >
              <Icon slot="start" ionIcon={closeCircleOutline} />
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
        {notifications && notifications.length > 0 && (
          <IonList className="notification-list" inset={true}>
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
      </div>
    </StandardModalLayout>
  );
};

export default NotificationPanel;
