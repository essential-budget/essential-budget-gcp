import { useState } from 'react';
import { useApp } from '@/core/features/app/contexts/AppContext';
import type { Settings } from '@my-eb-app/shared/types/budget-tracker';
import { ApiUserRepository } from '@/core/features/user-account/repositories/ApiUserRepository';

interface AIPreferences {
  aiEnabled?: boolean;
  reasoningLevel?: 'minimal' | 'low' | 'medium' | 'high';
}

interface UserPreferencesResult {
  isPremium: boolean;
  aiPreferences: AIPreferences;
  updateAIPreference: <K extends keyof AIPreferences>(
    key: K,
    value: AIPreferences[K],
  ) => Promise<void>;
  isLoading: boolean;
  settings: Settings | null;
}

/**
 * Hook for managing user preferences, especially AI-related settings.
 * Provides subscription status checking and backend persistence via settings.
 *
 * @returns User preferences and update functions
 */
export function useUserPreferences(): UserPreferencesResult {
  const { settings, subscriptionInfo, refreshSettings } = useApp();
  const [isLoading, setIsLoading] = useState(false);

  const isPremium = subscriptionInfo?.status === 'active';

  const aiPreferences: AIPreferences = {
    aiEnabled: settings?.aiEnabled,
    reasoningLevel: settings?.aiReasoningLevel,
  };

  const updateAIPreference = async <K extends keyof AIPreferences>(
    key: K,
    value: AIPreferences[K],
  ): Promise<void> => {
    if (!settings) return;

    setIsLoading(true);
    try {
      const userRepository = new ApiUserRepository();
      const settingsUpdate: Partial<Settings> = {};

      if (key === 'aiEnabled') {
        settingsUpdate.aiEnabled = value as boolean;
      } else if (key === 'reasoningLevel') {
        settingsUpdate.aiReasoningLevel = value as 'minimal' | 'low' | 'medium' | 'high';
      }

      await userRepository.updateSettings(settingsUpdate);
      await refreshSettings();
    } catch (error) {
      console.error(`Error saving AI preference ${String(key)}:`, error);
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    isPremium,
    aiPreferences,
    updateAIPreference,
    isLoading,
    settings,
  };
}
