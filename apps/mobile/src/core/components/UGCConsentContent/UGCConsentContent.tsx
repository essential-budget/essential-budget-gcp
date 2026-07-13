/**
 * UGCConsentContent - Shared content for UGC consent UI
 *
 * Used by UGCConsentInline to display community content disclaimer.
 * Shows on pages with user-generated content: Public Budgets, Community Themes,
 * Community Icon Sets, and User Profiles.
 */

import React, { useState, useCallback } from 'react';
import { IonButton, IonSpinner } from '@ionic/react';
import { peopleOutline, shieldCheckmarkOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { LegalText } from '@/core/components/LegalText';
import { ugcConsentApi } from '@/services/api/entities/UGCConsentApiService';
import './UGCConsentContent.scss';

interface UGCConsentContentProps {
  onAccept?: () => void;
  /** CSS class prefix for styling (e.g., 'ugc-modal' or 'ugc-inline') */
  classPrefix?: string;
}

export const UGCConsentContent: React.FC<UGCConsentContentProps> = ({
  onAccept,
  classPrefix = 'ugc-consent',
}) => {
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const handleAccept = useCallback(async () => {
    setIsSubmitting(true);
    setSubmitError(null);
    try {
      await ugcConsentApi.acceptConsent();
      onAccept?.();
    } catch (error) {
      console.error('[UGCConsentContent] Failed to record consent:', error);
      setSubmitError('We could not record your acceptance. Please try again.');
    } finally {
      setIsSubmitting(false);
    }
  }, [onAccept]);

  return (
    <div className={`${classPrefix}__content`}>
      {/* Header */}
      <div className={`${classPrefix}__header`}>
        <div className={`${classPrefix}__icon-container`}>
          <Icon ionIcon={peopleOutline} className={`${classPrefix}__icon`} />
        </div>
        <h2>Community Content</h2>
      </div>

      {/* Body */}
      <div className={`${classPrefix}__body`}>
        <p>
          Essential Budget features content created by other users, including
          Public Budgets, Themes, and Icons.
        </p>

        <div className={`${classPrefix}__notice`}>
          <Icon ionIcon={shieldCheckmarkOutline} />
          <p>
            While we use AI moderation to filter inappropriate material,
            user-generated content is not verified by Essential Budget.
          </p>
        </div>

        <p className={`${classPrefix}__disclaimer`}>
          <LegalText>
            Some community content may reflect personal opinions or financial
            strategies and does not constitute financial advice.
          </LegalText>
        </p>

        <p className={`${classPrefix}__terms`}>
          <LegalText>
            By continuing, you agree to our{' '}
            <a
              href="https://eb.app/terms-of-service.html"
              target="_blank"
              rel="noopener noreferrer"
            >
              Terms of Service
            </a>
            .
          </LegalText>
        </p>
      </div>

      {/* Action */}
      <IonButton
        expand="block"
        className={`${classPrefix}__accept-button`}
        onClick={handleAccept}
        disabled={isSubmitting}
      >
        {isSubmitting ? (
          <>
            <IonSpinner name="crescent" />
            <span style={{ marginLeft: '8px' }}>Please wait...</span>
          </>
        ) : (
          'I Understand'
        )}
      </IonButton>
      {submitError && <p role="alert">{submitError}</p>}
    </div>
  );
};

export default UGCConsentContent;
