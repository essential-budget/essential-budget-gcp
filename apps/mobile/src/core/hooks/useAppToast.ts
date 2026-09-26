import { useIonToast, ToastOptions } from '@ionic/react';
import { useCallback } from 'react';
import { ApiErrorHandler } from '@eb-app/sse-client';
import { recordError } from '@/core/features/error-logging/store/errorLog.store';
import {
  logDetailForApiError,
  logDetailForError,
  type ToastLogDetail,
} from '@/core/features/error-logging/utils/logDetail';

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
 * Longest toast message that stays on one line.
 *
 * The toast sits in the header strip beside the logo, so it gets about one
 * line: ~337px on a Pixel 5, which is roughly 55-60 characters. Past that it
 * wraps, and a two-line toast is taller than the 60px header, so it overhangs
 * onto the content below (measured at CSS y=8->76 on a Pixel 5 capture).
 */
export const TOAST_MESSAGE_MAX = 56;

/**
 * Bound a toast message to one line, shortening the user-authored NAME rather
 * than the sentence.
 *
 * Applied centrally in `present()` rather than at each call site. Doing it at
 * the call sites meant editing four large page components that no test loads,
 * to bound a value in one; here it is one tested function that every toast
 * gets for free, including ones nobody has written yet.
 *
 * Names reach a toast quoted (`Icon set "Foo" downloaded`), and the quoted
 * span is exactly the part the user already knows - they just typed it. The
 * sentence around it carries the verb ("downloaded", "backup created"), which
 * is the only part they cannot reconstruct, so that is what survives.
 *
 * A message with no quoted name is left whole, and so is one whose sentence
 * alone already exceeds the line. Truncating the tail of a sentence drops the
 * part the user cannot reconstruct: the first version of this cut the
 * receipt-sync toast to "Your budget was built from your receipts: 2 budget
 * lin..." and the e2e journey spec caught it. Bound the NAME, never the
 * message (run-state decision D5); a long sentence wraps, as it did before.
 *
 * Schema caps names at 50 (`validation-helpers.ts:251`), so a name near that
 * cap is what pushes a message over the line.
 */
export function boundToastMessage(message: string): string {
  if (message.length <= TOAST_MESSAGE_MAX) return message;

  const opened = message.indexOf('"');
  const closed = opened === -1 ? -1 : message.lastIndexOf('"');
  if (opened !== -1 && closed > opened + 1) {
    const before = message.slice(0, opened + 1);
    const name = message.slice(opened + 1, closed);
    const after = message.slice(closed);
    // What the name may spend once the sentence around it is paid for.
    const budget = TOAST_MESSAGE_MAX - before.length - after.length;
    if (budget >= 2) {
      return `${before}${name.slice(0, budget - 1)}…${after}`;
    }
  }

  return message;
}

// ============================================================================
// Toast stacking
// ============================================================================
//
// Every Ionic toast is its own fixed overlay anchored at the same spot, so
// simultaneous toasts render on top of each other. Stacking is retrofitted
// here: each open app toast gets a translateY offset (a CSS var the class in
// global.scss applies to the overlay host) equal to the summed heights of the
// toasts above it. Offsets are recomputed when any toast presents or
// dismisses, so the stack collapses upward as toasts expire. Declarative
// <IonToast> instances participate too: the document-level listeners fire on
// THEIR lifecycle events as well, as long as they carry APP_TOAST_CSS_CLASS.

/** Vertical gap between stacked toasts, in px. */
const TOAST_STACK_GAP = 8;

/** CSS var read by ion-toast.app-toast-top-left in global.scss. */
export const TOAST_STACK_OFFSET_VAR = '--app-toast-stack-offset';

/**
 * Pure offset math: given the rendered heights of the open toasts in display
 * order, the translateY each should get. A zero-height entry (not yet
 * measurable) occupies no slot, so followers do not leave a hole for it.
 */
export function computeToastStackOffsets(heights: number[]): number[] {
  const offsets: number[] = [];
  let offset = 0;
  for (const height of heights) {
    offsets.push(offset);
    if (height > 0) offset += height + TOAST_STACK_GAP;
  }
  return offsets;
}

/** The open (not dismissing) app toasts, in presentation (DOM) order. */
function openAppToasts(): HTMLElement[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(`ion-toast.${APP_TOAST_CSS_CLASS}`),
  ).filter((el) => el.isConnected && !el.classList.contains('overlay-hidden'));
}

/** A toast's rendered height (the positioned wrapper inside its shadow root). */
function toastHeight(el: HTMLElement): number {
  const wrapper = el.shadowRoot?.querySelector('.toast-wrapper');
  return wrapper ? wrapper.getBoundingClientRect().height : 0;
}

