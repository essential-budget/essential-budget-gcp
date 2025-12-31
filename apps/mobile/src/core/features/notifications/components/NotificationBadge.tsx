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
