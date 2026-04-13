import { useState, useEffect } from 'react';
import { useApp } from '../features/app/contexts/AppContext';
import { subscriptionService } from '../features/subscription/services/SubscriptionService';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

/**
 * Hook to check if the current user has access to a beta feature.
 * Beta features are stored in the user's `beta` array in the database.
 *
 * @param feature - The feature identifier (e.g., 'plaid', 'new-charts')
 * @returns true if the user has the beta feature enabled
 *
 * @example
 * const hasPlaid = useBetaFeature('plaid');
 * {hasPlaid && <PlaidSection />}
 */
export function useBetaFeature(feature: string): boolean {
  const { budgetTrackerService } = useApp();
  const [hasFeature, setHasFeature] = useState(false);

  useEffect(() => {
    const subscription = budgetTrackerService.user$.subscribe((user: User | null) => {
      setHasFeature(user?.beta?.includes(feature) ?? false);
    });
    return () => subscription.unsubscribe();
  }, [budgetTrackerService, feature]);

  return hasFeature;
}

/**
 * Feature flag constants for beta features.
 * Use these instead of magic strings.
 */
export const BETA_FEATURES = {
  PLAID: 'plaid',
} as const;

/**
 * Hook to check if Plaid features are available for the current context.
 * Centralizes the three-part gate: beta flag + premium subscription + (optionally) budget has Plaid data.
 *
 * @param options.requireBudgetPlaid - If true (default), also requires the selected budget to have plaid=true.
 *   Set to false for contexts where no budget exists yet (e.g., budget creation, settings).
 *
 * @example
 * // Budget creation (no budget yet)
 * const { canUsePlaid } = usePlaidAccess({ requireBudgetPlaid: false });
 *
 * // Account edit, charts, planner (budget must have Plaid data)
 * const { canUsePlaid } = usePlaidAccess();
 */
export function usePlaidAccess(options?: { requireBudgetPlaid?: boolean }): { canUsePlaid: boolean } {
  const { requireBudgetPlaid = true } = options ?? {};
  const hasPlaidBeta = useBetaFeature(BETA_FEATURES.PLAID);
  const { selectedBudget } = useApp();
  const budgetHasPlaid = selectedBudget?.plaid === true;

  // Subscribe to subscription status changes so the gate reacts to
  // mid-session changes (e.g., cancellation in another tab)
  const [isPremium, setIsPremium] = useState(subscriptionService.isPremium());
  useEffect(() => {
    const sub = subscriptionService.getSubscriptionStatus().subscribe(() => {
      setIsPremium(subscriptionService.isPremium());
    });
    return () => sub.unsubscribe();
  }, []);

  const canUsePlaid = hasPlaidBeta && isPremium && (requireBudgetPlaid ? budgetHasPlaid : true);

  return { canUsePlaid };
}
