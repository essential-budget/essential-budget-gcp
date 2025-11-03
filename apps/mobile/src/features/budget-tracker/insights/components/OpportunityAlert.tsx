/**
 * OpportunityAlert - Floating Banner Component
 *
 * Displays a single high-priority opportunity as a dismissible floating banner.
 * Can be shown on any page (Planner, Setup, etc.) to highlight top opportunity.
 *
 * Single Responsibility: Non-intrusive opportunity notification banner
 */

import React, { useState } from 'react';
import { IonCard, IonButton, IonIcon } from '@ionic/react';
import { close } from 'ionicons/icons';
import type { OpportunityResult } from '@/api/opportunities.api';
import { trackAnalyticsEvent } from '@/api/opportunities.api';
import './OpportunityAlert.scss';

interface OpportunityAlertProps {
  opportunity: OpportunityResult;
  onDismiss?: (opportunityId: string) => void;
}

/**
 * Floating banner that shows a single high-priority opportunity
 *
 * Usage:
 * ```tsx
 * <OpportunityAlert
 *   opportunity={topOpportunity}
 *   onDismiss={(id) => console.log('Dismissed:', id)}
 * />
 * ```
 */
export const OpportunityAlert: React.FC<OpportunityAlertProps> = ({
  opportunity,
  onDismiss
}) => {
  const [isDismissed, setIsDismissed] = useState(false);

  if (isDismissed) {
    return null;
  }

  const handleDismiss = async () => {
    // Track dismissal
    try {
      await trackAnalyticsEvent({
        affiliateId: opportunity.id,
        eventType: 'opportunity_dismissed',
        context: {
          confidence: opportunity.confidence.toString(),
          commission: opportunity.commission.toString(),
          location: 'floating_alert'
        }
      });
    } catch (error) {
      console.error('Failed to track dismissal:', error);
    }

    setIsDismissed(true);
    onDismiss?.(opportunity.id);
  };

  const handleClick = async () => {
    // Track click
    try {
      await trackAnalyticsEvent({
        affiliateId: opportunity.id,
        eventType: 'opportunity_clicked',
        context: {
          confidence: opportunity.confidence.toString(),
          commission: opportunity.commission.toString(),
          location: 'floating_alert'
        }
      });
    } catch (error) {
      console.error('Failed to track click:', error);
    }

    // Open affiliate link in new tab
    window.open(opportunity.dataPoints.affiliateLink as string || '#', '_blank');
  };

  // Format commission for display
  const formattedCommission = (opportunity.commission / 100).toFixed(0);

  return (
    <IonCard className="opportunity-alert">
      <button
        className="dismiss-button"
        onClick={handleDismiss}
        aria-label="Dismiss opportunity"
      >
        <IonIcon icon={close} />
      </button>

      <div className="alert-content">
        <div className="alert-header">
          <span className="alert-icon">💡</span>
          <span className="alert-badge">
            Earn ${formattedCommission}
          </span>
        </div>

        <div className="alert-body">
          <p className="alert-message">{opportunity.message}</p>
        </div>

        <div className="alert-actions">
          <IonButton
            size="small"
            onClick={handleClick}
            className="cta-button"
          >
            Learn More
          </IonButton>
        </div>
      </div>
    </IonCard>
  );
};

export default OpportunityAlert;
