import React, { useMemo } from 'react';
import { IonToast } from '@ionic/react';
import './ConnectionToast.scss';

interface ConnectionToastProps {
  isOpen: boolean;
  disconnectedSince: Date | null;
  attemptCount: number;
  onRetry: () => void;
  onRefresh: () => void;
  onDismiss: () => void;
}

export const ConnectionToast: React.FC<ConnectionToastProps> = ({
  isOpen,
  disconnectedSince,
  attemptCount,
  onRetry,
  onRefresh,
  onDismiss,
}) => {
  // Calculate disconnection duration
  const disconnectedDuration = useMemo(() => {
    if (!disconnectedSince) return 0;
    return Math.floor((Date.now() - disconnectedSince.getTime()) / 1000 / 60); // minutes
  }, [disconnectedSince]);

  // Dynamic message based on duration
  const message = useMemo(() => {
    if (disconnectedDuration < 5) {
      return 'Connection lost • Reconnecting...';
    } else if (disconnectedDuration < 10) {
      return 'Still reconnecting... Server may be experiencing issues';
    } else {
      return 'Unable to reconnect. Server may be down';
    }
  }, [disconnectedDuration]);

  const subMessage = useMemo(() => {
    if (disconnectedDuration === 0) {
      return `Attempting to reconnect (${attemptCount} attempts)`;
    }
    return `You're viewing cached data from ${disconnectedDuration} minute${disconnectedDuration !== 1 ? 's' : ''} ago`;
  }, [disconnectedDuration, attemptCount]);

  // Combine messages into a simple string for IonToast
  const toastMessage = `${message}\n${subMessage}`;

  return (
    <>
      <IonToast
        isOpen={isOpen}
        position="top"
        color="warning"
        duration={0}
        cssClass="connection-toast"
        message={toastMessage}
        buttons={[
          {
            text: 'Retry Now',
            role: 'retry',
            handler: onRetry,
          },
          {
            text: 'Refresh App',
            role: 'refresh',
            handler: onRefresh,
          },
          {
            text: '×',
            role: 'cancel',
            handler: onDismiss,
          },
        ]}
      />
    </>
  );
};
