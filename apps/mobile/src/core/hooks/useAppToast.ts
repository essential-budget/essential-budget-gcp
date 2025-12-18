import { useIonToast, ToastOptions } from '@ionic/react';
import { useCallback } from 'react';

/**
 * App-wide toast hook with consistent positioning and styling.
 *
 * All toasts appear in the top-left corner with an X close button.
 * Provides common presets for success, error, warning, and info toasts.
 *
 * @example
 * ```typescript
 * const { present, presentSuccess, presentError } = useAppToast();
 *
 * // Custom toast
 * present({ message: 'Custom message' });
 *
 * // Success toast
 * presentSuccess('Item saved successfully');
 *
 * // Error toast
 * presentError('Failed to save item');
 * ```
 */
export function useAppToast() {
  const [presentIonToast, dismissIonToast] = useIonToast();

  const present = useCallback(
    (options: Omit<ToastOptions, 'position' | 'cssClass'> & { cssClass?: string }) => {
      const { cssClass, buttons, ...rest } = options;
      // Add X close button if no buttons provided, or append to existing buttons
      const closeButton = { text: '✕', role: 'cancel' };
      const toastButtons = buttons ? [...buttons, closeButton] : [closeButton];

      return presentIonToast({
        ...rest,
        buttons: toastButtons,
        position: 'top',
        cssClass: `app-toast-top-left ${cssClass || ''}`.trim(),
        duration: options.duration ?? 3000,
      });
    },
    [presentIonToast]
  );

  const presentSuccess = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'success',
        duration: duration ?? 3000,
      });
    },
    [present]
  );

  const presentError = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'danger',
        duration: duration ?? 5000,
      });
    },
    [present]
  );

  const presentWarning = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'warning',
        duration: duration ?? 4000,
      });
    },
    [present]
  );

  const presentInfo = useCallback(
    (message: string, duration?: number) => {
      return present({
        message,
        color: 'medium',
        duration: duration ?? 3000,
      });
    },
    [present]
  );

  return {
    present,
    dismiss: dismissIonToast,
    presentSuccess,
    presentError,
    presentWarning,
    presentInfo,
  };
}
