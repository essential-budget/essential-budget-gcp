/**
 * Onboarding API Client
 *
 * Handles all API calls for onboarding, analytics, and sample budget creation.
 * Single Responsibility: Network communication for onboarding features.
 */

import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';

// ====================================================================
// TYPES
// ====================================================================

export interface OnboardingEvent {
  eventType: string;
  eventCategory?: 'onboarding' | 'engagement' | 'retention' | 'feature_usage';
  pagePath?: string;
  metadata?: Record<string, unknown>;
  sessionId?: string;
}

export interface OnboardingProgress {
  completedSignup: boolean;
  completedWelcome: boolean;
  completedBudget: boolean;
  completedAccount: boolean;
  completedItem: boolean;
  completedPlanner: boolean;
  engagementDays: number;
  retentionStatus: 'active' | 'dormant' | 'churned' | 'new';
}

export interface SampleBudgetResult {
  success: boolean;
  budgetId?: string;
  accountCount?: number;
  categoryCount?: number;
  itemCount?: number;
  error?: string;
  code?: string;
}

// ====================================================================
// API METHODS
// ====================================================================

/**
 * Track an onboarding event. Fire-and-forget pattern - errors are logged but don't throw.
 */
export async function trackOnboardingEvent(
  event: OnboardingEvent
): Promise<{ success: boolean; eventId?: string }> {
  try {
    const response = await fetchWithAuth(buildApiUrl('/api/onboarding/events'), {
      method: 'POST',
      body: JSON.stringify(event),
    });

    if (!response.ok) {
      console.warn('[Onboarding] Failed to track event:', response.statusText);
      return { success: false };
    }

    return await response.json();
  } catch (error) {
    // Fire-and-forget: log but don't throw
    console.warn('[Onboarding] Failed to track event:', error);
    return { success: false };
  }
}

/**
 * Track multiple events at once. Fire-and-forget pattern.
 */
export async function trackOnboardingEventsBatch(
  events: OnboardingEvent[]
): Promise<{ success: boolean }> {
  try {
    const response = await fetchWithAuth(
      buildApiUrl('/api/onboarding/events/batch'),
      {
        method: 'POST',
        body: JSON.stringify({ events }),
      }
    );

    if (!response.ok) {
      console.warn('[Onboarding] Failed to track batch events:', response.statusText);
      return { success: false };
    }

    return { success: true };
  } catch (error) {
    console.warn('[Onboarding] Failed to track batch events:', error);
    return { success: false };
  }
}

/**
 * Get user's onboarding funnel progress
 */
export async function getOnboardingProgress(): Promise<OnboardingProgress> {
  try {
    const response = await fetchWithAuth(buildApiUrl('/api/onboarding/progress'));

    if (!response.ok) {
      console.warn('[Onboarding] Failed to get progress:', response.statusText);
      return getDefaultProgress();
    }

    return await response.json();
  } catch (error) {
    console.warn('[Onboarding] Failed to get progress:', error);
    return getDefaultProgress();
  }
}

function getDefaultProgress(): OnboardingProgress {
  return {
    completedSignup: true,
    completedWelcome: false,
    completedBudget: false,
    completedAccount: false,
    completedItem: false,
    completedPlanner: false,
    engagementDays: 0,
    retentionStatus: 'new',
  };
}

/**
 * Create a sample budget with demo data
 */
export async function createSampleBudget(): Promise<SampleBudgetResult> {
  try {
    const response = await fetchWithAuth(
      buildApiUrl('/api/onboarding/sample-budget'),
      {
        method: 'POST',
      }
    );

    const data = await response.json();

    if (!response.ok) {
      return {
        success: false,
        error: data.error || 'Failed to create sample budget',
        code: data.code,
      };
    }

    return data;
  } catch (error) {
    console.error('[Onboarding] Failed to create sample budget:', error);
    return {
      success: false,
      error: error instanceof Error ? error.message : 'Unknown error',
    };
  }
}

/**
 * Mark the welcome modal as completed
 */
export async function completeWelcome(): Promise<{ success: boolean }> {
  try {
    const response = await fetchWithAuth(
      buildApiUrl('/api/onboarding/complete-welcome'),
      {
        method: 'POST',
      }
    );

    if (!response.ok) {
      console.warn('[Onboarding] Failed to complete welcome:', response.statusText);
      return { success: false };
    }

    return { success: true };
  } catch (error) {
    console.warn('[Onboarding] Failed to complete welcome:', error);
    return { success: false };
  }
}
