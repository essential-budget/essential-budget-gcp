/**
 * NotificationBadge - Animated badge showing unread notification count
 *
 * Features:
 * - Shows unread count (max 99+)
 * - Animates when new notification arrives
 * - Bell icon button that opens notification panel
 */

import { notificationsOutline } from 'ionicons/icons';
import { IconButton } from '@/core/components/IconButton';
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

  return (
    <IconButton
      id={NOTIFICATION_TRIGGER_ID}
      ionIcon={notificationsOutline}
      onClick={handleClick}
      ariaLabel="Notifications"
      className={`${className ?? ''} ${shouldAnimateBadge ? 'notification-ring' : ''}`}
      onAnimationEnd={clearBadgeAnimation}
      badgeCount={unreadCount}
      badgeImportance="high"
    />
  );
};

export default NotificationBadge;
