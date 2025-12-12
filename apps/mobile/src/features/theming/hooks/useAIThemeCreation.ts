/**
 * useAIThemeCreation - Hook for AI-assisted theme creation
 *
 * Manages:
 * - Loading state during AI generation
 * - Error handling with user-friendly messages
 * - API calls to generate theme colors
 */

import { useState, useCallback } from 'react';
import { ThemeApiService } from '@/services/api/entities/ThemeApiService';
import type { AIErrorInfo } from '@/features/ai/transaction-analysis/components/AIErrorModal';
import type { LoadingStage } from '@/features/ai/transaction-analysis/components/AILoadingModal';
import type { ThemeData, StylePreset } from '@my-eb-app/shared/schemas/budget-tracker';

interface UseAIThemeCreationReturn {
  /** Whether AI is currently generating */
  aiLoading: boolean;
  /** Current stage of AI processing */
  aiLoadingStage: LoadingStage;
  /** User-friendly loading message */
  aiLoadingMessage: string;
  /** Error information if generation failed */
  aiError: AIErrorInfo | null;
  /** Clear the error */
  setAiError: (error: AIErrorInfo | null) => void;
  /** Generated theme data */
  generatedThemeData: ThemeData | null;
  /** Clear the generated theme data */
  clearGeneratedThemeData: () => void;
  /** Generate theme colors using AI */
  generateTheme: (name: string, description: string, preset?: StylePreset) => Promise<ThemeData | null>;
  /** Create the theme in the database */
  createTheme: (name: string, description: string, themeData: ThemeData, preset?: StylePreset) => Promise<string | null>;
}

export function useAIThemeCreation(): UseAIThemeCreationReturn {
  const themeApi = ThemeApiService.getInstance();

  const [aiLoading, setAiLoading] = useState(false);
  const [aiLoadingStage, setAiLoadingStage] = useState<LoadingStage>('analyzing');
  const [aiLoadingMessage, setAiLoadingMessage] = useState('');
  const [aiError, setAiError] = useState<AIErrorInfo | null>(null);
  const [generatedThemeData, setGeneratedThemeData] = useState<ThemeData | null>(null);

  const clearGeneratedThemeData = useCallback(() => {
    setGeneratedThemeData(null);
  }, []);

  const generateTheme = useCallback(
    async (name: string, description: string, preset?: StylePreset): Promise<ThemeData | null> => {
      setAiLoading(true);
      setAiLoadingStage('analyzing');
      setAiLoadingMessage('Generating your theme colors...');
      setAiError(null);
      setGeneratedThemeData(null);

      try {
        const result = await themeApi.generateColors(description, preset);

        if (result.error) {
          let errorInfo: AIErrorInfo;

          if (result.moderationRejection) {
            errorInfo = {
              title: 'Content Filter',
              message:
                "We weren't able to generate this theme.\n\nOur AI content filter (required for Apple App Store and Google Play compliance) flagged this request.\n\nTry rephrasing your description with different words.",
              isRetryable: true,
              originalError: result.error,
            };
          } else if (result.error.includes('rate limit') || result.error.includes('quota')) {
            errorInfo = {
              title: 'AI Service Temporarily Unavailable',
              message:
                'The AI service has reached its rate limit. Please try again in a few minutes.',
              isRetryable: true,
              originalError: result.error,
            };
          } else {
            errorInfo = {
              title: 'Generation Failed',
              message: 'Failed to generate theme colors. Please try again.',
              isRetryable: true,
              originalError: result.error,
            };
          }

          setAiError(errorInfo);
          setAiLoading(false);
          return null;
        }

        if (!result.data) {
          setAiError({
            title: 'Generation Failed',
            message: 'No theme data was returned. Please try again.',
            isRetryable: true,
            originalError: 'Empty response from AI',
          });
          setAiLoading(false);
          return null;
        }

        setGeneratedThemeData(result.data);
        setAiLoading(false);
        return result.data;
      } catch (err) {
        console.error('Error generating theme:', err);
        const errorMessage = err instanceof Error ? err.message : 'An error occurred';

        let errorInfo: AIErrorInfo;
        if (errorMessage.includes('User not authenticated')) {
          errorInfo = {
            title: 'Authentication Required',
            message: 'Your session has expired. Please sign in again to continue.',
            isRetryable: false,
            originalError: errorMessage,
          };
        } else if (errorMessage.includes('Cannot connect to') || errorMessage.includes('fetch')) {
          errorInfo = {
            title: 'Connection Error',
            message:
              'Unable to connect to the server. Please check your internet connection and try again.',
            isRetryable: true,
            originalError: errorMessage,
          };
        } else {
          errorInfo = {
            title: 'Processing Error',
            message: 'Failed to generate theme. Please try again.',
            isRetryable: true,
            originalError: errorMessage,
          };
        }

        setAiError(errorInfo);
        setAiLoading(false);
        return null;
      }
    },
    [themeApi],
  );

  const createTheme = useCallback(
    async (
      name: string,
      description: string,
      themeData: ThemeData,
      preset?: StylePreset,
    ): Promise<string | null> => {
      setAiLoading(true);
      setAiLoadingStage('finalizing');
      setAiLoadingMessage('Saving your theme...');

      try {
        const response = await themeApi.create({
          nm: name,
          desc: description || undefined,
          stylePreset: preset || null,
          data: themeData,
          ai: true,
        });

        setAiLoading(false);
        return response.theme.id;
      } catch (err) {
        console.error('Error creating theme:', err);
        const errorMessage = err instanceof Error ? err.message : 'An error occurred';

        setAiError({
          title: 'Save Failed',
          message: 'Failed to save your theme. Please try again.',
          isRetryable: true,
          originalError: errorMessage,
        });
        setAiLoading(false);
        return null;
      }
    },
    [themeApi],
  );

  return {
    aiLoading,
    aiLoadingStage,
    aiLoadingMessage,
    aiError,
    setAiError,
    generatedThemeData,
    clearGeneratedThemeData,
    generateTheme,
    createTheme,
  };
}
