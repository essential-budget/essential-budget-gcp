import { useCallback, useEffect, useRef } from 'react';
import { useAppToast } from './useAppToast';
import { ApiErrorHandler } from '@eb-app/sse-client';
import type { SanitizedError } from '@eb-app/sse-client';
import { mutationConfirmationTracker } from '@/services/sse/MutationConfirmationTracker';
import { EntityStateStore } from '@/services/api/EntityStateStore';
import { isVersionConflictError } from '@eb-app/sse-client';
import { generateCorrelationId } from '@eb-app/sse-client';
import { recordOwnAction } from '@/services/sse/ownActionCorrelations';

// Singletons for error sanitization and state management
const apiErrorHandler = new ApiErrorHandler();
const stateManager = EntityStateStore.getInstance();

/**
 * Options passed to the API function for SSE confirmation and optimistic updates.
 */
export interface ApiCallOptions {
  /** Correlation ID for request tracing and SSE confirmation tracking */
  correlationId?: string;
  /** Whether to apply optimistic updates (passed through from request options) */
  optimistic?: boolean;
}

/**
 * Result of an API request - discriminated union for type-safe handling.
 *
 * @template T - The type of data returned on success
 * @template E - The type of error data (default: SanitizedError)
 */
export type ApiResult<T, E = SanitizedError> =
  | { ok: true; data: T; error: null }
  | { ok: false; data: null; error: E; offline: boolean };

/**
 * Options for API requests.
 *
 * @template T - The type of data returned on success (for callbacks)
 */
export interface ApiRequestOptions<T = unknown> {
  /** Context for error messages (e.g., "save item" → "Failed to save item: ...") */
  context: string;

  /** Success message to show (optional - no toast if omitted) */
  successMessage?: string | ((data: T) => string);

  /** Whether to show error toast on failure (default: true) */
  showErrorToast?: boolean;

  /** Whether to check offline status before request (default: true) */
  checkOffline?: boolean;

  /**
   * Track SSE confirmation for this mutation.
   * When enabled, if the expected SSE event isn't received within 2 seconds,
   * the SSE connection will be reconnected and budget data refetched.
   * Use this for mutations that should trigger SSE events (create, update, delete).
   * (default: false)
   */
  awaitSSEConfirmation?: boolean;

  /**
   * Timeout in milliseconds for SSE confirmation (default: 2000).
   * Only used when awaitSSEConfirmation is true.
   */
  sseConfirmationTimeoutMs?: number;

  /**
   * Whether SSE confirmation requires a budget to be selected.
   * Set to false for non-budget mutations like themes and icon sets.
   * (default: true)
   */
  sseRequiresBudget?: boolean;

  /**
   * Enable optimistic updates for this request.
   * When true, the service method should:
   * 1. Apply optimistic state immediately
   * 2. Call stateManager.trackOptimistic() to register for SSE confirmation
   * The hook will automatically call rollbackOptimistic() on error.
   * (default: false)
   */
  optimistic?: boolean;

  /** Custom success handler (called after success toast, if any) */
  onSuccess?: (data: T) => void;

  /** Custom error handler (called after error toast, if any) */
  onError?: (error: SanitizedError, offline: boolean) => void;

  /**
   * Handler for version conflict errors (optimistic locking failure).
   * Called when another user modified the entity since it was loaded.
   * Receives the server's current version and data for conflict resolution.
   *
   * If provided, showErrorToast is suppressed for version conflicts
   * (assumes the handler will show appropriate UI).
   *
   * @param currentVersion - The server's current version number
   * @param currentData - The server's current entity state
   */
  onVersionConflict?: (currentVersion: number, currentData: unknown) => void;

  /** Cleanup handler - ALWAYS called after request completes (like finally) */
  onSettled?: () => void;
}

