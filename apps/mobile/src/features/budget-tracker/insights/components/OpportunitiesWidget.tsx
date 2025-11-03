/**
 * OpportunitiesWidget
 *
 * Displays AI-detected affiliate opportunities with tracking.
 * Single Responsibility: Render and track opportunity interactions.
 */

import React, { useState, useEffect, useRef } from 'react';
import {
  IonCard,
  IonCardHeader,
  IonCardTitle,
  IonCardSubtitle,
  IonCardContent,
  IonButton,
  IonIcon,
  IonBadge,
  IonSpinner,
  IonText,
  IonChip,
} from '@ionic/react';
import { openOutline, checkmarkCircle } from 'ionicons/icons';
import type { OpportunityResult } from '@/api/opportunities.api';
import { affiliateAnalytics } from '@/services/affiliate-analytics.service';
import './OpportunitiesWidget.scss';

interface OpportunitiesWidgetProps {
  opportunities: OpportunityResult[];
  loading?: boolean;
  error?: string | null;
}

interface OpportunityCardProps {
  opportunity: OpportunityResult;
  position: number;
}

const OpportunityCard: React.FC<OpportunityCardProps> = ({
  opportunity,
  position,
}) => {
  const [viewStartTime] = useState(Date.now());
  const hasTrackedView = useRef(false);

  // Track opportunity shown (once per mount)
  useEffect(() => {
    if (!hasTrackedView.current) {
      affiliateAnalytics.trackOpportunityShown(opportunity, position);
      hasTrackedView.current = true;
    }
  }, [opportunity, position]);

  const handleClick = async () => {
    const viewDuration = (Date.now() - viewStartTime) / 1000; // seconds
    await affiliateAnalytics.trackOpportunityClicked(
      opportunity,
      position,
      viewDuration,
    );

    // Open affiliate link in new tab
    window.open(opportunity.dataPoints.affiliateLink || '#', '_blank');
  };

  const hasSavingsAmount = opportunity.savings > 0;
  const savingsDisplay = (opportunity.savings / 100).toFixed(2);
  const confidencePercent = (opportunity.confidence * 100).toFixed(0);
  const isEven = position % 2 === 1; // position is 0-indexed, so odd positions are even cards

  // Format timeframe for display
  const timeframeLabel =
    {
      monthly: '/mo',
      annual: '/year',
      'one-time': 'one-time',
      lifetime: 'lifetime',
    }[opportunity.timeframe] || '/year';

  return (
    <IonCard className={`opportunity-card ${isEven ? 'alternate-bg' : ''}`}>
      <IonCardHeader>
        <div className="opportunity-header">
          <div className="opportunity-title-section">
            <IonCardTitle>
              {opportunity.dataPoints.name || 'Special Offer'}
            </IonCardTitle>
            <IonCardSubtitle>
              {opportunity.dataPoints.category || 'Financial Product'}
            </IonCardSubtitle>
          </div>
          <div className="opportunity-badges">
            {hasSavingsAmount && (
              <IonBadge color="success" className="savings-badge">
                ${savingsDisplay}
                {timeframeLabel}
              </IonBadge>
            )}
            {opportunity.confidence >= 0.8 && (
              <IonBadge color="primary" className="confidence-badge">
                {confidencePercent}% match
              </IonBadge>
            )}
          </div>
        </div>
      </IonCardHeader>

      <IonCardContent>
        <p className="opportunity-message">{opportunity.message}</p>

        {opportunity.savingsCalc && (
          <div className="savings-calculation">
            <IonText color="medium">
              <small>
                <strong>How we calculated this:</strong>{' '}
                {opportunity.savingsCalc}
              </small>
            </IonText>
          </div>
        )}

        {opportunity.reason && (
          <div className="opportunity-reason">
            <IonText color="medium">
              <small>{opportunity.reason}</small>
            </IonText>
          </div>
        )}

        <div className="opportunity-actions">
          <IonButton
            expand="block"
            color="primary"
            onClick={handleClick}
            className="learn-more-button"
          >
            <IonIcon slot="start" icon={openOutline} />
            Learn More
          </IonButton>
        </div>
      </IonCardContent>
    </IonCard>
  );
};

