import React, { useEffect, useState, ReactNode } from 'react';
import { IonText, IonContent } from '@ionic/react';
import { addOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './EmptyListMessage.scss';

interface DelayedEmptyListMessageProps {
  listName: string;
  description: string;
  showToolbarTip?: boolean;
  delay?: number;
  /** Custom title to override the default "No {listName} Found" */
  title?: string;
  /** Custom instructions to override "Click the + button above to create one." */
  userInstructions?: ReactNode;
}

const DelayedEmptyListMessage: React.FC<DelayedEmptyListMessageProps> = ({
  listName,
  description,
  showToolbarTip = true,
  delay = 500,
  title,
  userInstructions,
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
        <h2>{title ?? `No ${listName} Found`}</h2>
        {showToolbarTip && (
          <p>
            {userInstructions ?? (
              <>
                Click the
                <Icon ionIcon={addOutline} className="icon-sample" />
                button above to create one.
              </>
            )}
          </p>
        )}
        <p className="description">{description}</p>
      </IonText>
    </IonContent>
  );
};

export default DelayedEmptyListMessage;
