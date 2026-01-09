import React from 'react';
import { lockClosedOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import './SubscriptionView.scss';

interface SubscriptionViewProps {
  onClose?: () => void;
}

export const SubscriptionView: React.FC<SubscriptionViewProps> = () => {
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
      <div className="subscription-view__note">
        Premium subscriptions are coming soon.
      </div>
    </div>
  );
};