/**
 * Hook for making API requests with consistent error handling.
 *
 * ## Guarantees
 * - Offline check before request (configurable)
 * - Consistent error sanitization via ApiErrorHandler
 * - Automatic error toast display (configurable)
 * - Optional success toast with dynamic messages
 * - Type-safe result handling with discriminated unions
 * - Optional SSE confirmation tracking with automatic reconnection
 *
 * ## Usage Patterns
 *
 * ### Pattern 1: Simple result check
 * ```typescript
 * const { request } = useApiRequest();
 *
 * const handleSave = async () => {
 *   const result = await request(
 *     () => api.saveBudget(budget),
 *     { context: 'save budget', successMessage: 'Budget saved!' }
 *   );
 *   if (result.ok) {
 *     onClose();
 *   }
 *   // Error toast already shown if !result.ok
 * };
 * ```
 *
 * ### Pattern 2: Using result data
 * ```typescript
 * const result = await request(
 *   () => api.getItems(),
 *   { context: 'load items' }
 * );
 * if (result.ok) {
 *   setItems(result.data); // data is typed
 * }
 * ```
 *
 * ### Pattern 3: Dynamic success message
 * ```typescript
 * const result = await request(
 *   () => api.deleteItems(ids),
 *   {
 *     context: 'delete items',
 *     successMessage: (count) => `Deleted ${count} items`,
 *   }
 * );
 * ```
 *
 * ### Pattern 4: Loading state with guaranteed cleanup
 * ```typescript
 * const handleDelete = async () => {
 *   setIsDeleting(true);
 *   const result = await request(
 *     () => api.deleteBudget(id),
 *     {
 *       context: 'delete budget',
 *       successMessage: 'Budget deleted',
 *       onSuccess: () => {
 *         setBudgetToDelete(undefined);
 *         onClose();
 *       },
 *       onSettled: () => setIsDeleting(false), // Always runs (like finally)
 *     }
 *   );
 * };
 * ```
 *
 * ### Pattern 5: Custom error handling
 * ```typescript
 * await request(
 *   () => api.save(data),
 *   {
 *     context: 'save',
 *     onError: (error) => {
 *       if (error.code === 'CONFLICT') {
 *         showConflictDialog();
 *       }
 *     },
 *   }
 * );
 * ```
 *
 * ### Pattern 6: Throw on failure (for modals)
 * ```typescript
 * // StandardModalLayout catches errors automatically
 * const handleSave = async () => {
 *   await requestOrThrow(
 *     () => api.save(data),
 *     { context: 'save', showErrorToast: false }
 *   );
 *   onClose();
 * };
 * ```
 *
 * ### Pattern 7: SSE confirmation tracking for mutations
 * ```typescript
 * // Track SSE confirmation - reconnects SSE if event not received within 2s
 * const result = await request(
 *   (opts) => api.deleteItem(id, opts), // Pass opts to get correlationId
 *   {
 *     context: 'delete item',
 *     successMessage: 'Item deleted',
 *     awaitSSEConfirmation: true, // Enable SSE tracking
 *   }
 * );
 * ```
 */
