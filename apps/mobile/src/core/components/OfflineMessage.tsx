import React from 'react';
import { IonButton } from '@ionic/react';
import { cloudOfflineOutline } from 'ionicons/icons';
import { Icon } from './Icon';
import './OfflineMessage.scss';

interface OfflineMessageProps {
  /** Optional custom title. Defaults to "You're offline" */
  title?: string;
  /** Optional custom message */
  message?: string;
  /** Optional retry handler. If provided, shows a retry button */
  onRetry?: () => void;
}

/**
 * A clean, non-intimidating message shown when the app detects no network connection.
 * Used in place of loading spinners when offline.
 */
const OfflineMessage: React.FC<OfflineMessageProps> = ({
  title = "You're offline",
  message = "Check your internet connection and try again.",
  onRetry,
}) => {
  return (
    <div className="offline-message">
      <div className="offline-message__content">
        <Icon icon={cloudOfflineOutline} className="offline-message__icon" />
        <h2 className="offline-message__title">{title}</h2>
        <p className="offline-message__text">{message}</p>
        {onRetry && (
          <IonButton
            fill="outline"
            className="offline-message__button"
            onClick={onRetry}
          >
            Try Again
          </IonButton>
        )}
      </div>
    </div>
  );
};

export default OfflineMessage;
