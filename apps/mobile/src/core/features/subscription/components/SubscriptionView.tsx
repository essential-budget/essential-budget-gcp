import React from 'react';
import {
  IonButton,
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardContent,
  IonText,
} from '@ionic/react';
import { arrowForwardOutline, lockClosedOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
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
              <Icon ionIcon={lockClosedOutline} className="lock-icon" color="var(--ion-color-medium)" />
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
            <div className="account-button-container">
              <IonButton
                color="primary"
                onClick={handleNavigateToAccount}
                className="account-button"
              >
                Go to Account Settings
                <Icon ionIcon={arrowForwardOutline} slot="end" />
              </IonButton>
            </div>
          </IonCardContent>
        </IonCard>
      </div>
    </div>
  );
};