export const OpportunitiesWidget: React.FC<OpportunitiesWidgetProps> = ({
  opportunities,
  loading = false,
  error = null,
}) => {
  if (loading) {
    return (
      <div className="opportunities-widget loading">
        <IonCard>
          <IonCardContent className="loading-state">
            <IonSpinner name="crescent" />
            <p>Analyzing your budget for savings opportunities...</p>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  if (error) {
    return (
      <div className="opportunities-widget error">
        <IonCard color="danger">
          <IonCardContent>
            <IonText color="danger">
              <h3>Unable to load opportunities</h3>
              <p>{error}</p>
            </IonText>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  if (opportunities.length === 0) {
    return (
      <div className="opportunities-widget empty">
        <IonCard>
          <IonCardContent className="empty-state">
            <IonIcon
              icon={checkmarkCircle}
              color="success"
              className="empty-icon"
            />
            <h3>You're all set!</h3>
            <p>
              No new opportunities found. Check back later as your budget
              evolves.
            </p>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  const totalPotentialSavings = opportunities.reduce(
    (sum, opp) => sum + (opp.savings || 0),
    0,
  );

  // Group opportunities by category and sort by confidence within each group
  const opportunitiesByCategory = opportunities.reduce(
    (acc, opp) => {
      const category = opp.dataPoints.category || 'Other';
      if (!acc[category]) {
        acc[category] = [];
      }
      acc[category].push(opp);
      return acc;
    },
    {} as Record<string, OpportunityResult[]>,
  );

  // Sort opportunities within each category by confidence
  Object.keys(opportunitiesByCategory).forEach((category) => {
    opportunitiesByCategory[category].sort(
      (a, b) => b.confidence - a.confidence,
    );
  });

  // Sort categories by total potential savings (descending)
  const sortedCategories = Object.keys(opportunitiesByCategory).sort((a, b) => {
    const totalA = opportunitiesByCategory[a].reduce(
      (sum, opp) => sum + (opp.savings || 0),
      0,
    );
    const totalB = opportunitiesByCategory[b].reduce(
      (sum, opp) => sum + (opp.savings || 0),
      0,
    );
    return totalB - totalA;
  });

  // Category display names
  const categoryDisplayNames: Record<string, string> = {
    banking: 'Banking',
    loans: 'Loans & Refinancing',
    investing: 'Investing',
    subscriptions: 'Subscriptions',
    debt: 'Debt Management',
    tax: 'Tax Services',
    business: 'Business Services',
    Other: 'Other',
  };

  let globalPosition = 0;

  return (
    <div className="opportunities-widget">
      <div className="opportunities-summary">
        <IonCard className="summary-card">
          <IonCardContent>
            <div className="summary-content">
              <div>
                <IonText color="medium">
                  <small>Estimated Annual Savings</small>
                </IonText>
                <h2 className="total-savings">
                  ${(totalPotentialSavings / 100).toFixed(2)}/year
                </h2>
              </div>
              <div>
                <IonText color="medium">
                  <small>Opportunities Found</small>
                </IonText>
                <h2 className="opportunity-count">{opportunities.length}</h2>
              </div>
            </div>
          </IonCardContent>
        </IonCard>
      </div>

      <div className="affiliate-disclosure">
        <IonText color="medium">
          <strong>Note:</strong> Savings are estimates based on your current
          budget data. Actual savings may vary depending on specific terms,
          conditions, and your usage. We may earn a commission from any of the
          links below.
        </IonText>
      </div>

      <div className="opportunities-list">
        {sortedCategories.map((category) => (
          <div key={category} className="opportunity-category-group">
            <h3 className="category-header">
              {categoryDisplayNames[category] || category}
            </h3>
            <div className="category-opportunities">
              {opportunitiesByCategory[category].map((opportunity) => {
                const position = globalPosition++;
                return (
                  <OpportunityCard
                    key={opportunity.id}
                    opportunity={opportunity}
                    position={position}
                  />
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};

export default OpportunitiesWidget;
