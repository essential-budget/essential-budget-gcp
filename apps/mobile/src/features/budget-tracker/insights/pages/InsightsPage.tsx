/**
 * InsightsPage (Opportunities Only)
 *
 * Displays affiliate savings opportunities using deterministic matching
 * with optional AI enhancement after user consent.
 *
 * Single Responsibility: Orchestrate opportunity detection and render UI.
 *
 * NOTE: Financial Insights segment removed due to legal risk of AI-generated
 * financial advice. This page now focuses solely on affiliate opportunities.
 */

import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonPage,
  IonIcon,
  IonText,
} from '@ionic/react';
import { sparklesOutline } from 'ionicons/icons';
import { useParams } from 'react-router-dom';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import OpportunitiesWidget from '../components/OpportunitiesWidget';
import AIConsentModal from '../components/AIConsentModal';
import {
  detectDeterministicOpportunities,
  detectAIEnhancedOpportunities,
  updateAIConsent,
  type OpportunityResult,
  type OpportunitySummary,
} from '@/api/opportunities.api';
import './InsightsPage.scss';

interface RouteParams {
  budgetId: string;
}

const InsightsPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();

  const [opportunities, setOpportunities] = useState<OpportunityResult[]>([]);
  const [summary, setSummary] = useState<OpportunitySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<'deterministic' | 'ai-enhanced'>('deterministic');
  const [showConsentModal, setShowConsentModal] = useState(false);
  const [hasAIConsent, setHasAIConsent] = useState(false);

  /**
   * Load deterministic opportunities (no AI, no consent required)
   */
  const loadDeterministicOpportunities = async () => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      console.log('[Opportunities] Loading deterministic opportunities for budget:', budgetId);
      const result = await detectDeterministicOpportunities(budgetId);
      setOpportunities(result.opportunities);
      setSummary(result.summary);
      setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');
    } catch (err) {
      console.error('Failed to load deterministic opportunities:', err);
      setError(
        err instanceof Error ? err.message : 'Failed to load opportunities',
      );
    } finally {
      setLoading(false);
    }
  };

  /**
   * Load AI-enhanced opportunities (requires consent)
   */
  const loadAIEnhancedOpportunities = async () => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      console.log('[Opportunities] Loading AI-enhanced opportunities for budget:', budgetId);
      const result = await detectAIEnhancedOpportunities(budgetId);
      console.log('[Opportunities] Backend response:', {
        usedAI: result.usedAI,
        method: result.method,
        opportunitiesCount: result.opportunities.length
      });
      setOpportunities(result.opportunities);
      setSummary(result.summary);
      setMode(result.usedAI ? 'ai-enhanced' : 'deterministic');
      console.log('[Opportunities] Mode set to:', result.usedAI ? 'ai-enhanced' : 'deterministic');
    } catch (err) {
      console.error('Failed to load AI-enhanced opportunities:', err);

      // If error is consent-related, show consent modal
      if (err instanceof Error && err.message.includes('consent')) {
        setShowConsentModal(true);
      } else {
        setError(
          err instanceof Error ? err.message : 'Failed to load AI opportunities',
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

      // Load AI-enhanced opportunities
      console.log('[AI Consent] Loading AI-enhanced opportunities...');
      await loadAIEnhancedOpportunities();
    } catch (err) {
      console.error('Failed to update consent or load AI opportunities:', err);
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

  // Load deterministic opportunities on mount
  useEffect(() => {
    loadDeterministicOpportunities();
  }, [budgetId]);

  return (
    <IonPage>
      <AppHeader />

      <IonContent fullscreen className="insights-page">
        <div className="opportunities-container">
          <div className="section-header">
            <h2>Savings Opportunities</h2>
            <p className="section-description">
              {mode === 'deterministic' ? (
                <IonText color="medium">
                  Want more personalized recommendations?{' '}
                  <a onClick={handleRequestAI} className="ai-link">
                    <IonIcon icon={sparklesOutline} /> Try AI analysis
                  </a>
                </IonText>
              ) : (
                'AI-enhanced recommendations personalized for you'
              )}
            </p>
          </div>

          <OpportunitiesWidget
            opportunities={opportunities}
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
    </IonPage>
  );
};

export default InsightsPage;
