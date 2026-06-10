import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getMessaging,
  getToken,
  isSupported,
  onMessage,
} from 'firebase/messaging';
import { app } from '@/core/config/firebase-config';
import { pushApi } from '@/services/api/entities/PushApiService';

/**
 * FCM token lifecycle for this device/browser.
 *
 * - `enablePush()` MUST be called from a user gesture (settings toggle,
 *   discovery card tap): it requests OS permission, fetches the FCM token
 *   against the app's single service worker registration, and registers it
 *   with the backend.
 * - On app start, if permission is already granted, the hook re-fetches and
 *   re-registers the token automatically (FCM rotates tokens). A re-sync
 *   never flips the user's master push preference (server-side guarantee).
 * - Foreground FCM messages are a deliberate no-op: the SSE-driven toast is
 *   the in-app alert; the OS notification only appears when no app window
 *   is visible (service worker dedup).
 *
 * The Web Push certificate public key (VAPID) ships as plain client config
 * via VITE_FIREBASE_VAPID_KEY; it is not a secret.
 */

export type PushPermissionState = NotificationPermission | 'unsupported';

export interface UsePushTokenResult {
  /** Current OS permission, or 'unsupported' when push cannot work here. */
  permission: PushPermissionState;
  /** True while enablePush() is running. */
  isEnabling: boolean;
  /**
   * Request permission + register this device. Returns true when push is
   * active. Call from a user gesture only.
   */
  enablePush: () => Promise<boolean>;
  /** Unregister this device's token (used when turning push off here). */
  disablePushOnThisDevice: () => Promise<void>;
}

function getPermission(): PushPermissionState {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  return Notification.permission;
}

async function fetchToken(): Promise<string | null> {
  if (!(await isSupported())) {
    return null;
  }
  const registration = await navigator.serviceWorker.ready;
  const messaging = getMessaging(app);

  // Foreground messages: deliberate no-op subscriber (see docblock).
  onMessage(messaging, () => {});

  const token = await getToken(messaging, {
    vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
    serviceWorkerRegistration: registration,
  });
  return token || null;
}

export function usePushToken(): UsePushTokenResult {
  const [permission, setPermission] =
    useState<PushPermissionState>(getPermission);
  const [isEnabling, setIsEnabling] = useState(false);
  const lastTokenRef = useRef<string | null>(null);
  const syncedRef = useRef(false);

  /** Fetch the current token and register it with the backend. */
  const syncToken = useCallback(async (): Promise<boolean> => {
    const token = await fetchToken();
    if (!token) {
      return false;
    }
    if (token !== lastTokenRef.current) {
      await pushApi.registerToken(token, 'web');
      lastTokenRef.current = token;
    }
    return true;
  }, []);

  // App start: if permission is already granted, re-sync the (possibly
  // rotated) token. Never prompts.
  useEffect(() => {
    if (syncedRef.current) return;
    syncedRef.current = true;
    if (getPermission() !== 'granted') return;

    syncToken().catch((error) => {
      console.error('[usePushToken] Token re-sync failed:', error);
    });
  }, [syncToken]);

  const enablePush = useCallback(async (): Promise<boolean> => {
    if (getPermission() === 'unsupported') {
      return false;
    }
    setIsEnabling(true);
    try {
      const result = await Notification.requestPermission();
      setPermission(result);
      if (result !== 'granted') {
        return false;
      }
      return await syncToken();
    } catch (error) {
      console.error('[usePushToken] Enable failed:', error);
      return false;
    } finally {
      setIsEnabling(false);
    }
  }, [syncToken]);

  const disablePushOnThisDevice = useCallback(async (): Promise<void> => {
    const token =
      lastTokenRef.current ?? (await fetchToken().catch(() => null));
    if (token) {
      await pushApi.deleteToken(token);
      lastTokenRef.current = null;
    }
  }, []);

  return { permission, isEnabling, enablePush, disablePushOnThisDevice };
}
