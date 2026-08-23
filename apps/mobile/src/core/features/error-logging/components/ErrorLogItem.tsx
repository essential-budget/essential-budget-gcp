/**
 * ErrorLogItem - one row of the "Errors" section in the notifications dialog.
 *
 * A tappable `IonItem` in the `.notification-item` family (the bell dialog's
 * row chrome from `NotificationPanel.scss`), so the error rows sit under the
 * notification rows as one list: a danger-coloured alert glyph, the toast's
 * full message on ONE line (CSS ellipsis; the DOM carries the whole text), the
 * time ago, and a "Reported" marker once the user has reported it. Tapping the
 * row opens the detail dialog, which is where the full message lives (R5).
 *
 * Design: docs/core-platform/features/error-log/client-log.md ("The panel").
 */

import { IonItem, IonLabel, IonNote } from '@ionic/react';
import { alertCircleOutline, checkmarkCircleOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import LegalText from '@/core/components/LegalText';
import {
  formatTimeAgo,
  timeAgoIcon,
} from '@/core/features/notifications/utils/notificationPresentation';
import type { ErrorLogEntry } from '../store/errorLog.store';
import './ErrorLogItem.scss';

interface ErrorLogItemProps {
  entry: ErrorLogEntry;
  /**
   * Called with the entry (the object, not only its id) when the row is
   * tapped: the panel pins that object for the detail dialog, so a later
   * eviction from the bounded log cannot close the dialog.
   */
  onOpen: (entry: ErrorLogEntry) => void;
}

const ErrorLogItem: React.FC<ErrorLogItemProps> = ({ entry, onOpen }) => {
  return (
    <IonItem
      className="notification-item error-log-item"
      lines="full"
      button
      onClick={() => onOpen(entry)}
      data-testid="error-log-item"
    >
      <Icon
        ionIcon={alertCircleOutline}
        slot="start"
        className="notification-icon error-log-icon"
      />
      <IonLabel className="notification-content error-log-content">
        <div className="notification-header">
          <h3 className="notification-title error-log-message">
            {entry.message}
          </h3>
          <IonNote className="notification-time">
            <Icon ionIcon={timeAgoIcon} />
            <LegalText>{formatTimeAgo(new Date(entry.at))}</LegalText>
          </IonNote>
        </div>
        {entry.reportedAt !== null && (
          <IonNote className="error-log-reported">
            <Icon ionIcon={checkmarkCircleOutline} size="0.85rem" />
            Reported
          </IonNote>
        )}
      </IonLabel>
    </IonItem>
  );
};

export default ErrorLogItem;
