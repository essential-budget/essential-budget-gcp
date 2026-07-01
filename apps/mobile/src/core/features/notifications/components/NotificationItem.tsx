/**
 * NotificationItem - the inline notification row.
 *
 * Used by NotificationPanel (bell dialog) and by NotificationsPage on narrow
 * viewports. The bill breakdown and the action footer are shared components so
 * the desktop two-pane detail pane renders the exact same content; only the
 * presentation helpers and this row's chrome live here.
 */

import { IonItem, IonLabel, IonNote } from '@ionic/react';
import { useState } from 'react';
import { formatDistanceToNow } from 'date-fns';
import { Icon } from '@/core/components/Icon';
import LegalText from '@/core/components/LegalText';
import type { Notification } from '@my-eb-app/shared/schemas';
import {
  getNotificationIcon,
  getNotificationTitle,
  getNotificationDescription,
  getDigestBills,
  parseTimestamp,
  timeAgoIcon,
} from '../utils/notificationPresentation';
import NotificationBillBreakdown from './NotificationBillBreakdown';
import NotificationActions, {
  hasNotificationActions,
} from './NotificationActions';

// Re-exported for the many callers (HomePage, tests) that import these from the
// component. Their canonical home is now the presentation module.
export {
  getNotificationIcon,
  getNotificationTitle,
  getNotificationDescription,
} from '../utils/notificationPresentation';

interface NotificationItemProps {
  notification: Notification;
  onRespond: (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean,
  ) => Promise<void>;
  onMarkAsRead: (notificationId: string) => void;
}

const NotificationItem: React.FC<NotificationItemProps> = ({
  notification,
  onRespond,
  onMarkAsRead,
}) => {
  const [showBills, setShowBills] = useState(false);
  const isRead = !!notification.readAt;
  const isBillDigest = notification.type === 'bill_due_digest';
  const digestBills = getDigestBills(notification);
  const hasActions = hasNotificationActions(notification);

  const handleClick = () => {
    if (!isRead) {
      onMarkAsRead(notification.id);
    }
  };

  const createdDate = parseTimestamp(notification.createdAt);
  const isValidDate =
    createdDate instanceof Date && !isNaN(createdDate.getTime());
  const timeAgo = isValidDate
    ? formatDistanceToNow(createdDate, { addSuffix: true })
    : 'Just now';

  return (
    <IonItem
      className={`notification-item ${isRead ? 'read' : 'unread'}`}
      lines="full"
      button={!hasActions}
      onClick={!hasActions ? handleClick : undefined}
    >
      <Icon
        {...getNotificationIcon(notification.type, isRead)}
        slot="start"
        className="notification-icon"
      />
      <IonLabel className="notification-content">
        <div className="notification-header">
          <h3 className="notification-title">
            {getNotificationTitle(notification)}
          </h3>
          <IonNote className="notification-time">
            <Icon ionIcon={timeAgoIcon} />
            <LegalText>{timeAgo}</LegalText>
          </IonNote>
        </div>
        <p className="notification-description">
          {getNotificationDescription(notification)}
        </p>

        {/* Bill due digest: collapsed by default, expands the shared breakdown. */}
        {isBillDigest && digestBills.length > 0 && (
          <div className="bill-digest-inline">
            <button
              type="button"
              className="bill-digest-toggle"
              onClick={(e) => {
                e.stopPropagation();
                setShowBills((prev) => !prev);
              }}
            >
              {showBills
                ? 'Hide bills'
                : `Show ${digestBills.length} ${digestBills.length === 1 ? 'bill' : 'bills'}`}
            </button>
            {showBills && (
              <NotificationBillBreakdown
                bills={digestBills}
                variant="compact"
              />
            )}
          </div>
        )}

        <NotificationActions
          notification={notification}
          onRespond={onRespond}
        />
      </IonLabel>
    </IonItem>
  );
};

export default NotificationItem;
