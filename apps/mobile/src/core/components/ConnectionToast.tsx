import React, { useMemo } from 'react';
import { IonAlert } from '@ionic/react';
import './ConnectionToast.scss';

interface ConnectionToastProps {
  isOpen: boolean;
  disconnectedSince: Date | null;
  attemptCount: number;
  onRefresh: () => void;
  onDismiss: () => void;
}

export const ConnectionToast: React.FC<ConnectionToastProps> = ({
  isOpen,
  disconnectedSince,
  attemptCount,
  onRefresh,
  onDismiss,
}) => {
  // Calculate disconnection duration
  const disconnectedDuration = useMemo(() => {
    if (!disconnectedSince) return 0;
    return Math.floor((Date.now() - disconnectedSince.getTime()) / 1000 / 60); // minutes
  }, [disconnectedSince]);

  // Dynamic message based on duration
  const header = useMemo(() => {
    if (disconnectedDuration < 5) {
      return 'Connection lost';
    } else if (disconnectedDuration < 10) {
      return 'Still reconnecting...';
    } else {
      return 'Unable to reconnect';
    }
  }, [disconnectedDuration]);

  const message = useMemo(() => {
    if (disconnectedDuration < 5) {
      return `Reconnecting... (${attemptCount} attempts)`;
    } else if (disconnectedDuration < 10) {
      return 'Server may be experiencing issues';
    } else {
      const mins = disconnectedDuration;
      return `Server may be down. You're viewing cached data from ${mins} minute${mins !== 1 ? 's' : ''} ago.`;
    }
  }, [disconnectedDuration, attemptCount]);

  return (
    <IonAlert
      isOpen={isOpen}
      header={header}
      message={message}
      buttons={[
        {
          text: 'Dismiss',
          role: 'cancel',
          handler: onDismiss,
        },
        {
          text: 'Refresh App',
          handler: onRefresh,
        },
      ]}
      backdropDismiss={false}
      cssClass="connection-alert"
    />
  );
};
