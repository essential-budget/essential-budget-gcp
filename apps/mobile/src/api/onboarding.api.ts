/**
 * Onboarding API Client
 *
 * Handles API calls for the onboarding wizard: themes/icon sets, sample budget
 * creation, and the welcome flow.
 * Single Responsibility: Network communication for onboarding features.
 */

import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type { ApiCallOptions } from '@/core/hooks/useApiRequest';

// ====================================================================
// TYPES
// ====================================================================

export interface SampleBudgetResult {
  success: boolean;
  budgetId?: string;
  accountCount?: number;
  categoryCount?: number;
  flowCount?: number;
  error?: string;
  code?: string;
}

export interface OnboardingTheme {
  id: string;
  nm: string;
  desc?: string;
  likeCnt: number;
  dlCnt: number;
  creatorUn?: string;
}

export interface OnboardingThemesResult {
  themes: OnboardingTheme[];
  defaultThemeId: string | null;
}

export interface OnboardingIconSet {
  id: string;
  nm: string;
  desc?: string;
  likeCnt: number;
  dlCnt: number;
  creatorUn?: string;
}

export interface OnboardingIconSetsResult {
  iconSets: OnboardingIconSet[];
  defaultIconSetId: string | null;
}

// ====================================================================
// API METHODS
// ====================================================================

/**
 * Get popular themes for the onboarding wizard
 */
export async function getOnboardingThemes(): Promise<OnboardingThemesResult | null> {
  try {
    const response = await fetchWithAuth(buildApiUrl('/api/onboarding/themes'));

    if (!response.ok) {
      console.warn('[Onboarding] Failed to get themes:', response.statusText);
      return null;
    }

    return await response.json();
  } catch (error) {
    console.warn('[Onboarding] Failed to get themes:', error);
    return null;
  }
}

/**
 * Get popular icon sets for the onboarding wizard
 */
export async function getOnboardingIconSets(): Promise<OnboardingIconSetsResult | null> {
  try {
    const response = await fetchWithAuth(
      buildApiUrl('/api/onboarding/icon-sets'),
    );

    if (!response.ok) {
      console.warn(
        '[Onboarding] Failed to get icon sets:',
        response.statusText,
      );
      return null;
    }

    return await response.json();
  } catch (error) {
    console.warn('[Onboarding] Failed to get icon sets:', error);
    return null;
  }
}

/**
 * Create a sample budget with demo data
 * @param themeId Optional theme ID to apply
 * @param iconSetId Optional icon set ID to apply
 * @param opts API call options (for correlation ID tracking)
 */
export async function createSampleBudget(
  themeId?: string,
  iconSetId?: string,
  opts?: ApiCallOptions,
): Promise<SampleBudgetResult> {
  try {
    const response = await fetchWithAuth(
      buildApiUrl('/api/onboarding/sample-budget'),
      {
        method: 'POST',
        body: JSON.stringify({ themeId, iconSetId }),
        correlationId: opts?.correlationId,
      },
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
      },
    );

    if (!response.ok) {
      console.warn(
        '[Onboarding] Failed to complete welcome:',
        response.statusText,
      );
      return { success: false };
    }

    return { success: true };
  } catch (error) {
    console.warn('[Onboarding] Failed to complete welcome:', error);
    return { success: false };
  }
}
