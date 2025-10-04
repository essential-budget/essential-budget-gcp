import { useApp } from '@/core/features/app/contexts/AppContext';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';

export interface AIModeResult {
  useIntegratedAI: boolean;
  setUseIntegratedAI: (value: boolean) => void;
  effectiveUseIntegratedAI: boolean;
  isPremium: boolean;
  handleToggle: (checked: boolean) => Promise<void>;
}

/**
 * Hook for managing AI mode (Copy Prompt vs Integrated AI).
 * Preference is persisted to user settings.
 *
 * Behavior:
 * - Free users: Always defaults to OFF (Copy Prompt)
 * - Premium users: Can toggle, defaults to ON
 * - Expired subscriptions: Defaults to OFF
 *
 * @param userIsPremium - Whether user has active premium subscription
 * @returns AI mode state and toggle handler
 */
export function useAIMode(_budgetUser: unknown, userIsPremium: boolean): AIModeResult {
  const { settings, refreshSettings } = useApp();

  // Read from settings, default to true for premium users
  const useIntegratedAI = settings?.useIntegratedAI ?? true;

  // Determine effective AI mode based on subscription status
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;
  const isPremium = userIsPremium;

  const handleToggle = async (checked: boolean): Promise<void> => {
    // Persist to settings
    const userRepository = new ApiUserRepository();
    await userRepository.updateSettings({ useIntegratedAI: checked });
    await refreshSettings();
  };

  // Dummy setter for backward compatibility (not used)
  const setUseIntegratedAI = () => {
    // No-op: use handleToggle instead
  };

  return {
    useIntegratedAI,
    setUseIntegratedAI,
    effectiveUseIntegratedAI,
    isPremium,
    handleToggle,
  };
}
