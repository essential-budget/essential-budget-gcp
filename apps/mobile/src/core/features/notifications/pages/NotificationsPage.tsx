/**
 * NotificationsPage - Full page view for notifications
 *
 * Displays all notifications with the same functionality as NotificationPanel
 * but in a dedicated page with proper navigation and back button.
 */

import {
  IonContent,
  IonPage,
  IonList,
  IonLabel,
  IonButton,
  IonSpinner,
  IonItemDivider,
} from '@ionic/react';
import { Icon } from '@/core/components/Icon';
import {
  mailOpenOutline,
  checkmarkDoneOutline,
  checkmarkCircleOutline,
  closeCircleOutline,
} from 'ionicons/icons';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import NotificationItem from '../components/NotificationItem';
import './NotificationsPage.scss';

const NotificationsPage: React.FC = () => {
  const {
    notifications,
    unreadCount,
    isLoading,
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

  return (
    <IonPage>
      <AppHeader featureName="Notifications" />
      <IonContent className="notifications-page-content">
        {/* Header with actions */}
        <div className="notifications-page-header">
          <div className="header-info">
            {unreadCount > 0 ? (
              <span className="unread-count">{unreadCount} unread</span>
            ) : (
              <span className="all-read">All caught up</span>
            )}
          </div>
          {unreadCount > 0 && (
            <IonButton
              fill="clear"
              size="small"
              onClick={handleMarkAllAsRead}
              className="mark-all-read-button"
            >
              <Icon ionIcon={checkmarkDoneOutline} slot="start" />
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
            <Icon ionIcon={mailOpenOutline} />
            <h3>No notifications</h3>
            <p>You're all caught up! New notifications will appear here.</p>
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
              <Icon ionIcon={checkmarkCircleOutline} slot="start" color="var(--ion-color-success-contrast)" />
              Accept All ({pendingInvites.length})
            </IonButton>
            <IonButton
              fill="outline"
              size="small"
              color="medium"
              onClick={handleDeclineAll}
            >
              <Icon ionIcon={closeCircleOutline} slot="start" color="var(--ion-color-medium)" />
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
    </IonPage>
  );
};

export default NotificationsPage;
