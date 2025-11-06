/**
 * Offers API Client
 *
 * Handles all API calls for affiliate offer detection and analytics.
 * Single Responsibility: Network communication for offers feature.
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

export interface OfferDataPoint {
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

export interface OfferResult {
  id: string;
  triggered: boolean;
  confidence: number;
  commission: number;
  purposeCategory?: string; // Groups similar offers (e.g., "subscription-management")
  savings: number; // User's actual savings in cents
  savingsCalc: string; // Explanation of how savings were calculated
  timeframe: 'monthly' | 'annual' | 'one-time' | 'lifetime';
  reason: string;
  message: string;
  dataPoints: Record<string, any>;
}

export interface OfferSummary {
  totalOffersFound: number;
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
  offers: OfferResult[];
  summary: OfferSummary;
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
  eventType:
    | 'offer_shown'
    | 'offer_clicked'
    | 'offer_dismissed'
    | 'conversion_reported';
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
  unique_offers_seen: number;
  engagement_rate: number;
  engagement_segment: 'high' | 'medium' | 'low' | 'new';
}

export interface OverallStats {
  total_impressions: number;
  total_clicks: number;
  total_conversions: number;
  avg_ctr: number;
}

// ====================================================================
// API METHODS
// ====================================================================

/**
 * Detect offers for a budget
 *
 * **Consolidated endpoint** - Backend:
 * 1. Always runs deterministic matching (fast, free)
 * 2. Optionally enhances with AI if useAI=true (slower, costs money, better results)
 *
 * @param budgetId - Budget to analyze
 * @param useAI - Whether to use AI enhancement (default: false)
 * @returns Full response with offers and summary
 */
export async function detectDeterministicOffers(
  budgetId: string,
  useAI: boolean = false,
): Promise<{
  offers: OfferResult[];
  summary: OfferSummary;
  method: string;
  usedAI: boolean;
}> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/offers/analyze'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ budgetId, useAI }),
  });

  if (!response.ok) {
    throw new Error(`Failed to detect offers: ${response.statusText}`);
  }

  const data = await response.json();
  return {
    offers: data.offers || [],
    summary: data.summary || {
      totalOffersFound: 0,
      totalPotentialCommission: 0,
      totalConservativeSavings: 0,
      categoriesTriggered: [],
    },
    method: data.method || 'deterministic',
    usedAI: data.usedAI || false,
  };
}

/**
 * Detect offers using AI-enhanced analysis
 *
 * Explicitly requests AI enhancement from the backend.
 *
 * @param budgetId - Budget to analyze
 * @returns Full response with offers and summary
 */
export async function detectAIEnhancedOffers(budgetId: string): Promise<{
  offers: OfferResult[];
  summary: OfferSummary;
  method: string;
  usedAI: boolean;
}> {
  // Explicitly request AI enhancement
  return detectDeterministicOffers(budgetId, true);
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
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({
      dontAskAiOffers: dontAskAgain,
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to update AI consent: ${response.statusText}`);
  }
}

/**
 * Check if any affiliate programs are available
 * Call this before analyzeOffers to avoid unnecessary AI costs
 */
export async function checkAffiliatesAvailable(): Promise<{
  available: boolean;
  count: number;
}> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/offers/available'), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    // Return false on error to prevent unnecessary AI calls
    return { available: false, count: 0 };
  }

  return await response.json();
}

/**
 * Analyze user's budget data and return applicable affiliate offers
 */
export async function analyzeOffers(
  itemEvents: OfferDataPoint[],
): Promise<AnalysisResponse> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/offers/analyze'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ itemEvents }),
  });

  if (!response.ok) {
    throw new Error(`Failed to analyze offers: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get list of available affiliate programs
 */
export async function getAffiliatePrograms(
  tier?: number,
  category?: string,
): Promise<{ affiliates: AffiliateProgram[]; count: number }> {
  const token = await getAuthToken();
  const params = new URLSearchParams();
  if (tier !== undefined) params.append('tier', tier.toString());
  if (category) params.append('category', category);

  const response = await fetch(
    buildApiUrl(`/api/offers/affiliates?${params.toString()}`),
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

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
  const response = await fetch(buildApiUrl('/api/offers/stats'), {
    headers: { Authorization: `Bearer ${token}` },
  });

  if (!response.ok) {
    throw new Error(`Failed to get stats: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Track analytics event (offer shown, clicked, dismissed, etc.)
 */
export async function trackAnalyticsEvent(
  event: AnalyticsEvent,
): Promise<{ success: boolean }> {
  const token = await getAuthToken();
  const response = await fetch(buildApiUrl('/api/offers/analytics'), {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(event),
  });

  if (!response.ok) {
    throw new Error(`Failed to track event: ${response.statusText}`);
  }

  return await response.json();
}

/**
 * Get affiliate performance metrics
 */
export async function getPerformanceMetrics(): Promise<{
  performance: PerformanceMetric[];
}> {
  const token = await getAuthToken();
  const response = await fetch(
    buildApiUrl('/api/offers/analytics/performance'),
    {
      headers: { Authorization: `Bearer ${token}` },
    },
  );

  if (!response.ok) {
    throw new Error(
      `Failed to get performance metrics: ${response.statusText}`,
    );
  }

  return await response.json();
}

