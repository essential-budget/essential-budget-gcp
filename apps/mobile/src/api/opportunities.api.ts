/**
 * Opportunities API Client
 *
 * Handles all API calls for affiliate opportunity detection and analytics.
 * Single Responsibility: Network communication for opportunities feature.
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

export interface OpportunityDataPoint {
  id: string;
  nm: string;
  amt: number;
  sts: 'S' | 'P' | 'R';
  account?: {
    nm: string;
    bal: number;
  };
  totals?: Array<{
    nm: string;
    bal: number;
  }>;
  category?: {
    nm: string;
    typ: 'I' | 'E' | 'T';
  };
  schedule?: {
    amt: number;
    rep: boolean;
  };
  bnk?: string;
}

export interface OpportunityResult {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  purposeCategory?: string; // Groups similar opportunities (e.g., "subscription-management")
  savings: number; // User's actual savings in cents
  savingsCalc: string; // Explanation of how savings were calculated
  timeframe: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, any>;
}

export interface OpportunitySummary {
  totalOpportunitiesFound: number;
  totalPotentialCommission: number;
  totalConservativeSavings: number;
  categoriesTriggered: string[];
  checkingBalance?: number;
  savingsBalance?: number;
  monthlyIncome?: number;
  monthlyExpenses?: number;
  monthlySurplus?: number;
  subscriptionCount?: number;
  businessIncomeDetected?: boolean;
  debtPaymentsDetected?: boolean;
}

export interface AnalysisResponse {
  opportunities: OpportunityResult[];
  summary: OpportunitySummary;
}

export interface AffiliateProgram {
  id: string;
  name: string;
  partner: string;
  category: string;
  description: string;
  commission: {
    amount: number;
    type: string;
    recurringMonths: number | null;
  };
  messageTemplate: string;
  affiliateLink: string;
  uiPriority: number;
}

export interface AnalyticsEvent {
  affiliateId: string;
  eventType: 'opportunity_shown' | 'opportunity_clicked' | 'opportunity_dismissed' | 'conversion_reported';
  context?: Record<string, any>;
  sessionId?: string;
}

export interface PerformanceMetric {
  affiliate_id: string;
  name: string;
  category: string;
  commission_amount: number;
  tier: number;
  impressions: number;
  clicks: number;
  dismissals: number;
  conversions: number;
  ctr_percent: number;
  conversion_percent: number;
  avg_confidence: number;
  avg_position: number;
  avg_view_duration_seconds: number;
  estimated_revenue: number;
}

export interface UserEngagement {
  shown_count: number;
  click_count: number;
  unique_opportunities_seen: number;
  engagement_rate: number;
  engagement_segment: 'high' | 'medium' | 'low' | 'new';
}

export interface OverallStats {
  total_impressions: number;
  total_clicks: number;
  total_conversions: number;
  avg_ctr: number;
}

export interface AnalyticsInsights {
  topPerformers: Array<{
    affiliate_id: string;
    name: string;
    category: string;
    ctr_percent: number;
    impressions: number;
    clicks: number;
    estimated_revenue: number;
  }>;
  underperformers: Array<{
    affiliate_id: string;
    name: string;
    category: string;
    ctr_percent: number;
    impressions: number;
    clicks: number;
    avg_confidence: number;
  }>;
  userEngagement: UserEngagement;
  overallStats: OverallStats;
}

// ====================================================================
// API METHODS
// ====================================================================

/**
 * Detect opportunities for a budget
 *
 * **Consolidated endpoint** - Backend automatically:
 * 1. Runs deterministic matching (always, fast, free)
 * 2. Enhances with AI if user consented (slower, costs money, better results)
 *
 * @param budgetId - Budget to analyze
 * @returns Full response with opportunities and summary
 */
