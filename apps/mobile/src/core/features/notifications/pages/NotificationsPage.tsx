/**
 * NotificationsPage - Full page view for notifications
 *
 * Narrow viewports get a single-column list of inline-expandable
 * NotificationItems (the same experience as the bell dialog). Wide viewports
 * get a two-pane master/detail layout: a compact selectable list on the left
 * and the selected notification's full content on the right, which finally
 * makes proper use of desktop width for content like the bill-due digest.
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
} from 'ionicons/icons';
import { useEffect, useState } from 'react';
import type { Notification } from '@my-eb-app/shared/schemas';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import { useResponsiveBreakpoint } from '@/core/hooks/useResponsiveBreakpoint';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import NotificationItem from '../components/NotificationItem';
import NotificationListItem from '../components/NotificationListItem';
import NotificationDetail from '../components/NotificationDetail';
import NotificationSettingsModal from '../components/NotificationSettingsModal';
import BillReminderDiscoveryCard from '../components/BillReminderDiscoveryCard';
import './NotificationsPage.scss';

// Below this width the page is a single inline-expandable column; at or above
// it the master/detail split takes over. ~960px at a 16px root font, scaling
// with the user's font size like the app's other em-based breakpoints.
const SPLIT_BREAKPOINT_EM = 60;

const NotificationsPage: React.FC = () => {
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const isCompact = useResponsiveBreakpoint(SPLIT_BREAKPOINT_EM);
  const {
    notifications,
    unreadCount,
    markAsRead,
    markAllAsRead,
    respondToInvite,
  } = useNotifications();

  const { pendingInvites, isBulkLoading, handleAcceptAll, handleDeclineAll } =
    useBulkInviteActions();

  const hasNotifications = !!notifications && notifications.length > 0;
  const showSplit = !isCompact && hasNotifications;

  // In the two-pane layout keep a valid selection: default to the first
  // notification and recover if the selected one is filtered out (e.g. deleted).
  useEffect(() => {
    if (!showSplit || !notifications) return;
    const stillExists = notifications.some((n) => n.id === selectedId);
    if (!stillExists) {
      setSelectedId(notifications[0].id);
    }
  }, [showSplit, notifications, selectedId]);

  const handleMarkAsRead = (notificationId: string) => {
    markAsRead([notificationId]);
  };

  const handleSelect = (notificationId: string) => {
    setSelectedId(notificationId);
    const target = notifications?.find((n) => n.id === notificationId);
    // The app-update row stays unread until the update is applied (D-008):
    // its read state is synthesized server-side, so marking it here would
    // only flicker read until the next refetch.
    if (target && !target.readAt && target.type !== 'app_update') {
      markAsRead([notificationId]);
    }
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

  const unread = notifications?.filter((n) => !n.readAt) ?? [];
  const earlier = notifications?.filter((n) => !!n.readAt) ?? [];
  // Fall back to the first notification if the selection hasn't reconciled yet
  // (the effect above catches up on the next tick) so the detail pane never
  // flashes its empty placeholder while the list is non-empty.
  const selected =
    notifications?.find((n) => n.id === selectedId) ??
    notifications?.[0] ??
    null;

  // Shared Unread/Earlier section structure; the per-row renderer differs
  // between the single-column list and the split's left pane.
  const renderSections = (renderItem: (n: Notification) => React.ReactNode) => (
    <>
      {unread.length > 0 && (
        <>
          <IonItemDivider sticky>
            <IonLabel>Unread ({unreadCount})</IonLabel>
          </IonItemDivider>
          {unread.map(renderItem)}
        </>
      )}
      {earlier.length > 0 && (
        <>
          <IonItemDivider sticky>
            <IonLabel>Earlier</IonLabel>
          </IonItemDivider>
          {earlier.map(renderItem)}
        </>
      )}
    </>
  );

  return (
    <IonPage>
      <AppHeader featureName="Notifications" />
      <IonContent className="notifications-page-content">
        {/* Constrain content to a centered column so it never sprawls edge to
            edge on desktop: a reading column when single-column, a wider cap
            for the two-pane split. */}
        <div
          className={`notifications-shell ${showSplit ? 'is-split' : 'is-single'}`}
        >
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
          </div>

          {/* Settings live on the Settings page (Notifications card); this
            modal mount serves the discovery card's shortcut only. */}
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

          {/* Two-pane master/detail on wide viewports */}
          {showSplit && (
            <div className="notifications-split">
              <div className="notifications-list-pane">
                <IonList className="notification-list">
                  {renderSections((notification) => (
                    <NotificationListItem
                      key={notification.id}
                      notification={notification}
                      isSelected={notification.id === selectedId}
                      onSelect={handleSelect}
                    />
                  ))}
                </IonList>
              </div>
              <div className="notifications-detail-pane">
                <NotificationDetail
                  notification={selected}
                  onRespond={handleRespond}
                />
              </div>
            </div>
          )}

          {/* Single-column inline list on narrow viewports */}
          {hasNotifications && !showSplit && (
            <IonList className="notification-list notification-list--single">
              {renderSections((notification) => (
                <NotificationItem
                  key={notification.id}
                  notification={notification}
                  onRespond={handleRespond}
                  onMarkAsRead={handleMarkAsRead}
                />
              ))}
            </IonList>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default NotificationsPage;
