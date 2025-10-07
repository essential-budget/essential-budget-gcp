import React from 'react';
import {
  IonButton,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonIcon,
  IonText,
} from '@ionic/react';
import { arrowForward, lockClosed } from 'ionicons/icons';
import { useHistory } from 'react-router-dom';
import { ROUTES } from '@/core/features/app/Routes';
import './SubscriptionView.scss';

interface SubscriptionViewProps {
  onClose?: () => void;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = () => {
  const history = useHistory();

  const handleNavigateToAccount = () => {
    history.push(ROUTES.USER_ACCOUNT);
  };

  return (
    <div className="subscription-view">
      <div className="subscription-content">
        <IonCard className="premium-required-card">
          <IonCardHeader>
            <div className="card-header-content">
              <IonIcon icon={lockClosed} className="lock-icon" color="medium" />
              <IonCardTitle>Premium Feature</IonCardTitle>
            </div>
          </IonCardHeader>
          <IonCardContent>
            <IonText color="medium">
              <p className="feature-message">
                This is a premium feature. To unlock access and enjoy all the
                benefits of premium features, please subscribe to premium in
                your account settings.
              </p>
            </IonText>
            <IonButton
              expand="block"
              color="primary"
              onClick={handleNavigateToAccount}
              className="account-button"
            >
              {/* <IonIcon icon={sparklesOutline} slot="start" /> */}
              Go to Account Settings
              <IonIcon icon={arrowForward} slot="end" />
            </IonButton>
          </IonCardContent>
        </IonCard>
      </div>
    </div>
  );
};
