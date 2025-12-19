/**
 * UGCConsentModal - Community Content Disclaimer Modal
 *
 * Google Play UGC compliance requirement. Shows once per user before
 * they can access any user-generated content (public budgets, shared
 * budgets, community themes, community icons).
 */

import React, { useCallback } from 'react';
import { IonModal, IonContent } from '@ionic/react';
import { UGCConsentContent } from '../UGCConsentContent';
import './UGCConsentModal.scss';

interface UGCConsentModalProps {
  isOpen: boolean;
  onAccept: () => void;
  onDismiss?: () => void;
}

export const UGCConsentModal: React.FC<UGCConsentModalProps> = ({
  isOpen,
  onAccept,
  onDismiss,
}) => {
  const handleDismiss = useCallback(() => {
    if (onDismiss) {
      onDismiss();
    }
  }, [onDismiss]);

  return (
    <IonModal
      isOpen={isOpen}
      backdropDismiss={!!onDismiss}
      onDidDismiss={handleDismiss}
      className="ugc-consent-modal"
      style={
        { '--background': 'var(--ion-background-color)' } as React.CSSProperties
      }
    >
      <IonContent
        className="ion-padding"
        style={
          {
            '--background': 'var(--ion-background-color)',
          } as React.CSSProperties
        }
      >
        <div
          className="ugc-consent-modal__wrapper"
          style={{ background: 'var(--ion-background-color)' }}
        >
          <UGCConsentContent onAccept={onAccept} />
        </div>
      </IonContent>
    </IonModal>
  );
};

export default UGCConsentModal;
