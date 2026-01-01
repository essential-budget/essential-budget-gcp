/**
 * OfferAlert - Floating Banner Component
 *
 * Displays a single high-priority offer as a dismissible floating banner.
 * Can be shown on any page (Planner, Setup, etc.) to highlight top offer.
 *
 * Single Responsibility: Non-intrusive offer notification banner
 */

import React, { useState } from 'react';
import { IonCard, IonButton } from '@ionic/react';
import { closeOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import type { OfferResult } from '@/api/offers.api';
import { trackAnalyticsEvent } from '@/api/offers.api';
import './OfferAlert.scss';

interface OfferAlertProps {
  offer: OfferResult;
  onDismiss?: (offerId: string) => void;
}

/**
 * Floating banner that shows a single high-priority offer
 *
 * Usage:
 * ```tsx
 * <OfferAlert
 *   offer={topOffer}
 *   onDismiss={(id) => console.log('Dismissed:', id)}
 * />
 * ```
 */
export const OfferAlert: React.FC<OfferAlertProps> = ({ offer, onDismiss }) => {
  const [isDismissed, setIsDismissed] = useState(false);

  if (isDismissed) {
    return null;
  }

  const handleDismiss = async () => {
    // Track dismissal
    try {
      await trackAnalyticsEvent({
        affiliateId: offer.id,
        eventType: 'offer_dismissed',
        context: {
          confidence: offer.confidence.toString(),
          commission: offer.commission.toString(),
          location: 'floating_alert',
        },
      });
    } catch (error) {
      console.error('Failed to track dismissal:', error);
    }

    setIsDismissed(true);
    onDismiss?.(offer.id);
  };

  const handleClick = async () => {
    // Track click
    try {
      await trackAnalyticsEvent({
        affiliateId: offer.id,
        eventType: 'offer_clicked',
        context: {
          confidence: offer.confidence.toString(),
          commission: offer.commission.toString(),
          location: 'floating_alert',
        },
      });
    } catch (error) {
      console.error('Failed to track click:', error);
    }

    // Open affiliate link in new tab
    window.open((offer.dataPoints.affiliateLink as string) || '#', '_blank');
  };

  // Format commission for display
  const formattedCommission = (offer.commission / 100).toFixed(0);

  return (
    <IonCard className="offer-alert">
      <button
        className="dismiss-button"
        onClick={handleDismiss}
        aria-label="Dismiss offer"
      >
        <Icon ionIcon={closeOutline} />
      </button>

      <div className="alert-content">
        <div className="alert-header">
          <span className="alert-icon">💡</span>
          <span className="alert-badge">Earn ${formattedCommission}</span>
        </div>

        <div className="alert-body">
          <p className="alert-message">{offer.message}</p>
        </div>

        <div className="alert-actions">
          <IonButton size="small" onClick={handleClick} className="cta-button">
            Learn More
          </IonButton>
        </div>
      </div>
    </IonCard>
  );
};

export default OfferAlert;
