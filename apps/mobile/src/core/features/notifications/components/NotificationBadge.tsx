/**
 * NotificationBadge - Animated badge showing unread notification count
 *
 * Features:
 * - Shows unread count (max 99+)
 * - Animates when new notification arrives
 * - Bell icon button that opens notification panel
 */

import { IonButton, IonIcon } from '@ionic/react';
import { notificationsOutline } from 'ionicons/icons';
import { useNotifications } from '../contexts/NotificationContext';
import './NotificationBadge.scss';

/**
 * Trigger ID for the notification panel popover
 * Must match the triggerId prop passed to NotificationPanel
 */
export const NOTIFICATION_TRIGGER_ID = 'notification-badge-trigger';

interface NotificationBadgeProps {
  /**
   * Optional class name for styling
   */
  className?: string;
}

const NotificationBadge: React.FC<NotificationBadgeProps> = ({ className }) => {
  const { unreadCount, shouldAnimateBadge, openPanel, clearBadgeAnimation } =
    useNotifications();

  const handleClick = () => {
    clearBadgeAnimation();
    openPanel();
  };

  const displayCount = unreadCount > 99 ? '99+' : unreadCount.toString();

  return (
    <div className={`notification-badge-container ${className ?? ''}`}>
      <IonButton
        id={NOTIFICATION_TRIGGER_ID}
        fill="clear"
        onClick={handleClick}
        aria-label="Notifications"
        title="Notifications"
        className="notification-button"
      >
        <IonIcon slot="icon-only" icon={notificationsOutline} />
      </IonButton>
      {unreadCount > 0 && (
        <span
          className={`notification-count ${shouldAnimateBadge ? 'animate' : ''}`}
          onAnimationEnd={clearBadgeAnimation}
        >
          {displayCount}
        </span>
      )}
    </div>
  );
};

export default NotificationBadge;
