import { useState, useEffect } from 'react';

export interface AIModeResult {
  useIntegratedAI: boolean;
  setUseIntegratedAI: (value: boolean) => void;
  effectiveUseIntegratedAI: boolean;
  isPremium: boolean;
  handleToggle: (checked: boolean) => Promise<void>;
}

/**
 * Hook for managing AI mode (Copy Prompt vs Integrated AI).
 * Note: Preference is now session-only (not persisted).
 *
 * Behavior:
 * - Free users: Always defaults to OFF (Copy Prompt)
 * - Premium users: Defaults to ON (session only)
 * - Expired subscriptions: Defaults to OFF
 *
 * @param userIsPremium - Whether user has active premium subscription
 * @returns AI mode state and toggle handler
 */
export function useAIMode(_budgetUser: unknown, userIsPremium: boolean): AIModeResult {
  const [useIntegratedAI, setUseIntegratedAI] = useState<boolean>(false);

  // Determine effective AI mode based on subscription status
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;
  const isPremium = userIsPremium;

  // Set default based on subscription status
  useEffect(() => {
    if (userIsPremium) {
      // Premium user - default to ON
      setUseIntegratedAI(true);
    } else {
      // Free user - always default to OFF
      setUseIntegratedAI(false);
    }
  }, [userIsPremium]);

  const handleToggle = async (checked: boolean): Promise<void> => {
    // Just update local state (not persisted)
    setUseIntegratedAI(checked);
  };

  return {
    useIntegratedAI,
    setUseIntegratedAI,
    effectiveUseIntegratedAI,
    isPremium,
    handleToggle,
  };
}