export async function detectDeterministicOpportunities(
  budgetId: string
): Promise<{
  opportunities: OpportunityResult[];
  summary: OpportunitySummary;
  method: string;
  usedAI: boolean;
}> {
  const token = await getAuthToken();
  const response = await fetch(
    buildApiUrl('/api/opportunities/analyze'),
    {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ budgetId })
    }
  );

  if (!response.ok) {
    throw new Error(`Failed to detect opportunities: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    opportunities: data.opportunities || [],
    summary: data.summary || {
      totalOpportunitiesFound: 0,
      totalPotentialCommission: 0,
      totalConservativeSavings: 0,
      categoriesTriggered: []
    },
    method: data.method || 'deterministic',
    usedAI: data.usedAI || false
  };
}

/**
 * Detect opportunities using AI-enhanced analysis
 *
 * **Note:** This function now calls the same consolidated endpoint.
 * Backend checks consent automatically and uses AI if approved.
 *
 * @deprecated Use detectDeterministicOpportunities() instead (same behavior)
 * @param budgetId - Budget to analyze
 * @returns Full response with opportunities and summary
 */
export async function detectAIEnhancedOpportunities(
  budgetId: string
): Promise<{
  opportunities: OpportunityResult[];
  summary: OpportunitySummary;
  method: string;
  usedAI: boolean;
}> {
  // Call same endpoint - backend handles AI consent check
  return detectDeterministicOpportunities(budgetId);
}

/**
 * Update user's AI consent setting
 */
export async function updateAIConsent(dontAskAgain: boolean): Promise<void> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/users/settings'), {
    method: 'PATCH',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({
      dontAskAiOpps: dontAskAgain
    })
  });

  if (!response.ok) {
    throw new Error(`Failed to update AI consent: ${response.statusText}`);
  }
}

/**
 * Check if any affiliate programs are available
 * Call this before analyzeOpportunities to avoid unnecessary AI costs
 */
export async function checkAffiliatesAvailable(): Promise<{ available: boolean; count: number }> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/available'), {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    // Return false on error to prevent unnecessary AI calls
    return { available: false, count: 0 };
  }

  return await response.json();
}

/**
 * Analyze user's budget data and return applicable affiliate opportunities
 */
export async function analyzeOpportunities(
  itemEvents: OpportunityDataPoint[]
): Promise<AnalysisResponse> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/analyze'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify({ itemEvents })
  });

  if (!response.ok) {
    throw new Error(`Failed to analyze opportunities: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get list of available affiliate programs
 */
export async function getAffiliatePrograms(
  tier?: number,
  category?: string
): Promise<{ affiliates: AffiliateProgram[]; count: number }> {
  const token = await getAuthToken();
  const params = new URLSearchParams();
  if (tier !== undefined) params.append('tier', tier.toString());
  if (category) params.append('category', category);

  const response = await fetch(buildApiUrl(`/api/opportunities/affiliates?${params.toString()}`), {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to get affiliates: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get statistics about available affiliate programs
 */
export async function getAffiliateStats(): Promise<{
  totalAffiliates: number;
  byTier: Array<{ tier: number; count: number }>;
  byCategory: Array<{ category: string; count: number }>;
}> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/stats'), {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to get stats: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Track analytics event (opportunity shown, clicked, dismissed, etc.)
 */
export async function trackAnalyticsEvent(event: AnalyticsEvent): Promise<{ success: boolean }> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/analytics'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Authorization': `Bearer ${token}`
    },
    body: JSON.stringify(event)
  });

  if (!response.ok) {
    throw new Error(`Failed to track event: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get affiliate performance metrics
 */
export async function getPerformanceMetrics(): Promise<{ performance: PerformanceMetric[] }> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/analytics/performance'), {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to get performance metrics: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get actionable insights for optimization
 */
export async function getAnalyticsInsights(): Promise<AnalyticsInsights> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/opportunities/analytics/insights'), {
    headers: { 'Authorization': `Bearer ${token}` }
  });

  if (!response.ok) {
    throw new Error(`Failed to get insights: ${response.statusText}`);
  }

  return await response.json();
}
