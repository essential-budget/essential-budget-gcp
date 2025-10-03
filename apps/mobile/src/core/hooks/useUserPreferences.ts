import { useState, useEffect } from 'react';
import { doc, updateDoc } from 'firebase/firestore';
import { db } from '@/core/config/firebase-config';
import type { User } from '@my-eb-app/shared/types/budget-tracker';

interface AIPreferences {
  aiEnabled?: boolean;
  provider?: 'openai' | 'gemini';
  reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high';
  useIntegratedAI?: boolean;
}

interface UserPreferencesResult {
  user: User | null;
  isPremium: boolean;
  aiPreferences: AIPreferences;
  updateAIPreference: <K extends keyof AIPreferences>(
    key: K,
    value: AIPreferences[K],
  ) => Promise<void>;
  isLoading: boolean;
}

/**
 * Hook for managing user preferences, especially AI-related settings.
 * Provides subscription status checking and Firestore persistence.
 *
 * @param userSource - User object from your user management system
 * @returns User preferences and update functions
 */
export function useUserPreferences(
  userSource: User | null,
): UserPreferencesResult {
  const [user, setUser] = useState<User | null>(userSource);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    setUser(userSource);
  }, [userSource]);

  const isPremium = user?.subscription?.status === 'premium';

  const aiPreferences: AIPreferences = {
    aiEnabled: user?.aiPreferences?.aiEnabled,
    provider: user?.aiPreferences?.provider,
    reasoningLevel: user?.aiPreferences?.reasoningLevel,
    useIntegratedAI: user?.aiPreferences?.useIntegratedAI,
  };

  const updateAIPreference = async <K extends keyof AIPreferences>(
    key: K,
    value: AIPreferences[K],
  ): Promise<void> => {
    if (!user) return;

    setIsLoading(true);
    try {
      const userRef = doc(db, 'users', user.id);
      await updateDoc(userRef, {
        [`aiPreferences.${key}`]: value,
      });
    } catch (error) {
      console.error(`Error saving AI preference ${String(key)}:`, error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    user,
    isPremium,
    aiPreferences,
    updateAIPreference,
    isLoading,
  };
}
