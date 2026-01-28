import React, { useState } from 'react';
import { IonButton } from '@ionic/react';
import { lockClosedOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { SubscribeToPremiumModal } from './SubscribeToPremiumModal';
import './SubscriptionView.scss';

interface SubscriptionViewProps {
  onClose?: () => void;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = () => {
  const [showSubscribeModal, setShowSubscribeModal] = useState(false);

  return (
    <div className="subscription-view">
      <Icon
        ionIcon={lockClosedOutline}
        className="subscription-view__icon"
      />
      <h3 className="subscription-view__title">Premium Feature</h3>
      <p className="subscription-view__message">
        Unlock Integrated AI and all premium features with a subscription.
      </p>
      <IonButton
        expand="block"
        className="subscription-view__button"
        onClick={() => setShowSubscribeModal(true)}
      >
        Subscribe
      </IonButton>

      <SubscribeToPremiumModal
        isOpen={showSubscribeModal}
        onClose={() => setShowSubscribeModal(false)}
      />
    </div>
  );
};
