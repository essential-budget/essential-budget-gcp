/**
 * NotificationListItem - a compact, selectable row for the desktop two-pane
 * Notifications page. The full content (bill breakdown, actions) renders in the
 * detail pane, so this row stays terse: icon, title, a two-line description
 * preview, an unread dot, and a relative timestamp.
 */

import { IonItem, IonLabel, IonNote } from '@ionic/react';
import { formatDistanceToNow } from 'date-fns';
import { Icon } from '@/core/components/Icon';
import type { Notification } from '@my-eb-app/shared/schemas';
import {
  getNotificationIcon,
  getNotificationTitle,
  getNotificationDescription,
  parseTimestamp,
} from '../utils/notificationPresentation';

interface NotificationListItemProps {
  notification: Notification;
  isSelected: boolean;
  onSelect: (notificationId: string) => void;
}

const NotificationListItem: React.FC<NotificationListItemProps> = ({
  notification,
  isSelected,
  onSelect,
}) => {
  const isRead = !!notification.readAt;
  const createdDate = parseTimestamp(notification.createdAt);
  const timeAgo = !isNaN(createdDate.getTime())
    ? formatDistanceToNow(createdDate, { addSuffix: true })
    : 'Just now';

  return (
    <IonItem
      className={`notification-list-item ${isRead ? 'read' : 'unread'}${
        isSelected ? ' selected' : ''
      }`}
      lines="none"
      button
      detail={false}
      onClick={() => onSelect(notification.id)}
    >
      <Icon
        {...getNotificationIcon(notification.type, isRead)}
        slot="start"
        className="notification-list-item-icon"
      />
      <IonLabel className="notification-list-item-content">
        <div className="notification-list-item-header">
          {!isRead && (
            <span
              className="notification-list-item-dot"
              aria-label="Unread"
              role="img"
            />
          )}
          <h3 className="notification-list-item-title">
            {getNotificationTitle(notification)}
          </h3>
          <IonNote className="notification-list-item-time">{timeAgo}</IonNote>
        </div>
        <p className="notification-list-item-desc">
          {getNotificationDescription(notification)}
        </p>
      </IonLabel>
    </IonItem>
  );
};

export default NotificationListItem;
