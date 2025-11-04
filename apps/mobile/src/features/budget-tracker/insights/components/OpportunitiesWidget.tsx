/**
 * OpportunitiesWidget
 *
 * Displays affiliate opportunities with deterministic or AI-enhanced matching.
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
  IonProgressBar,
} from '@ionic/react';
import { openOutline, checkmarkCircle } from 'ionicons/icons';
import type { OpportunityResult } from '@/api/opportunities.api';
import { affiliateAnalytics } from '@/services/affiliate-analytics.service';
import { NumberUtils } from '@/core/utils/NumberUtils';
import './OpportunitiesWidget.scss';

interface OpportunitiesWidgetProps {
  opportunities: OpportunityResult[];
  loading?: boolean;
  error?: string | null;
  mode: 'deterministic' | 'ai-enhanced';
}

interface OpportunityCardProps {
  opportunity: OpportunityResult;
  position: number;
  mode: 'deterministic' | 'ai-enhanced';
}

const OpportunityCard: React.FC<OpportunityCardProps> = ({
  opportunity,
  position,
  mode,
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

  const confidencePercent = (opportunity.confidence * 100).toFixed(0);
  const isEven = position % 2 === 1; // position is 0-indexed, so odd positions are even cards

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

const LoadingState: React.FC = () => {
  const [elapsedSeconds, setElapsedSeconds] = useState(0);
  const maxSeconds = 30;

  useEffect(() => {
    const interval = setInterval(() => {
      setElapsedSeconds((prev) => {
        if (prev >= maxSeconds) {
          return maxSeconds;
        }
        return prev + 0.1; // Update every 100ms
      });
    }, 100);

    return () => clearInterval(interval);
  }, []);

  const progress = Math.min(elapsedSeconds / maxSeconds, 1);
  const percentage = Math.round(progress * 100);

  return (
    <div className="opportunities-widget loading">
      <IonCard>
        <IonCardContent className="loading-state">
          <IonSpinner name="crescent" />
          <p>Analyzing your budget for savings opportunities...</p>
          <div className="progress-container">
            <IonProgressBar value={progress} />
            <IonText color="medium">
              <small>{percentage}%</small>
            </IonText>
          </div>
        </IonCardContent>
      </IonCard>
    </div>
  );
};

export const OpportunitiesWidget: React.FC<OpportunitiesWidgetProps> = ({
  opportunities,
  loading = false,
  error = null,
  mode,
}) => {
  const [selectedCategory, setSelectedCategory] = useState<string>('all');

  if (loading) {
    return <LoadingState />;
  }

  if (error) {
    return (
      <div className="opportunities-widget error">
        <IonCard className="error-card">
          <IonCardContent className="error-content">
            <div className="error-icon">ℹ️</div>
            <h3>Unable to Load Opportunities</h3>
            <p>
              We're having trouble analyzing your budget right now. This is
              usually temporary and often resolves itself in a few moments.
            </p>
            <IonButton
              expand="block"
              fill="outline"
              color="primary"
              onClick={() => window.location.reload()}
              className="retry-button"
            >
              Retry
            </IonButton>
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

  // Get unique categories for filter
  const categories = Array.from(
    new Set(
      opportunities.map(
        (opp) => opp.dataPoints.category || 'Other',
      ) as string[],
    ),
  ).sort();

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

  // Filter opportunities by selected category
  const filteredOpportunities =
    selectedCategory === 'all'
      ? opportunities
      : opportunities.filter(
          (opp) => (opp.dataPoints.category || 'Other') === selectedCategory,
        );

  // Sort by confidence (descending)
  const sortedOpportunities = [...filteredOpportunities].sort((a, b) => {
    return b.confidence - a.confidence;
  });

  return (
    <div className="opportunities-widget">
      <div className="affiliate-disclosure">
        <IonText color="medium">
          {mode === 'ai-enhanced' ? (
            <>
              <strong>Disclaimer:</strong> Savings estimates are generated by Google
              AI (Gemini) analyzing your budget data within Google Cloud Platform,
              where your data is already securely hosted. No additional data is
              collected or shared beyond Google's infrastructure for this analysis.
              Actual savings may vary based on product terms, conditions,
              eligibility requirements, and individual usage patterns. We may earn
              affiliate commissions from qualifying actions through the links
              provided.
            </>
          ) : (
            <>
              <strong>Disclaimer:</strong> Opportunities are matched based on your
              budget data. Actual savings may vary based on product terms,
              conditions, eligibility requirements, and individual usage patterns.
              We may earn affiliate commissions from qualifying actions through
              the links provided.
            </>
          )}
        </IonText>
      </div>

      {categories.length >= 1 && (
        <div className="category-filter">
          <IonChip
            color={selectedCategory === 'all' ? 'primary' : 'medium'}
            onClick={() => setSelectedCategory('all')}
          >
            All ({opportunities.length})
          </IonChip>
          {categories.map((category) => {
            const count = opportunities.filter(
              (opp) =>
                (opp.dataPoints.category || 'Other') === category,
            ).length;
            return (
              <IonChip
                key={category}
                color={
                  selectedCategory === category ? 'primary' : 'medium'
                }
                onClick={() => setSelectedCategory(category)}
              >
                {categoryDisplayNames[category] || category} ({count})
              </IonChip>
            );
          })}
        </div>
      )}

      <div className="opportunities-list">
        {sortedOpportunities.map((opportunity, index) => (
          <OpportunityCard
            key={opportunity.id}
            opportunity={opportunity}
            position={index}
            mode={mode}
          />
        ))}
      </div>
    </div>
  );
};

export default OpportunitiesWidget;
