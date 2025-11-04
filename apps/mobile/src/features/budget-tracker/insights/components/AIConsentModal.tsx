/**
 * AIConsentModal
 *
 * Modal to get user consent before sending budget data to Google AI
 * for enhanced opportunity detection.
 *
 * Single Responsibility: Handle AI consent UI and user preference saving.
 */

import React, { useState } from 'react';
import {
  IonButton,
  IonCheckbox,
  IonItem,
  IonLabel,
  IonText,
  IonIcon,
  IonContent,
} from '@ionic/react';
import { sparklesOutline, shieldCheckmarkOutline } from 'ionicons/icons';
import StandardModalLayout from '@/core/components/StandardModalLayout';
import './AIConsentModal.scss';

interface AIConsentModalProps {
  isOpen: boolean;
  onClose: () => void;
  onAccept: (dontAskAgain: boolean) => void;
}

export const AIConsentModal: React.FC<AIConsentModalProps> = ({
  isOpen,
  onClose,
  onAccept,
}) => {
  const [dontAskAgain, setDontAskAgain] = useState(false);

  const handleAccept = () => {
    onAccept(dontAskAgain);
  };

  return (
    <StandardModalLayout
      isOpen={isOpen}
      onClose={onClose}
      title="Enhance with AI?"
      canDismiss={true}
    >
      <IonContent className="ion-padding ai-consent-modal">
        <div className="consent-content">
          <div className="hero-section">
            <IonIcon
              icon={sparklesOutline}
              color="primary"
              className="hero-icon"
            />
            <h2>Better Opportunities with AI</h2>
            <p className="subtitle">
              Get personalized savings recommendations powered by Google AI
            </p>
          </div>

          <div className="info-section">
            <h3>What data will be sent?</h3>
            <ul>
              <li>Total account balances (not names)</li>
              <li>Projected balance trends (highs/lows from last 90 days)</li>
              <li>Budget items and schedules</li>
              <li>Categories</li>
            </ul>
          </div>

          <div className="privacy-section">
            <IonIcon icon={shieldCheckmarkOutline} color="success" />
            <div>
              <h3>How your data is used</h3>
              <p>
                Your data is already hosted on Google Cloud Platform and will be
                sent to Google AI (Gemini API) for analysis to identify
                personalized savings opportunities.
              </p>
              <p>
                Learn more about{' '}
                <a
                  href="https://ai.google.dev/gemini-api/terms"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Gemini API Terms of Service
                </a>{' '}
                and{' '}
                <a
                  href="https://support.google.com/gemini/answer/13594961"
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  how Google uses your data
                </a>
                .
              </p>
            </div>
          </div>

          <IonItem lines="none" className="consent-checkbox">
            <IonCheckbox
              slot="start"
              checked={dontAskAgain}
              onIonChange={(e) => setDontAskAgain(e.detail.checked)}
            />
            <IonLabel onClick={() => setDontAskAgain(!dontAskAgain)}>
              <IonText>
                Don't ask me again (you can change this in settings)
              </IonText>
            </IonLabel>
          </IonItem>
        </div>

        {/* Action buttons */}
        <div className="modal-action-buttons">
          <IonButton expand="block" color="primary" onClick={handleAccept}>
            <IonIcon slot="start" icon={sparklesOutline} />
            Continue with AI
          </IonButton>
        </div>
      </IonContent>
    </StandardModalLayout>
  );
};

export default AIConsentModal;
