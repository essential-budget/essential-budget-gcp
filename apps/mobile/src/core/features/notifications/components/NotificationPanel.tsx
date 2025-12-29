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
  IonLabel,
  IonButton,
  IonSpinner,
  IonItemDivider,
  IonPopover,
  IonModal,
  useIonRouter,
} from '@ionic/react';
import {
  mailOpenOutline,
  checkmarkDoneOutline,
  expandOutline,
  checkmarkCircleOutline,
  closeCircleOutline,
  close,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useRef, useState, useEffect } from 'react';
import { useNotifications } from '../contexts/NotificationContext';
import { useBulkInviteActions } from '../hooks/useBulkInviteActions';
import { ROUTES } from '@/core/features/app/Routes';
import { EBToolbar } from '@/core/components/EBToolbar';
import { IconButton } from '@/core/components/IconButton';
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

  // Track screen size for panel type (popover vs modal)
  const [isMobile, setIsMobile] = useState(
    typeof window !== 'undefined' && window.innerWidth < 768
  );

  useEffect(() => {
    const handleResize = () => {
      const mobile = window.innerWidth < 768;
      setIsMobile((prev) => {
        if (prev === mobile) return prev;
        // Close popover on resize to mobile
        if (mobile) {
          popoverRef.current?.dismiss();
        }
        return mobile;
      });
    };
    // Debounce resize handler
    let rafId: number;
    const debouncedResize = () => {
      cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(handleResize);
    };
    window.addEventListener('resize', debouncedResize);
    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', debouncedResize);
    };
  }, []);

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

  // Close button for mobile modal toolbar
  const modalCloseButton = (
    <IconButton ionIcon={close} onClick={handleDismiss} ariaLabel="Close" />
  );

  // Shared notification content (used in both popover and modal)
  const notificationContent = (
    <IonContent className="notification-panel-content">
      {/* Header - only shown in popover (modal has toolbar) */}
      {!isMobile && (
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
                <Icon slot="start" ionIcon={checkmarkDoneOutline} />
                Mark all read
              </IonButton>
            )}
            <IconButton
              ionIcon={expandOutline}
              onClick={handleExpandToPage}
              ariaLabel="Open in full page"
              title="Open in full page"
            />
          </div>
        </div>
      )}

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
          <p>No notifications yet</p>
        </div>
      )}

      {/* Mark all read button - mobile only (in content area) */}
      {isMobile && unreadCount > 0 && (
        <div className="mobile-mark-all-read">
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
  );

  return (
    <>
      {/* Desktop: Popover (only rendered on desktop to prevent trigger conflicts) */}
      {!isMobile && (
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
          {notificationContent}
        </IonPopover>
      )}

      {/* Mobile: Full-screen modal */}
      <IonModal
        isOpen={isPanelOpen && isMobile}
        onDidDismiss={handleDismiss}
        className="notification-panel-modal"
      >
        <EBToolbar title="Notifications" titleAlign="left" rightContent={modalCloseButton} />
        {notificationContent}
      </IonModal>
    </>
  );
};

export default NotificationPanel;
