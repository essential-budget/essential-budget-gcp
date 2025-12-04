/**
 * Custom Icons API Client
 *
 * Handles API calls for custom icon management and AI generation.
 * Single Responsibility: Network communication for custom icons feature.
 */

import { buildApiUrl } from '@/config/api';
import { fetchWithAuth } from '@/services/api/fetchWithAuth';
import type {
  CustomIcon,
  CreateCustomIcon,
  UpdateCustomIcon,
  AIIconGenerateRequest,
  AIIconGenerateResponse,
} from '@my-eb-app/shared';

// ====================================================================
// TYPES
// ====================================================================

export interface IconLimitInfo {
  current: number;
  limit: number;
  remaining: number;
  isPremium: boolean;
}

export interface IconLimitError {
  error: string;
  current: number;
  limit: number;
  isPremium: boolean;
  message: string;
}

export interface AIIconGenerateResult extends AIIconGenerateResponse {
  model?: string;
}

// ====================================================================
// API FUNCTIONS
// ====================================================================

/**
 * Get all custom icons for a budget
 */
export async function getCustomIcons(budgetId: string): Promise<CustomIcon[]> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons`),
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to fetch custom icons' }));
    throw new Error(error.error || 'Failed to fetch custom icons');
  }

  const data = await response.json();
  return data.icons;
}

/**
 * Get a specific custom icon by key
 */
export async function getCustomIconByKey(
  budgetId: string,
  iconKey: string,
): Promise<CustomIcon | null> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons/${iconKey}`),
  );

  if (response.status === 404) {
    return null;
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to fetch custom icon' }));
    throw new Error(error.error || 'Failed to fetch custom icon');
  }

  return response.json();
}

/**
 * Get user's custom icon limit information
 */
export async function getIconLimitInfo(budgetId: string): Promise<IconLimitInfo> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons-limit`),
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to fetch icon limit' }));
    throw new Error(error.error || 'Failed to fetch icon limit');
  }

  return response.json();
}

/**
 * Create/upload a custom icon
 */
export async function createCustomIcon(
  budgetId: string,
  icon: CreateCustomIcon,
): Promise<CustomIcon> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons`),
    {
      method: 'POST',
      body: JSON.stringify(icon),
    },
  );

  if (response.status === 403) {
    const error = (await response.json()) as IconLimitError;
    throw new IconLimitReachedError(
      error.message,
      error.current,
      error.limit,
      error.isPremium,
    );
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to create custom icon' }));
    throw new Error(error.error || 'Failed to create custom icon');
  }

  return response.json();
}

/**
 * Update an existing custom icon
 */
export async function updateCustomIcon(
  budgetId: string,
  iconId: string,
  updates: UpdateCustomIcon,
): Promise<CustomIcon> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons/${iconId}`),
    {
      method: 'PUT',
      body: JSON.stringify(updates),
    },
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to update custom icon' }));
    throw new Error(error.error || 'Failed to update custom icon');
  }

  return response.json();
}

/**
 * Delete a custom icon
 */
export async function deleteCustomIcon(
  budgetId: string,
  iconId: string,
): Promise<void> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons/${iconId}`),
    {
      method: 'DELETE',
    },
  );

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to delete custom icon' }));
    throw new Error(error.error || 'Failed to delete custom icon');
  }
}

/**
 * Generate a custom icon using AI
 */
export async function generateCustomIcon(
  budgetId: string,
  request: AIIconGenerateRequest,
): Promise<AIIconGenerateResult> {
  const response = await fetchWithAuth(
    buildApiUrl(`/api/budgets/${budgetId}/custom-icons/generate`),
    {
      method: 'POST',
      body: JSON.stringify(request),
    },
  );

  if (response.status === 403) {
    const error = (await response.json()) as IconLimitError;
    throw new IconLimitReachedError(
      error.message,
      error.current,
      error.limit,
      error.isPremium,
    );
  }

  if (response.status === 429) {
    throw new RateLimitError(
      'Too many icon generation requests. Please wait a minute and try again.',
    );
  }

  if (response.status === 422) {
    const error = await response.json();
    throw new AIGenerationError(
      error.error || 'AI generation failed',
      error.details,
    );
  }

  if (!response.ok) {
    const error = await response.json().catch(() => ({ error: 'Failed to generate icon' }));
    throw new Error(error.error || 'Failed to generate icon');
  }

  return response.json();
}

// ====================================================================
// CUSTOM ERRORS
// ====================================================================

/**
 * Error thrown when user has reached their custom icon limit
 */
export class IconLimitReachedError extends Error {
  constructor(
    message: string,
    public current: number,
    public limit: number,
    public isPremium: boolean,
  ) {
    super(message);
    this.name = 'IconLimitReachedError';
  }
}

/**
 * Error thrown when rate limited
 */
export class RateLimitError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RateLimitError';
  }
}

/**
 * Error thrown when AI generation fails
 */
export class AIGenerationError extends Error {
  constructor(
    message: string,
    public details?: string[],
  ) {
    super(message);
    this.name = 'AIGenerationError';
  }
}
