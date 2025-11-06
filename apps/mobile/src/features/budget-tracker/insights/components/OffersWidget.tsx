/**
 * OffersWidget
 *
 * Displays affiliate offers with deterministic or AI-enhanced matching.
 * Single Responsibility: Render and track offer interactions.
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
import type { OfferResult } from '@/api/offers.api';
import { affiliateAnalytics } from '@/services/affiliate-analytics.service';
import { NumberUtils } from '@/core/utils/NumberUtils';
import './OffersWidget.scss';

interface OffersWidgetProps {
  offers: OfferResult[];
  loading?: boolean;
  error?: string | null;
  mode: 'deterministic' | 'ai-enhanced';
}

interface OfferCardProps {
  offer: OfferResult;
  position: number;
  mode: 'deterministic' | 'ai-enhanced';
}

const OfferCard: React.FC<OfferCardProps> = ({ offer, position, mode }) => {
  const [viewStartTime] = useState(Date.now());
  const hasTrackedView = useRef(false);

  // Track offer shown (once per mount)
  useEffect(() => {
    if (!hasTrackedView.current) {
      affiliateAnalytics.trackOfferShown(offer, position);
      hasTrackedView.current = true;
    }
  }, [offer, position]);

  const handleClick = async () => {
    const viewDuration = (Date.now() - viewStartTime) / 1000; // seconds
    await affiliateAnalytics.trackOfferClicked(offer, position, viewDuration);

    // Open affiliate link in new tab
    window.open(offer.dataPoints.affiliateLink || '#', '_blank');
  };

  const confidencePercent = (offer.confidence * 100).toFixed(0);
  const isEven = position % 2 === 1; // position is 0-indexed, so odd positions are even cards

  return (
    <IonCard className={`offer-card ${isEven ? 'alternate-bg' : ''}`}>
      <IonCardHeader>
        <div className="offer-header">
          <div className="offer-title-section">
            <IonCardTitle>
              {offer.dataPoints.name || 'Special Offer'}
            </IonCardTitle>
            <IonCardSubtitle>
              {offer.dataPoints.category || 'Financial Product'}
            </IonCardSubtitle>
          </div>
          <div className="offer-badges">
            {offer.confidence >= 0.8 && (
              <IonBadge color="primary" className="confidence-badge">
                {confidencePercent}% match
              </IonBadge>
            )}
          </div>
        </div>
      </IonCardHeader>

      <IonCardContent>
        <p className="offer-message">{offer.message}</p>

        <div className="offer-actions">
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
    <div className="offers-widget loading">
      <IonCard>
        <IonCardContent className="loading-state">
          <IonSpinner name="crescent" />
          <p>Analyzing your budget for offers...</p>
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

export const OffersWidget: React.FC<OffersWidgetProps> = ({
  offers,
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
      <div className="offers-widget error">
        <IonCard className="error-card">
          <IonCardContent className="error-content">
            <div className="error-icon">ℹ️</div>
            <h3>Unable to Load Offers</h3>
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

  if (offers.length === 0) {
    return (
      <div className="offers-widget empty">
        <IonCard>
          <IonCardContent className="empty-state">
            <IonIcon
              icon={checkmarkCircle}
              color="success"
              className="empty-icon"
            />
            <h3>You're all set!</h3>
            <p>No new offers found. Check back later as your budget evolves.</p>
          </IonCardContent>
        </IonCard>
      </div>
    );
  }

  // Get unique categories for filter
  const categories = Array.from(
    new Set(
      offers.map((opp) => opp.dataPoints.category || 'Other') as string[],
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

  // Filter offers by selected category
  const filteredOffers =
    selectedCategory === 'all'
      ? offers
      : offers.filter(
          (opp) => (opp.dataPoints.category || 'Other') === selectedCategory,
        );

  // Sort by confidence (descending)
  const sortedOffers = [...filteredOffers].sort((a, b) => {
    return b.confidence - a.confidence;
  });

  return (
    <div className="offers-widget">
      <div className="affiliate-disclosure">
        <IonText color="medium">
          {mode === 'ai-enhanced' ? (
            <>
              <strong>Disclaimer:</strong> Savings estimates are generated by
              Google AI (Gemini) analyzing your budget data within Google Cloud
              Platform, where your data is already securely hosted. No
              additional data is collected or shared beyond Google's
              infrastructure for this analysis. Actual savings may vary based on
              product terms, conditions, eligibility requirements, and
              individual usage patterns. We may earn affiliate commissions from
              qualifying actions through the links provided.
            </>
          ) : (
            <>
              <strong>Disclaimer:</strong> Offers are matched based on your
              budget data. Actual savings may vary based on product terms,
              conditions, eligibility requirements, and individual usage
              patterns. We may earn affiliate commissions from qualifying
              actions through the links provided.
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
            All ({offers.length})
          </IonChip>
          {categories.map((category) => {
            const count = offers.filter(
              (opp) => (opp.dataPoints.category || 'Other') === category,
            ).length;
            return (
              <IonChip
                key={category}
                color={selectedCategory === category ? 'primary' : 'medium'}
                onClick={() => setSelectedCategory(category)}
              >
                {categoryDisplayNames[category] || category} ({count})
              </IonChip>
            );
          })}
        </div>
      )}

      <div className="offers-list">
        {sortedOffers.map((offer, index) => (
          <OfferCard
            key={offer.id}
            offer={offer}
            position={index}
            mode={mode}
          />
        ))}
      </div>
    </div>
  );
};

export default OffersWidget;
