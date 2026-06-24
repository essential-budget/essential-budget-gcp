/**
 * First-run explainer (cold-start doc section 6): one dismissible card that
 * states the loop in a breath, shown once per device. Quiet, not nagging - no
 * modals or interstitials after this (cold-start doc section 7).
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonCard,
  IonCardContent,
  IonCardHeader,
  IonCardTitle,
} from '@ionic/react';

const STORAGE_KEY = 'shopping.firstRunDismissed';

const ShoppingFirstRunCard: React.FC = () => {
  const [dismissed, setDismissed] = useState(() => {
    try {
      return localStorage.getItem(STORAGE_KEY) === 'true';
    } catch {
      return false;
    }
  });

  if (dismissed) return null;

  const dismiss = () => {
    try {
      localStorage.setItem(STORAGE_KEY, 'true');
    } catch {
      // Private mode / storage disabled: dismiss for this session only.
    }
    setDismissed(true);
  };

  return (
    <IonCard className="shopping-first-run">
      <IonCardHeader>
        <IonCardTitle>Your list gets smarter every time you scan</IonCardTitle>
      </IonCardHeader>
      <IonCardContent>
        <p>
          Build a list now. Scan a receipt and your prices fill in, items check
          themselves off, and you will see where your basket is cheapest.
        </p>
        <IonButton fill="clear" size="small" onClick={dismiss}>
          Got it
        </IonButton>
      </IonCardContent>
    </IonCard>
  );
};

export default ShoppingFirstRunCard;
