import { useState, useEffect } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import { subscriptionService } from '@/core/features/subscription/services/SubscriptionService';

/**
 * Hook to check if Plaid features are available for the current context.
 * Gate: premium subscription + (optionally) the selected budget has Plaid data.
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
export function usePlaidAccess(options?: { requireBudgetPlaid?: boolean }): {
  canUsePlaid: boolean;
} {
  const { requireBudgetPlaid = true } = options ?? {};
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

  const canUsePlaid = isPremium && (requireBudgetPlaid ? budgetHasPlaid : true);

  return { canUsePlaid };
}
