/**
 * NotificationActions - the interactive footer of an actionable notification.
 *
 * Shared by the mobile row (NotificationItem) and the desktop detail pane so the
 * accept/decline/block flow, the "actioned" status line, and the app-update
 * button live in exactly one place. Renders nothing for notification types that
 * carry no actions.
 */

import { useState } from 'react';
import { IonButton, IonSpinner } from '@ionic/react';
import {
  banOutline,
  checkmarkDoneOutline,
  refreshOutline,
} from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import type { Notification, BudgetInviteData } from '@my-eb-app/shared/schemas';
import { useNotifications } from '../contexts/NotificationContext';
import './NotificationActions.scss';

interface NotificationActionsProps {
  notification: Notification;
  onRespond: (
    notificationId: string,
    inviteId: string,
    action: 'accept' | 'decline',
    blockUser?: boolean,
  ) => Promise<void>;
}

const NotificationActions: React.FC<NotificationActionsProps> = ({
  notification,
  onRespond,
}) => {
  const { applyAppUpdate } = useNotifications();
  const [isLoading, setIsLoading] = useState(false);

  const isBudgetInvite = notification.type === 'budget_invite';
  const isAppUpdate = notification.type === 'app_update';
  const isActioned = !!notification.actionedAt;
  const inviteData = notification.data as BudgetInviteData;

  const respond = async (action: 'accept' | 'decline', blockUser?: boolean) => {
    if (!inviteData.inviteId) return;
    // Shared budgets are NOT UGC - they're direct person-to-person sharing,
    // not publicly accessible community content. No UGC consent needed.
    setIsLoading(true);
    try {
      await onRespond(notification.id, inviteData.inviteId, action, blockUser);
    } finally {
      setIsLoading(false);
    }
  };

  const handleApplyUpdate = () => {
    setIsLoading(true);
    // Activate new service worker and reload. The SW has already cached new
    // assets; this makes it take control and reload.
    applyAppUpdate();
  };

  if (isBudgetInvite && !isActioned) {
    return (
      <div className="invite-actions">
        {isLoading ? (
          <div className="invite-actions-loading">
            <IonSpinner name="dots" />
          </div>
        ) : (
          <>
            <div className="invite-actions-primary">
              <IonButton
                size="small"
                fill="solid"
                color="success"
                onClick={() => respond('accept')}
              >
                Accept
              </IonButton>
              <IonButton
                size="small"
                fill="outline"
                color="medium"
                onClick={() => respond('decline')}
              >
                Decline
              </IonButton>
            </div>
            <button
              className="invite-actions-block"
              onClick={() => respond('decline', true)}
              type="button"
            >
              <Icon ionIcon={banOutline} />
              <span>Decline &amp; block user</span>
            </button>
          </>
        )}
      </div>
    );
  }

  if (isBudgetInvite && isActioned) {
    const declined =
      notification.responseAction === 'declined' ||
      notification.responseAction === 'declined_blocked';
    return (
      <div
        className={`notification-actioned ${
          notification.responseAction === 'accepted'
            ? 'accepted'
            : declined
              ? 'declined'
              : ''
        }`}
      >
        <Icon
          ionIcon={
            notification.responseAction === 'declined_blocked'
              ? banOutline
              : checkmarkDoneOutline
          }
        />
        <span>
          {notification.responseAction === 'accepted' && 'Accepted'}
          {notification.responseAction === 'declined' && 'Declined'}
          {notification.responseAction === 'declined_blocked' &&
            'Declined & blocked user'}
          {!notification.responseAction && 'Responded'}
        </span>
      </div>
    );
  }

  if (isAppUpdate) {
    return (
      <div className="app-update-actions">
        <IonButton
          size="small"
          fill="solid"
          color="primary"
          onClick={handleApplyUpdate}
          disabled={isLoading}
        >
          {isLoading ? (
            <IonSpinner name="dots" />
          ) : (
            <>
              <Icon ionIcon={refreshOutline} className="update-icon" />
              Update Now
            </>
          )}
        </IonButton>
      </div>
    );
  }

  return null;
};

/** Whether a notification type renders any interactive action footer. */
export function hasNotificationActions(notification: Notification): boolean {
  return (
    notification.type === 'budget_invite' || notification.type === 'app_update'
  );
}

export default NotificationActions;
