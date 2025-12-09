/**
 * useIconGeneration - Hook for AI icon generation
 *
 * Provides icon generation functionality with visual progress tracking.
 * Uses IconGenerationProgressManager for clean progress state management.
 */

import { useState, useCallback, useRef, useEffect } from 'react';
import { IconSetApiService } from '@/services/api/entities/IconSetApiService';
import { ApiService } from '@/services/api/ApiService';
import type { ImagenQuality } from '@my-eb-app/shared/schemas/budget-tracker';
import type { Subscription } from 'rxjs';
import {
  createProgressManager,
  GENERATION_STEPS,
  type ProgressState,
  type GenerationStep,
} from './IconGenerationProgressManager';

// Re-export types for consumers
export type { GenerationStep, ProgressState as GenerationProgress };
export { GENERATION_STEPS as GENERATION_STEP_ORDER };

/** Moderation data for AI-generated icons */
interface IconModerationData {
  textModeratedAt?: string;
  moderatedAt?: string;
  moderatedAiPrompt?: string;
}

interface GeneratedIcon {
  svg: string;
  png?: string;
  moderation?: IconModerationData;
}

/** Error result when generation fails */
export interface GenerationError {
  message: string;
  /** True if this was a content filter issue (not a system error) */
  isContentFilter: boolean;
}

interface UseIconGenerationResult {
  generatingKey: string | null;
  isGenerating: boolean;
  generationProgress: ProgressState;
  lastError: GenerationError | null;
  clearError: () => void;
  generateIcon: (iconKey: string, description: string, style?: string) => Promise<string | null>;
  generateIcons: (icons: Array<{ key: string; description: string }>, style?: string) => Promise<void>;
  generateSingleIcon: (description: string, style?: string) => Promise<GeneratedIcon | null>;
}

const INITIAL_PROGRESS: ProgressState = {
  currentStep: null,
  completedSteps: new Set(),
  failedStep: null,
  visible: false,
};

export function useIconGeneration(
  iconSetId: string | null,
  imagenQuality: ImagenQuality = 'standard',
): UseIconGenerationResult {
  const [generatingKey, setGeneratingKey] = useState<string | null>(null);
  const [isGenerating, setIsGenerating] = useState(false);
  const [generationProgress, setGenerationProgress] = useState<ProgressState>(INITIAL_PROGRESS);
  const [lastError, setLastError] = useState<GenerationError | null>(null);

  const iconSetApiRef = useRef(IconSetApiService.getInstance());
  const apiServiceRef = useRef(ApiService.getInstance());
  const progressSubscriptionRef = useRef<Subscription | null>(null);

  // Create progress manager with state callback
  const progressManagerRef = useRef(
    createProgressManager((state) => setGenerationProgress(state))
  );

  // Subscribe to SSE progress events for the current icon set
  useEffect(() => {
    if (!iconSetId) return;

    // Subscribe to icon generation progress events
    progressSubscriptionRef.current = apiServiceRef.current.iconGenerationProgress$.subscribe(
      (event) => {
        // Only process events for our icon set
        if (event.iconSetId !== iconSetId) return;

        console.log('[useIconGeneration] SSE progress event:', event.step);
        progressManagerRef.current.markStepComplete(event.step as GenerationStep);
      }
    );

    return () => {
      progressSubscriptionRef.current?.unsubscribe();
      progressSubscriptionRef.current = null;
    };
  }, [iconSetId]);

  // Clean up on unmount
  useEffect(() => {
    return () => {
      progressManagerRef.current.reset();
      progressSubscriptionRef.current?.unsubscribe();
    };
  }, []);

  const clearError = useCallback(() => {
    setLastError(null);
    progressManagerRef.current.reset();
  }, []);

  const generateIcon = useCallback(
    async (iconKey: string, description: string, style?: string): Promise<string | null> => {
      if (!iconSetId) return null;

      setGeneratingKey(iconKey);
      setIsGenerating(true);

      try {
        const result = await iconSetApiRef.current.generateIcon(
          iconSetId,
          iconKey,
          description,
          { style, quality: imagenQuality, noPadding: true },
        );

        if (result.success && result.svg) {
          return result.svg;
        }

        console.error('Icon generation failed:', result.error);
        return null;
      } catch (err) {
        console.error('Error generating icon:', err);
        return null;
      } finally {
        setGeneratingKey(null);
        setIsGenerating(false);
      }
    },
    [iconSetId, imagenQuality],
  );

  const generateIcons = useCallback(
    async (icons: Array<{ key: string; description: string }>, style?: string): Promise<void> => {
      if (!iconSetId || icons.length === 0) return;

      setIsGenerating(true);

      try {
        for (const icon of icons) {
          setGeneratingKey(icon.key);
          await iconSetApiRef.current.generateIcon(
            iconSetId,
            icon.key,
            icon.description,
            { style, quality: imagenQuality, noPadding: true },
          );
        }
      } catch (err) {
        console.error('Error generating icons:', err);
      } finally {
        setGeneratingKey(null);
        setIsGenerating(false);
      }
    },
    [iconSetId, imagenQuality],
  );

  const generateSingleIcon = useCallback(
    async (description: string, style?: string): Promise<GeneratedIcon | null> => {
      if (!iconSetId) return null;

      setIsGenerating(true);
      setLastError(null);
      progressManagerRef.current.start();

      try {
        // Use regular API endpoint - returns SVG directly
        const result = await iconSetApiRef.current.generateIcon(
          iconSetId,
          '_temp',
          description,
          { style, quality: imagenQuality, noPadding: true },
        );

        if (result.success && result.svg) {
          progressManagerRef.current.complete();
          return {
            svg: result.svg,
            moderation: result.moderation,
          };
        }

        // Handle failure
        const errorMessage = result.error || 'Generation failed. Please try again.';
        const failedStep = result.failedStep || 'text-moderation';

        // Format user-friendly error message
        let displayMessage = errorMessage;
        if (result.moderationRejection) {
          const reason = result.error || 'content policy violation';
          displayMessage = `We weren't able to generate this icon.\n\nOur AI content moderation (required for Apple App Store and Google Play compliance) flagged this request:\n\n"${reason}"\n\nTry rephrasing your description with different words.`;
        }

        setLastError({
          message: displayMessage,
          isContentFilter: result.moderationRejection === true,
        });

        progressManagerRef.current.fail(failedStep);
        return null;
      } catch (err) {
        const rawMessage = err instanceof Error ? err.message : 'An unexpected error occurred';

        setLastError({
          message: rawMessage,
          isContentFilter: false,
        });

        progressManagerRef.current.fail('text-moderation');
        return null;
      } finally {
        setIsGenerating(false);
      }
    },
    [iconSetId, imagenQuality],
  );

  return {
    generatingKey,
    isGenerating,
    generationProgress,
    lastError,
    clearError,
    generateIcon,
    generateIcons,
    generateSingleIcon,
  };
}
