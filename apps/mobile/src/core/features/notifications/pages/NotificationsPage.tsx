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
  checkmarkDoneOutline,
  checkmarkCircleOutline,
  closeCircleOutline,
  settingsOutline,
} from 'ionicons/icons';
import { useState } from 'react';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import NotificationItem from '../components/NotificationItem';
import NotificationSettingsModal from '../components/NotificationSettingsModal';
import BillReminderDiscoveryCard from '../components/BillReminderDiscoveryCard';
import './NotificationsPage.scss';

const NotificationsPage: React.FC = () => {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    respondToInvite,
  } = useNotifications();

  const { pendingInvites, isBulkLoading, handleAcceptAll, handleDeclineAll } =
    useBulkInviteActions();

  const handleMarkAsRead = (notificationId: string) => {
    markAsRead([notificationId]);
  };

  const handleRespond = async (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean,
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
            {unreadCount > 0 && (
              <span className="unread-count">{unreadCount} unread</span>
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
          <IonButton
            fill="clear"
            size="small"
            onClick={() => setIsSettingsOpen(true)}
            className="notification-settings-button"
            aria-label="Notification settings"
          >
            <Icon ionIcon={settingsOutline} slot="icon-only" />
          </IonButton>
        </div>

        <NotificationSettingsModal
          isOpen={isSettingsOpen}
          onClose={() => setIsSettingsOpen(false)}
        />

        <BillReminderDiscoveryCard
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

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
              <Icon
                ionIcon={checkmarkCircleOutline}
                slot="start"
                color="var(--ion-color-success-contrast)"
              />
              Accept All ({pendingInvites.length})
            </IonButton>
            <IonButton
              fill="outline"
              size="small"
              color="medium"
              onClick={handleDeclineAll}
            >
              <Icon
                ionIcon={closeCircleOutline}
                slot="start"
                color="var(--ion-color-medium)"
              />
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
