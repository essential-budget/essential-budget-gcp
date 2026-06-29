import { useIonToast, ToastOptions } from '@ionic/react';
import { useCallback } from 'react';
import { ApiErrorHandler } from '@eb-app/sse-client';

// Singleton instance - ApiErrorHandler is stateless, no need to recreate
const apiErrorHandler = new ApiErrorHandler();

/**
 * Canonical toast placement. Use these so every app toast opens in the same
 * spot (top, by the logo) - whether raised through this hook's present() or
 * rendered as a declarative <IonToast> (e.g. the receipts auto-link toast,
 * which cannot use present() because the imperative overlay does not survive
 * the receipts SSE re-render burst).
 */
export const APP_TOAST_POSITION = 'top' as const;
export const APP_TOAST_CSS_CLASS = 'app-toast-top-left';

/**
 * Format error message with optional context.
 * Produces: "Failed to {context}: {message}" or just "{message}"
 */
function formatErrorMessage(message: string, context?: string): string {
  return context ? `Failed to ${context}: ${message}` : message;
}

/**
 * Extract message string from various error types.
 */
function extractMessage(errorOrMessage: unknown): string {
  if (typeof errorOrMessage === 'string') return errorOrMessage;
  if (errorOrMessage instanceof Error) return errorOrMessage.message;
  return 'An error occurred';
}

/**
 * App-wide toast hook with consistent positioning and styling.
 *
 * All toasts appear in the top-left corner with an X close button.
 * Provides common presets for success, error, warning, and info toasts.
 *
 * ## Error Handling Pattern
 *
 * Use `guardOffline()` before API calls for immediate feedback, then
 * `presentApiError()` in catch blocks for sanitized error display:
 *
 * ```typescript
 * const handleSave = async () => {
 *   if (guardOffline()) return;
 *   try {
 *     await api.save(data);
 *     presentSuccess('Saved!');
 *   } catch (error) {
 *     presentApiError(error, 'save');
 *   }
 * };
 * ```
 *
 * Use `presentError()` for local/validation errors with known messages:
 *
 * ```typescript
 * if (!isValid) {
 *   presentError('Invalid input', 'validate form');
 *   return;
 * }
 * ```
 */
export function useAppToast() {
  const [presentIonToast, dismissIonToast] = useIonToast();

  const present = useCallback(
    (
      options: Omit<ToastOptions, 'position' | 'cssClass'> & {
        cssClass?: string;
      },
    ) => {
      const { cssClass, buttons, ...rest } = options;
      // Add X close button if no buttons provided, or append to existing buttons
      const closeButton = { text: '✕', role: 'cancel' };
      const toastButtons = buttons ? [...buttons, closeButton] : [closeButton];

      return presentIonToast({
        ...rest,
        buttons: toastButtons,
        position: APP_TOAST_POSITION,
        cssClass: `${APP_TOAST_CSS_CLASS} ${cssClass || ''}`.trim(),
        duration: options.duration ?? 3000,
      });
    },
    [presentIonToast],
  );

  const presentSuccess = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'success',
        duration: duration ?? 3000,
      });
    },
    [present],
  );

  /**
   * Present an error toast for local/validation errors where you know the message.
   *
   * @param errorOrMessage - Error object or message string
   * @param context - Optional context (e.g., "validate file") - produces "Failed to {context}: {message}"
   *
   * @example
   * ```typescript
   * // Simple message
   * presentError('Invalid input');
   *
   * // With context
   * presentError('File too large', 'upload');  // "Failed to upload: File too large"
   * presentError(validationError, 'parse config');
   * ```
   */
  const presentError = useCallback(
    (errorOrMessage: unknown, context?: string) => {
      const message = formatErrorMessage(
        extractMessage(errorOrMessage),
        context,
      );
      return present({
        message,
        color: 'danger',
        duration: 5000,
      });
    },
    [present],
  );

  const presentWarning = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'warning',
        duration: duration ?? 4000,
      });
    },
    [present],
  );

  const presentInfo = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'medium',
        duration: duration ?? 3000,
      });
    },
    [present],
  );

  /**
   * Check if offline and show a warning toast. Returns true if offline.
   * Use this before API calls for immediate feedback.
   *
   * @example
   * ```typescript
   * const handleSave = async () => {
   *   if (guardOffline()) return;
   *   await saveData();
   * };
   * ```
   */
  const guardOffline = useCallback((): boolean => {
    if (!navigator.onLine) {
      present({
        message: 'You are offline. Please check your internet connection.',
        color: 'warning',
        duration: 4000,
      });
      return true;
    }
    return false;
  }, [present]);

  /**
   * Present a sanitized API error. Use this in catch blocks after API calls.
   *
   * Uses ApiErrorHandler to:
   * - Sanitize error messages (remove stack traces, internal details)
   * - Map HTTP status codes to user-friendly messages
   * - Detect network/timeout errors
   *
   * Note: Use `guardOffline()` BEFORE the API call for immediate feedback.
   * ApiErrorHandler will detect network failures if they occur mid-request.
   *
   * @param error - The caught error from an API call
   * @param context - Operation context (e.g., "save", "delete") - produces "Failed to {context}: {message}"
   *
   * @example
   * ```typescript
   * try {
   *   await api.deleteItem(id);
   *   presentSuccess('Item deleted');
   * } catch (error) {
   *   presentApiError(error, 'delete item');
   * }
   * ```
   */
  const presentApiError = useCallback(
    (error: unknown, context?: string) => {
      // ApiErrorHandler sanitizes and detects network/timeout errors
      const sanitized = apiErrorHandler.sanitize(error);
      const message = formatErrorMessage(sanitized.message, context);

      return present({
        message,
        color: 'danger',
        duration: 5000,
      });
    },
    [present],
  );

  /**
   * Present a version conflict warning toast.
   * Used when another user modified a record between load and save.
   *
   * @param entityType - Optional entity type for context (e.g., "item", "budget")
   *
   * @example
   * ```typescript
   * // In useApiRequest when no onVersionConflict handler is provided
   * if (isVersionConflictError(error)) {
   *   presentVersionConflict('item');
   * }
   * ```
   */
  const presentVersionConflict = useCallback(
    (entityType?: string) => {
      const message = entityType
        ? `Someone else edited this ${entityType}. Your changes were not saved.`
        : 'Someone else edited this record. Your changes were not saved.';

      return present({
        message,
        color: 'warning',
        duration: 6000,
      });
    },
    [present],
  );

  return {
    present,
    dismiss: dismissIonToast,
    presentSuccess,
    presentError,
    presentWarning,
    presentInfo,
    guardOffline,
    presentApiError,
    presentVersionConflict,
  };
}
