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

/**
 * Sanitize error messages to show user-friendly text
 * Removes technical details like stack traces, URLs, and internal identifiers
 */
function sanitizeErrorMessage(err: unknown): string {
  if (!(err instanceof Error)) {
    return 'An unexpected error occurred. Please try again.';
  }

  const message = err.message;

  // Check for common error patterns and provide user-friendly alternatives
  if (message.includes('Failed to fetch') || message.includes('NetworkError')) {
    return 'Unable to connect to the server. Please check your internet connection and try again.';
  }

  if (message.includes('timeout') || message.includes('Timeout')) {
    return 'The request timed out. Please try again.';
  }

  if (message.includes('401') || message.includes('Unauthorized')) {
    return 'Your session has expired. Please sign in again.';
  }

  if (message.includes('403') || message.includes('Forbidden')) {
    return 'You do not have permission to perform this action.';
  }

  if (message.includes('429') || message.includes('Too many requests')) {
    return 'Too many requests. Please wait a moment and try again.';
  }

  if (message.includes('500') || message.includes('Internal Server Error')) {
    return 'A server error occurred. Please try again later.';
  }

  // If message is already user-friendly (no technical patterns), return it
  const hasTechnicalPatterns = /\b(at\s+\S+:\d+|Error:|TypeError:|ReferenceError:|http[s]?:\/\/|\/api\/|[a-f0-9]{8,})/i.test(message);
  if (!hasTechnicalPatterns && message.length < 200) {
    return message;
  }

  return 'An unexpected error occurred. Please try again.';
}

/** Moderation data for AI-generated icons */
interface IconModerationData {
  textModeratedAt?: string;
  moderatedAt?: string;
  moderatedAiPrompt?: string;
}

/** AI-suggested metadata for icons */
interface IconMetadata {
  category: string;
  tags: string[];
  /** Expanded visual description for generating variations */
  expandedDescription?: string;
}

interface GeneratedIcon {
  svg: string;
  png?: string;
  moderation?: IconModerationData;
  metadata?: IconMetadata | null;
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
  /** Reset all generation state - call when dialog opens to ensure clean state */
  resetGeneration: () => void;
  generateIcon: (iconKey: string, description: string, style?: string) => Promise<string | null>;
  generateIcons: (icons: Array<{ key: string; description: string }>, style?: string) => Promise<void>;
  generateSingleIcon: (description: string, style?: string, cornerSmoothing?: number) => Promise<GeneratedIcon | null>;
}

const INITIAL_PROGRESS: ProgressState = {
  currentStep: null,
  completedSteps: new Set(),
  failedStep: null,
  visible: false,
};

/** Timeout for icon generation API calls (45 seconds) */
const GENERATION_TIMEOUT_MS = 45000;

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

  // AbortController for cancelling in-flight requests
  const abortControllerRef = useRef<AbortController | null>(null);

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

  /**
   * Reset all generation state - call when dialog opens to ensure clean state
   * Also aborts any in-flight generation request
   */
  const resetGeneration = useCallback(() => {
    // Abort any in-flight request
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }

    setGeneratingKey(null);
    setIsGenerating(false);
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
    async (description: string, style?: string, cornerSmoothing?: number): Promise<GeneratedIcon | null> => {
      if (!iconSetId) return null;

      // Abort any previous in-flight request
      if (abortControllerRef.current) {
        abortControllerRef.current.abort();
      }
      abortControllerRef.current = new AbortController();

      setIsGenerating(true);
      setLastError(null);
      progressManagerRef.current.start();

      // Create timeout promise
      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => {
          reject(new Error('TIMEOUT'));
        }, GENERATION_TIMEOUT_MS);
      });

      try {
        // Race between API call and timeout
        const result = await Promise.race([
          iconSetApiRef.current.generateIcon(
            iconSetId,
            '_temp',
            description,
            { style, quality: imagenQuality, noPadding: true, cornerSmoothing },
          ),
          timeoutPromise,
        ]);

        if (result.success && result.svg) {
          progressManagerRef.current.complete();
          return {
            svg: result.svg,
            moderation: result.moderation,
            metadata: result.metadata,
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
        // Handle timeout error with user-friendly message
        const isTimeout = err instanceof Error && err.message === 'TIMEOUT';
        const displayMessage = isTimeout
          ? 'Icon generation timed out. Please try again.'
          : sanitizeErrorMessage(err);

        setLastError({
          message: displayMessage,
          isContentFilter: false,
        });

        progressManagerRef.current.fail('image-generation');
        return null;
      } finally {
        abortControllerRef.current = null;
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
    resetGeneration,
    generateIcon,
    generateIcons,
    generateSingleIcon,
  };
}
