import { useApp } from '@/core/features/app/contexts/AppContext';
import { useSubscriptionInfo } from '@/core/features/subscription/hooks/useSubscriptionInfo';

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

  // The canonical subscription hook already reacts to mid-session changes
  // (e.g., cancellation in another tab), so no hand-rolled subscription here.
  const { isPremium } = useSubscriptionInfo();

  const canUsePlaid = isPremium && (requireBudgetPlaid ? budgetHasPlaid : true);

  return { canUsePlaid };
}
