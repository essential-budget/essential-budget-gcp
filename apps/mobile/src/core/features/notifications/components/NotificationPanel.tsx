/**
 * NotificationPanel - Dialog showing notifications
 *
 * Features:
 * - Lists all notifications (budget invites, updates, etc.)
 * - Accept/Decline/Block actions for budget invites
 * - Mark as read on interaction
 * - Visual distinction for unread notifications
 * - Link to full notifications page
 * - A third "Errors (n)" section: the in-app error log (the error toasts this
 *   user saw this session), each row opening a detail dialog. Rendered only
 *   when the log is non-empty, so with an empty log the dialog is exactly
 *   what it was before the log existed. The bell badge never counts errors.
 *   Design: docs/core-platform/features/error-log/client-log.md.
 */

import { useEffect, useState } from 'react';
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
import { useErrorLog } from '@/core/features/error-logging/hooks/useErrorLog';
import type { ErrorLogEntry } from '@/core/features/error-logging/store/errorLog.store';
import ErrorLogItem from '@/core/features/error-logging/components/ErrorLogItem';
import ErrorLogDetailModal from '@/core/features/error-logging/components/ErrorLogDetailModal';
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

  const { pendingInvites, isBulkLoading, handleAcceptAll, handleDeclineAll } =
    useBulkInviteActions();

  const errors = useErrorLog();
  // The selected entry is PINNED as an object when its row is tapped, not
  // looked up by id on every render: the log is bounded, so a new danger
  // toast (the failure toast of a failed report included) can evict the entry
  // being viewed, and a lookup would close the dialog and drop the typed note.
  // The dialog reads the live entry itself for `reportedAt`.
  const [selectedError, setSelectedError] = useState<ErrorLogEntry | null>(
    null,
  );

  // Closing the panel (close button, expand, backdrop) drops the selection,
  // so reopening never resurrects a stale detail dialog.
  useEffect(() => {
    if (!isPanelOpen) setSelectedError(null);
  }, [isPanelOpen]);

  // A CLEARED log (sign-out, account switch) still closes the dialog: an
  // eviction leaves the log full, a clear empties it, and no entry of a
  // previous user may stay on screen.
  useEffect(() => {
    if (errors.length === 0) setSelectedError(null);
  }, [errors]);

  const hasNotifications = notifications !== null && notifications.length > 0;
  const hasErrors = errors.length > 0;

  const ionRouter = useIonRouter();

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

  const handleDismiss = () => {
    closePanel();
  };

  const handleExpandToPage = () => {
    closePanel();
    ionRouter.push(ROUTES.USER_NOTIFICATIONS, 'forward', 'push');
  };

  return (
    <>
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

          {/* Empty state: only when there are no notifications AND no errors */}
          {notifications !== null &&
            notifications.length === 0 &&
            !hasErrors && (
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

          {/* Notification list (and the error log section) */}
          {(hasNotifications || hasErrors) && (
            <IonList className="notification-list" inset={true}>
              {/* Unread notifications */}
              {hasNotifications &&
                notifications.filter((n) => !n.readAt).length > 0 && (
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
              {hasNotifications &&
                notifications.filter((n) => !!n.readAt).length > 0 && (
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
              {/* The in-app error log: the error toasts this user saw this session */}
              {hasErrors && (
                <>
                  <IonItemDivider sticky>
                    <IonLabel>Errors ({errors.length})</IonLabel>
                  </IonItemDivider>
                  {errors.map((entry) => (
                    <ErrorLogItem
                      key={entry.id}
                      entry={entry}
                      onOpen={setSelectedError}
                    />
                  ))}
                </>
              )}
            </IonList>
          )}
        </div>
      </StandardModalLayout>

      {/* Error detail dialog, stacked over the panel, showing the pinned entry */}
      <ErrorLogDetailModal
        isOpen={selectedError !== null}
        onClose={() => setSelectedError(null)}
        entry={selectedError}
      />
    </>
  );
};

export default NotificationPanel;
