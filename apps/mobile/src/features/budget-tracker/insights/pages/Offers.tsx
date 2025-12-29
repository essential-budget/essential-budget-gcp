/**
 * OffersPage
 *
 * Displays affiliate offers using deterministic matching
 * with optional AI enhancement after user consent.
 *
 * Single Responsibility: Orchestrate offer detection and render UI.
 */

import React, { useState, useEffect } from 'react';
import { IonContent, IonText } from '@ionic/react';
import { sparklesOutline } from 'ionicons/icons';
import { Icon } from '@/core/components/Icon';
import { useParams } from 'react-router-dom';
import { useAppHeaderConfig } from '@/core/components/AppHeader/AppHeaderContext';
import OffersWidget from '../components/OffersWidget';
import AIConsentModal from '../components/AIConsentModal';
import {
  detectDeterministicOffers,
  detectAIEnhancedOffers,
  updateAIConsent,
  type OfferResult,
  type OfferSummary,
} from '@/api/offers.api';
import './OffersPage.scss';

interface RouteParams {
  budgetId: string;
}

const OffersPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();
  const { setConfig } = useAppHeaderConfig();

  const [offers, setOffers] = useState<OfferResult[]>([]);
  const [_summary, setSummary] = useState<OfferSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'deterministic' | 'ai-enhanced'>(
    'deterministic',
  );
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [_hasAIConsent, setHasAIConsent] = useState(false);

  /**
   * Load deterministic offers (no AI, no consent required)
   */
  const loadDeterministicOffers = async () => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      console.log(
        '[Offers] Loading deterministic offers for budget:',
        budgetId,
      );
      const result = await detectDeterministicOffers(budgetId);
      setOffers(result.offers);
      setSummary(result.summary);
      setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');
    } catch (err) {
      console.error('Failed to load deterministic offers:', err);
      setError(err instanceof Error ? err.message : 'Failed to load offers');
    } finally {
      setLoading(false);
    }
  };

  /**
   * Load AI-enhanced offers (requires consent)
   */
  const loadAIEnhancedOffers = async () => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      console.log('[Offers] Loading AI-enhanced offers for budget:', budgetId);
      const result = await detectAIEnhancedOffers(budgetId);
      console.log('[Offers] Backend response:', {
        usedAI: result.usedAI,
        method: result.method,
        offersCount: result.offers.length,
      });
      setOffers(result.offers);
      setSummary(result.summary);
      setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');
      console.log(
        '[Offers] Mode set to:',
        result.usedAI ? 'ai-enhanced' : 'deterministic',
      );
    } catch (err) {
      console.error('Failed to load AI-enhanced offers:', err);

      // If error is consent-related, show consent modal
      if (err instanceof Error && err.message.includes('consent')) {
        setShowConsentModal(true);
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to load AI offers',
        );
      }
    } finally {
      setLoading(false);
    }
  };

  /**
   * Handle user accepting AI consent
   */
  const handleAcceptConsent = async (dontAskAgain: boolean) => {
    try {
      // Save consent
      console.log('[AI Consent] Saving consent...');
      await updateAIConsent(dontAskAgain);
      console.log('[AI Consent] Consent saved successfully');
      setHasAIConsent(true);

      // Close modal
      setShowConsentModal(false);

      // Load AI-enhanced offers
      console.log('[AI Consent] Loading AI-enhanced offers...');
      await loadAIEnhancedOffers();
    } catch (err) {
      console.error('Failed to update consent or load AI offers:', err);
      setError('Failed to enable AI enhancement');
    }
  };

  /**
   * Handle user requesting AI enhancement
   */
  const handleRequestAI = () => {
    // Always show consent modal first
    setShowConsentModal(true);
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
            <h2>Personalized Offers</h2>
            <p className="section-description">
              {mode === 'deterministic' ? (
                <IonText color="medium">
                  <a onClick={handleRequestAI} className="ai-link">
                    <Icon ionIcon={sparklesOutline} /> Try AI analysis
                  </a>
                </IonText>
              ) : (
                'AI-enhanced recommendations personalized for you'
              )}
            </p>
          </div>

          <OffersWidget
            offers={offers}
            loading={loading}
            error={error}
            mode={mode}
          />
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
