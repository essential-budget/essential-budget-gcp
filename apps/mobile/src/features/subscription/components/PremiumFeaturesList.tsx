/**
 * Premium Features List Component
 * Displays list of premium features and their availability
 */

import React from 'react';
import {
  IonList,
  IonItem,
  IonLabel,
  IonIcon,
  IonBadge,
} from '@ionic/react';
import {
  sparkles,
  statsChart,
  download,
  pricetag,
  wallet,
  camera,
  checkmark,
  close,
} from 'ionicons/icons';
import { subscriptionService } from '../services/SubscriptionService';

const iconMap: Record<string, string> = {
  sparkles,
  statsChart,
  download,
  pricetag,
  wallet,
  camera,
};

export const PremiumFeaturesList: React.FC = () => {
  const features = subscriptionService.getPremiumFeatures();

  return (
    <IonList>
      {features.map(feature => (
        <IonItem key={feature.id}>
          <IonIcon 
            icon={iconMap[feature.icon] || sparkles} 
            slot="start" 
            color={feature.available ? 'success' : 'medium'}
          />
          <IonLabel>
            <h3>{feature.name}</h3>
            <p>{feature.description}</p>
          </IonLabel>
          <IonBadge 
            slot="end" 
            color={feature.available ? 'success' : 'medium'}
          >
            <IonIcon 
              icon={feature.available ? checkmark : close} 
              style={{ marginRight: '4px' }}
            />
            {feature.available ? 'Included' : 'Premium'}
          </IonBadge>
        </IonItem>
      ))}
    </IonList>
  );
};