function restackAppToasts(): void {
  const toasts = openAppToasts();
  const offsets = computeToastStackOffsets(toasts.map(toastHeight));
  toasts.forEach((el, i) => {
    el.style.setProperty(TOAST_STACK_OFFSET_VAR, `${offsets[i]}px`);
  });
}

/** The offset a NEW toast should open at: below everything already open. */
function nextToastStackOffset(): number {
  const heights = openAppToasts().map(toastHeight);
  const offsets = computeToastStackOffsets([...heights, 0]);
  return offsets[offsets.length - 1];
}

// One document-level listener pair keeps the stack packed. Ionic lifecycle
// events are composed and bubble, so this covers imperative AND declarative
// toasts. The dismissed element is torn down right after its event, so the
// recompute waits a frame to see the post-teardown DOM.
let stackListenersInstalled = false;
function ensureToastStackListeners(): void {
  if (stackListenersInstalled || typeof document === 'undefined') return;
  stackListenersInstalled = true;
  document.addEventListener('ionToastDidPresent', () => restackAppToasts());
  document.addEventListener('ionToastDidDismiss', () => {
    requestAnimationFrame(restackAppToasts);
  });
}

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

// ============================================================================
// Error log capture
// ============================================================================
// `present()` is the one function every app toast passes through, so it is
// where the in-app error log records what the user saw: every 'danger' toast
// with a string message, using the RAW message (before boundToastMessage cuts
// a quoted name) so the log's detail dialog can show what the one-line toast
// could not. `presentError` / `presentApiError` add an app-level `logDetail`
// (built by `error-logging/utils/logDetail.ts`) that is recorded and STRIPPED
// before the options reach Ionic. Warning and info toasts are never recorded.
// Design: docs/core-platform/features/error-log/client-log.md.

/** Options `present()` accepts: Ionic's, minus the placement it owns, plus the log detail. */
export type AppToastOptions = Omit<ToastOptions, 'position' | 'cssClass'> & {
  cssClass?: string;
  logDetail?: ToastLogDetail;
};

/**
 * Record one danger toast without ever letting the recorder stop the toast:
 * the log exists to keep what the user saw, so a failure inside it is logged
 * to the console and the toast still presents.
 */
function recordDangerToast(message: string, logDetail?: ToastLogDetail): void {
  const name = logDetail?.name ?? 'Error';
  const detail = logDetail?.detail ?? null;
  try {
    recordError({ message, name, detail });
  } catch (error) {
    console.error('[useAppToast] error log recorder failed:', error);
  }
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
  ensureToastStackListeners();

  const present = useCallback(
    (options: AppToastOptions) => {
      const { cssClass, buttons, htmlAttributes, logDetail, ...rest } = options;
      // Every danger toast is an error the user saw: record it (the RAW
      // message, before the name bound below) for the in-app error log.
      // `logDetail` is app-level and is stripped here; Ionic never sees it.
      if (rest.color === 'danger' && typeof rest.message === 'string') {
        recordDangerToast(rest.message, logDetail);
      }
      // Add X close button if no buttons provided, or append to existing buttons
      const closeButton = { text: '✕', role: 'cancel' };
      const toastButtons = buttons ? [...buttons, closeButton] : [closeButton];

      return presentIonToast({
        ...rest,
        // Bounds the quoted NAME only (D5); a long sentence wraps. Applied
        // here so every toast gets it, including ones added later.
        ...(typeof rest.message === 'string'
          ? { message: boundToastMessage(rest.message) }
          : {}),
        buttons: toastButtons,
        position: APP_TOAST_POSITION,
        cssClass: `${APP_TOAST_CSS_CLASS} ${cssClass || ''}`.trim(),
        duration: options.duration ?? 3000,
        // Open already slotted below the toasts on screen, so the entry
        // animation never plays on top of them (the did-present restack is
        // then a no-op correction).
        htmlAttributes: {
          ...htmlAttributes,
          style: [
            (htmlAttributes as Record<string, unknown> | undefined)?.style,
            `${TOAST_STACK_OFFSET_VAR}: ${nextToastStackOffset()}px`,
          ]
            .filter(Boolean)
            .join('; '),
        },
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
        logDetail: logDetailForError(errorOrMessage),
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
        logDetail: logDetailForApiError(error, sanitized),
      });
    },
    [present],
  );

  /**
   * Present a version conflict warning toast.
   * Used when a record changed between load and save (another tab or device,
   * another member, or a system write). Neutral: it never guesses who.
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
        ? `This ${entityType} changed since you opened it. Your changes were not saved.`
        : 'This record changed since you opened it. Your changes were not saved.';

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
