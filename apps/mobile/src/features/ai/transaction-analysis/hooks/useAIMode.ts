import { useState, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/core/config/firebase-config';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

export interface AIModeResult {
  useIntegratedAI: boolean;
  setUseIntegratedAI: (value: boolean) => void;
  effectiveUseIntegratedAI: boolean;
  isPremium: boolean;
  handleToggle: (checked: boolean) => Promise<void>;
}

/**
 * Hook for managing AI mode (Copy Prompt vs Integrated AI) with preference persistence.
 *
 * Behavior:
 * - Free users: Always defaults to OFF (Copy Prompt)
 * - Premium users: Defaults to ON, saves preference to Firestore
 * - Expired subscriptions: Ignores saved preference, defaults to OFF
 *
 * @param budgetUser - Current user with subscription info
 * @param userIsPremium - Whether user has active premium subscription (from subscriptionService)
 * @returns AI mode state and toggle handler
 */
export function useAIMode(budgetUser: User | null, userIsPremium: boolean): AIModeResult {
  const [useIntegratedAI, setUseIntegratedAI] = useState<boolean>(false);

  // Determine effective AI mode based on subscription status
  // If subscription expired, ignore saved preference and default to OFF
  const effectiveUseIntegratedAI = userIsPremium ? useIntegratedAI : false;
  const isPremium = userIsPremium;

  // Load AI mode preference on user change or subscription change
  useEffect(() => {
    if (budgetUser) {
      const savedPreference = budgetUser.aiPreferences?.useIntegratedAI;

      if (userIsPremium && savedPreference !== undefined) {
        // Premium user with saved preference - use it
        setUseIntegratedAI(savedPreference);
      } else if (userIsPremium) {
        // Premium user without saved preference - default to ON
        setUseIntegratedAI(true);
      } else {
        // Free user - always default to OFF
        setUseIntegratedAI(false);
      }
    }
  }, [budgetUser, userIsPremium]);

  const handleToggle = async (checked: boolean): Promise<void> => {
    setUseIntegratedAI(checked);

    // Save preference for premium users only
    if (userIsPremium && budgetUser) {
      try {
        const userRef = doc(db, 'users', budgetUser.id);
        await updateDoc(userRef, {
          'aiPreferences.useIntegratedAI': checked,
        });
      } catch (error) {
        console.error('Error saving AI mode preference:', error);
        // Silent fail - user can still use the feature, just won't persist
      }
    }
  };

  return {
    useIntegratedAI,
    setUseIntegratedAI,
    effectiveUseIntegratedAI,
    isPremium,
    handleToggle,
  };
}