export function useApiRequest() {
  const {
    guardOffline,
    presentSuccess,
    presentApiError,
    presentVersionConflict,
  } = useAppToast();

  // Track mount status to prevent toasts after unmount
  const mountedRef = useRef(true);
  useEffect(
    () => () => {
      mountedRef.current = false;
    },
    [],
  );

  /**
   * Internal shared implementation for both request() and requestOrThrow().
   * mode 'return': returns ApiResult (never throws)
   * mode 'throw': returns data directly (throws on error)
   */
  async function executeRequest<T>(
    fn: ((opts: ApiCallOptions) => Promise<T>) | (() => Promise<T>),
    options: ApiRequestOptions<T>,
    mode: 'return' | 'throw',
  ): Promise<ApiResult<T> | T> {
    const {
      context,
      successMessage,
      showErrorToast = true,
      checkOffline = true,
      awaitSSEConfirmation = false,
      sseConfirmationTimeoutMs = 2000,
      sseRequiresBudget = true,
      optimistic = false,
      onSuccess,
      onError,
      onVersionConflict,
      onSettled,
    } = options;

    // Generate correlation ID if tracking SSE confirmation or using optimistic updates
    const correlationId =
      awaitSSEConfirmation || optimistic ? generateCorrelationId() : undefined;

    // Remember this as one of our own actions so SSE-driven own-action features
    // (the D9 balance toast) can tell a co-editor's change on a shared budget
    // from a change we initiated. Lifecycle-independent of the optimistic /
    // confirmation registries, which clear before a debounced toast fires.
    if (correlationId) recordOwnAction(correlationId);

    // Pre-flight offline check
    if (checkOffline && guardOffline()) {
      const error: SanitizedError = {
        message: 'You are offline. Please check your internet connection.',
        code: 'OFFLINE',
      };
      try {
        onError?.(error, true);
      } catch (e) {
        console.error('onError callback threw:', e);
      }
      try {
        onSettled?.();
      } catch (e) {
        console.error('onSettled callback threw:', e);
      }
      if (mode === 'throw') {
        const offlineError = new Error(error.message) as Error & {
          code: string;
        };
        offlineError.code = 'OFFLINE';
        throw offlineError;
      }
      return { ok: false, data: null, error, offline: true };
    }

    // Register SSE tracking BEFORE the API call to prevent race conditions
    // where the SSE event arrives before tracking is registered
    if (awaitSSEConfirmation && correlationId) {
      mutationConfirmationTracker.trackMutation(
        correlationId,
        sseConfirmationTimeoutMs,
        sseRequiresBudget,
      );
    }

    try {
      // Call the API function with correlationId and optimistic flag
      const data = await fn({ correlationId, optimistic });

      // Start the confirmation countdown only now: the confirming SSE event
      // cannot exist before the backend commits, so the HTTP round-trip
      // must not eat into the window (C-H1). No-op if the event already
      // confirmed during the request.
      if (awaitSSEConfirmation && correlationId) {
        mutationConfirmationTracker.armTimeout(correlationId);
      }

      // Show success toast (only if component is still mounted)
      // Wrapped in try/catch to prevent successMessage errors from triggering
      // SSE cancellation or optimistic rollback on an otherwise successful API call
      if (successMessage && mountedRef.current) {
        try {
          const message =
            typeof successMessage === 'function'
              ? successMessage(data)
              : successMessage;
          presentSuccess(message);
        } catch (e) {
          console.error('successMessage callback threw:', e);
        }
      }

      // Callbacks fire regardless of mount state (callers may need cleanup)
      try {
        onSuccess?.(data);
      } catch (e) {
        console.error('onSuccess callback threw:', e);
      }
      if (mode === 'throw') return data;
      return { ok: true, data, error: null };
    } catch (rawError) {
      // Cancel SSE tracking on failure
      if (awaitSSEConfirmation && correlationId) {
        mutationConfirmationTracker.cancelTracking(correlationId);
      }

      // Rollback optimistic update on error
      if (optimistic && correlationId) {
        stateManager.rollbackOptimistic(correlationId);
      }

      // Handle version conflict errors specially
      if (isVersionConflictError(rawError)) {
        if (onVersionConflict) {
          try {
            onVersionConflict(rawError.currentVersion, rawError.currentData);
          } catch (e) {
            console.error('onVersionConflict callback threw:', e);
          }
        } else if (showErrorToast && mountedRef.current) {
          presentVersionConflict();
        }

        const error: SanitizedError = {
          message: rawError.message,
          code: 'VERSION_CONFLICT',
        };
        try {
          onError?.(error, false);
        } catch (e) {
          console.error('onError callback threw:', e);
        }
        if (mode === 'throw') throw rawError;
        return { ok: false, data: null, error, offline: false };
      }

      // Sanitize the error
      const error = apiErrorHandler.sanitize(rawError);

      if (showErrorToast && mountedRef.current) {
        presentApiError(rawError, context);
      }

      try {
        onError?.(error, false);
      } catch (e) {
        console.error('onError callback threw:', e);
      }
      if (mode === 'throw') throw rawError;
      return { ok: false, data: null, error, offline: false };
    } finally {
      try {
        onSettled?.();
      } catch (e) {
        console.error('onSettled callback threw:', e);
      }
    }
  }

  /**
   * Execute an API request with automatic error handling.
   * Returns a discriminated union result - never throws.
   */
  const request = useCallback(
    async <T>(
      fn: ((opts: ApiCallOptions) => Promise<T>) | (() => Promise<T>),
      options: ApiRequestOptions<T>,
    ): Promise<ApiResult<T>> => {
      return executeRequest(fn, options, 'return') as Promise<ApiResult<T>>;
    },
    [guardOffline, presentSuccess, presentApiError, presentVersionConflict],
  );

  /**
   * Execute an API request, throwing on failure.
   * Use when you need to propagate errors (e.g., in StandardModalLayout onSave).
   */
  const requestOrThrow = useCallback(
    async <T>(
      fn: ((opts: ApiCallOptions) => Promise<T>) | (() => Promise<T>),
      options: ApiRequestOptions<T>,
    ): Promise<T> => {
      return executeRequest(fn, options, 'throw') as Promise<T>;
    },
    [guardOffline, presentSuccess, presentApiError, presentVersionConflict],
  );

  return { request, requestOrThrow };
}

/**
 * Type helper for extracting data type from ApiResult.
 *
 * @example
 * ```typescript
 * type Items = ExtractApiData<typeof result>; // Item[]
 * ```
 */
export type ExtractApiData<R> =
  R extends ApiResult<infer T, unknown> ? T : never;
