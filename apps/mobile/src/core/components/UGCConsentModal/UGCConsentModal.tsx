/**
 * UGCConsentModal - Community Content Disclaimer Modal
 *
 * Google Play UGC compliance requirement. Shows once per user before
 * they can access any user-generated content (public budgets, shared
 * budgets, community themes, community icons).
 *
 * The modal explains:
 * - Content is created by other users
 * - AI moderation is used but content is not verified
 * - Content doesn't constitute financial advice
 */

import React, { useState, useCallback } from 'react';
import {
  IonModal,
  IonContent,
  IonButton,
  IonIcon,
  IonSpinner,
} from '@ionic/react';
import { peopleOutline, shieldCheckmarkOutline } from 'ionicons/icons';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import './UGCConsentModal.scss';

interface UGCConsentModalProps {
  isOpen: boolean;
  onAccept: () => void;
}

export const UGCConsentModal: React.FC<UGCConsentModalProps> = ({
  isOpen,
  onAccept,
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);

  const handleAccept = useCallback(async () => {
    setIsSubmitting(true);
    try {
      await ugcConsentApi.acceptConsent();
      onAccept();
    } catch (error) {
      console.error('[UGCConsentModal] Failed to record consent:', error);
      // Still allow access on error - don't block the user
      onAccept();
    } finally {
      setIsSubmitting(false);
    }
  }, [onAccept]);

  return (
    <IonModal
      isOpen={isOpen}
      backdropDismiss={false}
      className="ugc-consent-modal"
      style={{ '--background': 'var(--ion-background-color)' } as React.CSSProperties}
    >
      <IonContent
        className="ion-padding"
        style={{ '--background': 'var(--ion-background-color)' } as React.CSSProperties}
      >
        <div className="ugc-consent-content" style={{ background: 'var(--ion-background-color)' }}>
          {/* Header */}
          <div className="ugc-header">
            <div className="ugc-icon-container">
              <IonIcon icon={peopleOutline} className="ugc-icon" />
            </div>
            <h1>Community Content</h1>
          </div>

          {/* Body */}
          <div className="ugc-body">
            <p>
              Essential Budget features content created by other users, including
              Public Budgets, Shared Budgets, Themes, and Icons.
            </p>

            <div className="ugc-notice">
              <IonIcon icon={shieldCheckmarkOutline} />
              <p>
                While we use AI moderation to filter inappropriate material,
                user-generated content is not verified by Essential Budget.
              </p>
            </div>

            <p className="ugc-disclaimer">
              Some community content may reflect personal opinions or financial
              strategies and does not constitute financial advice.
            </p>

            <p className="ugc-terms">
              By continuing, you agree to our{' '}
              <a
                href="https://eb.app/terms-of-service.html"
                target="_blank"
                rel="noopener noreferrer"
              >
                Terms of Service
              </a>
              .
            </p>
          </div>

          {/* Action */}
          <IonButton
            expand="block"
            className="ugc-accept-button"
            onClick={handleAccept}
            disabled={isSubmitting}
          >
            {isSubmitting ? (
              <>
                <IonSpinner name="crescent" />
                <span>Please wait...</span>
              </>
            ) : (
              'I Understand'
            )}
          </IonButton>
        </div>
      </IonContent>
    </IonModal>
  );
};

export default UGCConsentModal;
