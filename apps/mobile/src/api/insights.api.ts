/**
 * Insights API Client
 *
 * Handles all API calls for AI-powered financial insights.
 * Single Responsibility: Network communication for insights feature.
 */

import { buildApiUrl } from '@/config/api';
import { auth } from '@/core/config/firebase-config';

/**
 * Get authentication token for API requests
 */
async function getAuthToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User not authenticated');
  }
  return user.getIdToken();
}

// ====================================================================
// TYPES
// ====================================================================

export interface FinancialInsightsResponse {
  insights: string[];
  generatedAt: string;
}

export interface OpportunityResult {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  savings: number; // User's actual savings in cents
  savingsCalc: string; // Explanation of how savings were calculated
  timeframe: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, any>;
}

export interface CombinedAnalysisResponse {
  insights: string[];
  opportunities: OpportunityResult[];
  generatedAt: string;
  cacheExpiry: string;
}

// ====================================================================
// API METHODS
// ====================================================================

/**
 * Get AI-generated financial insights for a budget
 * Returns creative bullet points analyzing trends, risks, and opportunities
 */
export async function getFinancialInsights(
  budgetId: string
): Promise<FinancialInsightsResponse> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/insights/financial-summary'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ budgetId })
  });

  if (!response.ok) {
    throw new Error(`Failed to get insights: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get combined analysis (insights + opportunities) in a single AI request
 * This reduces AI costs by 50% and ensures data consistency
 * Results should be cached for 24 hours using the cacheExpiry field
 */
export async function getCombinedAnalysis(
  budgetId: string
): Promise<CombinedAnalysisResponse> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/insights/analyze'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ budgetId })
  });

  if (!response.ok) {
    throw new Error(`Failed to get combined analysis: ${response.statusText}`);
  }

  return await response.json();
}
