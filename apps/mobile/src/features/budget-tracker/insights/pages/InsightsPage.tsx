/**
 * InsightsPage
 *
 * Main page for displaying AI-powered financial insights and affiliate opportunities.
 * Single Responsibility: Orchestrate data fetching and render insights UI.
 */

import React, { useState, useEffect } from 'react';
import {
  IonContent,
  IonPage,
  IonSegment,
  IonSegmentButton,
  IonLabel,
  IonToolbar,
} from '@ionic/react';
import { useParams } from 'react-router-dom';
import AppHeader from '@/core/components/AppHeader/AppHeader';
import OpportunitiesWidget from '../components/OpportunitiesWidget';
import InsightsWidget from '../components/InsightsWidget';
import {
  getCombinedAnalysis,
  type CombinedAnalysisResponse,
} from '@/api/insights.api';
import './InsightsPage.scss';

interface RouteParams {
  budgetId: string;
}

const InsightsPage: React.FC = () => {
  const { budgetId } = useParams<RouteParams>();

  const [segment, setSegment] = useState<'opportunities' | 'insights'>(
    'opportunities',
  );
  const [combinedData, setCombinedData] = useState<CombinedAnalysisResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  /**
   * Load combined analysis (insights + opportunities) from single endpoint
   * Caches results in localStorage for 24 hours
   */
  const loadCombinedAnalysis = async (forceRefresh = false) => {
    if (!budgetId) return;

    setLoading(true);
    setError(null);

    try {
      // Define cache key for this budget
      const cacheKey = `combined-analysis-${budgetId}`;

      // Check localStorage cache first (24-hour TTL managed by backend)
      if (!forceRefresh) {
        const cachedString = localStorage.getItem(cacheKey);
        if (cachedString) {
          try {
            const cached: CombinedAnalysisResponse = JSON.parse(cachedString);

            // Check if cache is still valid (backend provides expiry)
            if (cached.cacheExpiry && new Date(cached.cacheExpiry) > new Date()) {
              console.log('[Combined Analysis] Using cached data, expires:', cached.cacheExpiry);
              setCombinedData(cached);
              setLoading(false);
              return;
            } else {
              console.log('[Combined Analysis] Cache expired, fetching fresh data');
              localStorage.removeItem(cacheKey);
            }
          } catch (parseError) {
            console.warn('[Combined Analysis] Failed to parse cache, fetching fresh data');
            localStorage.removeItem(cacheKey);
          }
        }
      }

      // Fetch fresh data from backend
      console.log('[Combined Analysis] Fetching from API for budgetId:', budgetId);
      const data = await getCombinedAnalysis(budgetId);

      console.log('[Combined Analysis] Received:', {
        insights: data.insights.length,
        opportunities: data.opportunities.length,
        cacheExpiry: data.cacheExpiry
      });

      // Store in state
      setCombinedData(data);

      // Cache in localStorage (24-hour TTL from backend)
      localStorage.setItem(cacheKey, JSON.stringify(data));

    } catch (err) {
      console.error('Failed to load combined analysis:', err);
      setError(
        err instanceof Error ? err.message : 'Failed to load analysis',
      );
    } finally {
      setLoading(false);
    }
  };

  // Load combined analysis on mount
  useEffect(() => {
    loadCombinedAnalysis();
  }, [budgetId]);

  return (
    <IonPage>
      <AppHeader
        additionalToolbar={
          <IonToolbar>
            <IonSegment
              value={segment}
              onIonChange={(e) => setSegment(e.detail.value as any)}
            >
              <IonSegmentButton value="opportunities">
                <IonLabel>Opportunities</IonLabel>
              </IonSegmentButton>
              <IonSegmentButton value="insights">
                <IonLabel>Insights</IonLabel>
              </IonSegmentButton>
            </IonSegment>
          </IonToolbar>
        }
      />

      <IonContent fullscreen className="insights-page">

        <div className="insights-container">
          {segment === 'opportunities' && (
            <div className="opportunities-section">
              <div className="section-header">
                <h2>Savings Opportunities</h2>
                <p className="section-description">
                  AI-powered recommendations based on your budget
                </p>
              </div>

              <OpportunitiesWidget
                opportunities={
                  combinedData?.opportunities.filter((o) => o.triggered) || []
                }
                loading={loading}
                error={error}
              />
            </div>
          )}

          {segment === 'insights' && (
            <div className="insights-section">
              <div className="section-header">
                <h2>Financial Insights</h2>
                <p className="section-description">
                  AI-powered analysis of your spending and savings
                </p>
              </div>

              <InsightsWidget
                insights={combinedData?.insights || []}
                loading={loading}
                error={error}
              />
            </div>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
};

export default InsightsPage;
