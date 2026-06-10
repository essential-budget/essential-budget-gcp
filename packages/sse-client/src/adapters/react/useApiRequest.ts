/**
 * React adapter for useApiRequest hook.
 *
 * Provides a factory `createUseApiRequest` that returns a configured hook.
 * The hook handles:
 * - Offline guard
 * - Correlation ID generation
 * - SSE confirmation tracking
 * - Optimistic update tracking
 * - Error toast display
 * - Version conflict handling
 */

import { useCallback, useRef } from 'react';
import { VersionConflictError } from '../../core/VersionConflictError.js';
import type { MutationConfirmationTracker } from '../../sse/MutationConfirmationTracker.js';
import type {
  ApiCallOptions,
  UseApiRequestOptions,
  FeedbackProvider,
  OfflineProvider,
} from '../../types.js';

export interface UseApiRequestConfig {
  /** MutationConfirmationTracker instance to use */
  confirmationTracker: MutationConfirmationTracker;
  /** Factory that returns feedback provider (can use hooks internally) */
  feedbackProvider?: () => FeedbackProvider;
  /** Factory that returns offline provider (can use hooks internally) */
  offlineProvider?: () => OfflineProvider;
  /** Generate a correlation ID */
  generateCorrelationId?: () => string;
}

function defaultGenerateCorrelationId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

export interface UseApiRequestReturn {
  /** Make an API request. Returns null on error (shows toast). */
  request: <T>(
    apiFn: (opts: ApiCallOptions) => Promise<T>,
    options: UseApiRequestOptions<T>,
  ) => Promise<T | null>;
  /** Make an API request. Throws on error (for use in modals). */
  requestOrThrow: <T>(
    apiFn: (opts: ApiCallOptions) => Promise<T>,
    options: UseApiRequestOptions<T>,
  ) => Promise<T>;
}

export function createUseApiRequest(config: UseApiRequestConfig) {
  return function useApiRequest(): UseApiRequestReturn {
    const feedback = config.feedbackProvider?.();
    const offline = config.offlineProvider?.();
    const genCorrelationId =
      config.generateCorrelationId ?? defaultGenerateCorrelationId;
    const requestInFlightRef = useRef(false);

    const executeRequest = useCallback(
      async <T>(
        apiFn: (opts: ApiCallOptions) => Promise<T>,
        options: UseApiRequestOptions<T>,
        throwOnError: boolean,
      ): Promise<T | null> => {
        const {
          context,
          successMessage,
          showErrorToast = true,
          awaitSSEConfirmation = false,
          sseRequiresScope = true,
          onSuccess,
          onVersionConflict,
          onSettled,
        } = options;

        // Offline guard
        if (offline?.isOffline()) {
          const msg =
            'You are offline. Please check your connection and try again.';
          if (showErrorToast) feedback?.showError?.(msg, context);
          if (throwOnError) throw new Error(msg);
          onSettled?.();
          return null;
        }

        const correlationId = genCorrelationId();

        // Register SSE tracking BEFORE the API call to prevent race conditions
        if (awaitSSEConfirmation) {
          config.confirmationTracker.trackMutation(
            correlationId,
            undefined,
            sseRequiresScope,
          );
        }

        try {
          const result = await apiFn({ correlationId });

          if (successMessage) {
            feedback?.showSuccess?.(successMessage);
          }

          onSuccess?.(result);
          return result;
        } catch (error) {
          // Cancel SSE tracking on error
          if (awaitSSEConfirmation) {
            config.confirmationTracker.cancelTracking(correlationId);
          }

          // Handle version conflict
          if (error instanceof VersionConflictError) {
            if (onVersionConflict) {
              onVersionConflict(error.currentVersion, error.currentData);
            } else if (showErrorToast) {
              feedback?.showVersionConflict?.(context);
            }

            if (throwOnError) throw error;
            return null;
          }

          // Handle regular errors
          if (showErrorToast) {
            const message =
              (error as Error)?.message || 'An unexpected error occurred.';
            feedback?.showError?.(message, context);
          }

          if (throwOnError) throw error;
          return null;
        } finally {
          onSettled?.();
        }
      },
      [feedback, offline, genCorrelationId],
    );

    const request = useCallback(
      <T>(
        apiFn: (opts: ApiCallOptions) => Promise<T>,
        options: UseApiRequestOptions<T>,
      ): Promise<T | null> => {
        return executeRequest(apiFn, options, false);
      },
      [executeRequest],
    );

    const requestOrThrow = useCallback(
      <T>(
        apiFn: (opts: ApiCallOptions) => Promise<T>,
        options: UseApiRequestOptions<T>,
      ): Promise<T> => {
        return executeRequest(apiFn, options, true) as Promise<T>;
      },
      [executeRequest],
    );

    return { request, requestOrThrow };
  };
}
