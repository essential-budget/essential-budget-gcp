/**
 * OffersPage (Picks)
 *
 * Displays personalized Amazon category links based on spending patterns.
 * Supports optional AI enhancement for better matching.
 *
 * Single Responsibility: Orchestrate category recommendations and render UI.
 */

import React, { useState, useEffect } from 'react';
import { IonContent } from '@ionic/react';
import { useAppToast } from '@/core/hooks/useAppToast';
import { useParams } from 'react-router-dom';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import AIConsentModal from '../components/AIConsentModal';
import {
  detectDeterministicOffers,
  detectAIEnhancedOffers,
  updateAIConsent,
  type AmazonCategory,
} from '@/api/offers.api';
import { AmazonCategoryCard } from '../components/AmazonCategoryCard';
import { affiliateAnalytics } from '@/services/affiliate-analytics.service';
import { LegalText } from '@/core/components/LegalText';
import './OffersPage.scss';

interface RouteParams {
  budgetId: string;
}

const OffersPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();
  const { present: presentToast } = useAppToast();

  const [amazonCategories, setAmazonCategories] = useState<AmazonCategory[]>(
    [],
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'deterministic' | 'ai-enhanced'>(
    'deterministic',
  );
  const [showConsentModal, setShowConsentModal] = useState(false);

  /**
   * Load category recommendations (no AI, no consent required)
   */
  const loadDeterministicOffers = async () => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      const result = await detectDeterministicOffers(budgetId);
      setAmazonCategories(result.amazonCategories);
      setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');
    } catch (err) {
      console.error('Failed to load picks:', err);
      setError(err instanceof Error ? err.message : 'Failed to load picks');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle user accepting AI consent
   * Note: Modal closes itself after this promise resolves
   */
  const handleAcceptConsent = async (dontAskAgain: boolean) => {
    if (!budgetId) return;

    // Save consent
    await updateAIConsent(dontAskAgain);

    // Call AI-enhanced endpoint directly to get result for feedback
    const result = await detectAIEnhancedOffers(budgetId);

    // Update state with results
    setAmazonCategories(result.amazonCategories);
    setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');

    if (result.amazonCategories.length > 0) {
      await presentToast({
        message: 'AI analysis complete!',
        color: 'success',
        duration: 3000,
      });
    } else {
      await presentToast({
        message:
          'AI analysis complete. Add more budget items for better matches.',
        color: 'primary',
        duration: 3000,
      });
    }

    // Modal state cleanup (modal already closed by AIConsentModal)
    setShowConsentModal(false);
  };

  /**
   * Handle user requesting AI enhancement
   */
  // const handleRequestAI = () => {
  //   // Always show consent modal first
  //   setShowConsentModal(true);
  // };

  /**
   * Track Amazon category click
   */
  const handleAmazonCategoryClick = (category: AmazonCategory) => {
    affiliateAnalytics.trackAmazonCategoryClick(
      budgetId || '',
      category.name,
      category.matchedUserCategory,
    );
  };

  // Load deterministic offers on mount
  useEffect(() => {
    loadDeterministicOffers();
  }, [budgetId]);

  // Configure the shared AppHeader (no search on offers page)
  useEffect(() => {
    setConfig({});
  }, [setConfig]);

  // Clear config on unmount
  useEffect(() => {
    return () => {
      setConfig({});
    };
  }, [setConfig]);

  return (
    <IonContent fullscreen className="offers-page">
      <div className="offers-container">
        <div className="section-header">
          <h2>Picks</h2>
          {mode === 'ai-enhanced' && (
            <p className="section-description">
              AI-enhanced recommendations personalized for you
            </p>
          )}
        </div>

        <p className="affiliate-explanation">
          <LegalText>
            Your support through these links keeps Essential Budget free and
            continuously improving. As an Amazon Associate we earn from qualifying
            purchases at no extra cost to you. Thank you for being part of our
            journey to make budgeting accessible to all.
          </LegalText>
        </p>

        {loading ? (
          <div className="loading-state">Loading picks...</div>
        ) : error ? (
          <div className="error-state">{error}</div>
        ) : amazonCategories.length > 0 ? (
          <div className="amazon-categories-grid">
            {amazonCategories.map((category, index) => (
              <AmazonCategoryCard
                key={category.id}
                category={category}
                index={index}
                onClickTracked={handleAmazonCategoryClick}
              />
            ))}
          </div>
        ) : (
          <div className="empty-state">
            No picks yet. Add more items to your budget to see personalized
            picks.
          </div>
        )}
      </div>

      <AIConsentModal
        isOpen={showConsentModal}
        onClose={() => setShowConsentModal(false)}
        onAccept={handleAcceptConsent}
      />
    </IonContent>
  );
};

export default OffersPage;
