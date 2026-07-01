/**
 * NotificationDetail - the right pane of the desktop two-pane Notifications
 * page. Renders the selected notification's full content with room to breathe:
 * a large heading, the description, the roomy bill breakdown, and the shared
 * action footer. Shows a placeholder when nothing is selected.
 */

import { IonNote } from '@ionic/react';
import { notificationsOutline } from 'ionicons/icons';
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
import NotificationActions from './NotificationActions';

interface NotificationDetailProps {
  notification: Notification | null;
  onRespond: (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean,
  ) => Promise<void>;
}

const NotificationDetail: React.FC<NotificationDetailProps> = ({
  notification,
  onRespond,
}) => {
  if (!notification) {
    return (
      <div className="notification-detail notification-detail--empty">
        <Icon ionIcon={notificationsOutline} />
        <p>Select a notification to see its details.</p>
      </div>
    );
  }

  const isRead = !!notification.readAt;
  const isBillDigest = notification.type === 'bill_due_digest';
  const digestBills = getDigestBills(notification);
  const createdDate = parseTimestamp(notification.createdAt);
  const timeAgo = !isNaN(createdDate.getTime())
    ? formatDistanceToNow(createdDate, { addSuffix: true })
    : 'Just now';

  return (
    <div className="notification-detail">
      <div className="notification-detail-head">
        <Icon
          {...getNotificationIcon(notification.type, isRead)}
          className="notification-detail-icon"
        />
        <div className="notification-detail-heading">
          <h2 className="notification-detail-title">
            {getNotificationTitle(notification)}
          </h2>
          <IonNote className="notification-detail-time">
            <Icon ionIcon={timeAgoIcon} />
            <LegalText>{timeAgo}</LegalText>
          </IonNote>
        </div>
      </div>

      <p className="notification-detail-desc">
        {getNotificationDescription(notification)}
      </p>

      {isBillDigest && digestBills.length > 0 && (
        <NotificationBillBreakdown bills={digestBills} variant="detail" />
      )}

      <NotificationActions notification={notification} onRespond={onRespond} />
    </div>
  );
};

export default NotificationDetail;
