/**
 * NotificationLoadState - what the notifications panel and page show before
 * a list has loaded, read from the context's one load status (R017, D-148).
 *
 * - `loading`: the spinner.
 * - `error`: the failure with a Retry ("Try again"), never the spinner and never the empty
 *   state, so a load that failed can no longer look like one still running.
 * - `ready`: nothing; the caller renders the list or its empty state.
 *
 * The home card shows the same status through `HomeCard`'s own error slot.
 */

import { IonSpinner } from '@ionic/react';
import EmptyListMessage from '@/core/components/EmptyListMessage';
import { useNotifications } from '../contexts/NotificationContext';

export const NOTIFICATION_LOAD_ERROR_TITLE = 'Notifications unavailable';
// The Retry action. Same words as the home card's retry for this same failure
// (`HomeCard`), so the one error reads the same wherever it appears.
export const NOTIFICATION_RETRY_LABEL = 'Try again';

const NotificationLoadState: React.FC = () => {
  const { loadStatus, notificationError, refreshNotifications } =
    useNotifications();

  if (loadStatus === 'loading') {
    return (
      <div className="notification-loading">
        <IonSpinner name="dots" />
        <p>Loading notifications...</p>
      </div>
    );
  }

  if (loadStatus === 'error') {
    return (
      <EmptyListMessage
        inline
        delay={0}
        listName="Notifications"
        title={NOTIFICATION_LOAD_ERROR_TITLE}
        description={notificationError}
        showToolbarTip={false}
        action={{
          label: NOTIFICATION_RETRY_LABEL,
          onClick: () => void refreshNotifications(),
        }}
        testId="notification-load-error"
      />
    );
  }

  return null;
};

export default NotificationLoadState;
