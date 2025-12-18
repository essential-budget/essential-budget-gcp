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
  IonIcon,
  IonLabel,
  IonButton,
  IonSpinner,
  IonItemDivider,
} from '@ionic/react';
import {
  mailOpenOutline,
  checkmarkDoneOutline,
} from 'ionicons/icons';
import { useNotifications } from '../contexts/NotificationContext';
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
    dismissAppUpdate,
  } = useNotifications();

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

  const handleApplyUpdate = async (appUpdateId: string) => {
    await dismissAppUpdate(appUpdateId);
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
            <h3>No notifications</h3>
            <p>You're all caught up! New notifications will appear here.</p>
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
    </IonPage>
  );
};

export default NotificationsPage;
