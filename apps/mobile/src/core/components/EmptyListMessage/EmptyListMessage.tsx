import React, { useEffect, useState } from 'react';
import { IonText, IonContent, IonIcon } from '@ionic/react';
import { sparklesOutline } from 'ionicons/icons';
import './EmptyListMessage.scss';

interface DelayedEmptyListMessageProps {
  listName: string;
  description: string;
  showToolbarTip?: boolean;
  delay?: number;
}

const DelayedEmptyListMessage: React.FC<DelayedEmptyListMessageProps> = ({
  listName,
  description,
  showToolbarTip = true,
  delay = 500,
}) => {
  const [showMessage, setShowMessage] = useState(false);

  useEffect(() => {
    if (delay === 0) {
      setShowMessage(true);
      return;
    }

    const timer = setTimeout(() => {
      setShowMessage(true);
    }, delay);

    return () => clearTimeout(timer);
  }, [delay]);

  if (!showMessage) return null;

  return (
    <IonContent>
      <IonText className="empty-list-message" color="medium">
        <h2>No {listName} Found</h2>
        {showToolbarTip && (
          <p>
            Click the
            <IonIcon icon={sparklesOutline} className="icon-sample" />
            button above to create one.
          </p>
        )}
        <p className="description">{description}</p>
      </IonText>
    </IonContent>
  );
};

export default DelayedEmptyListMessage;
