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
 * - The OS permission is observed live: the Permissions API `change` event
 *   where available, plus a visibility/focus fallback that re-reads
 *   `Notification.permission`. This covers the "user unblocks the site in
 *   browser settings and returns" flow without an app restart. When the
 *   observed permission transitions to granted, the token sync runs
 *   automatically.
 * - Foreground FCM messages are a deliberate no-op: the SSE-driven toast is
 *   the in-app alert; the OS notification only appears when no app window
 *   is visible (service worker dedup).
 *
 * The Web Push certificate public key (VAPID) ships as plain client config
 * via VITE_FIREBASE_VAPID_KEY; it is not a secret.
 */

export type PushPermissionState = NotificationPermission | 'unsupported';

/**
 * Outcome of `enablePush()`:
 * - `granted-and-registered`: push is active on this device.
 * - `declined`: the user did not grant the OS prompt. Not an error; the UI
 *   state is the feedback.
 * - `failed`: permission flow or token registration threw, or FCM is not
 *   available here. Callers should surface this to the user.
 */
export type EnablePushOutcome =
  | 'granted-and-registered'
  | 'declined'
  | 'failed';

export interface UsePushTokenResult {
  /**
   * Whether push is on for THIS device (defect D-017), or null until the
   * token has been registered and the server has told us. Null means "not
   * known yet", which is NOT the same as off: the toggle stays unchecked but
   * the distinction matters, because a device that has never registered has
   * no state to show.
   */
  deviceEnabled: boolean | null;
  /** Turn push on or off for THIS device only. */
  setDeviceEnabled: (enabled: boolean) => Promise<void>;
  /** Current OS permission, observed live, or 'unsupported'. */
  permission: PushPermissionState;
  /**
   * Whether this device/browser can actually do push right now: the APIs
   * exist, FCM is supported, the VAPID key is configured, AND a service worker
   * is registered (without one `getToken()` hangs). `null` until the async
   * check resolves. When false, the UI should hide the push options rather than
   * offer a toggle that can only time out.
   */
  pushSupported: boolean | null;
  /** True while enablePush() is running. */
  isEnabling: boolean;
  /**
   * Request permission + register this device. Call from a user gesture
   * only.
   */
  enablePush: () => Promise<EnablePushOutcome>;
  /** Unregister this device's token (used when turning push off here). */
  disablePushOnThisDevice: () => Promise<void>;
}

function getPermission(): PushPermissionState {
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    return 'unsupported';
  }
  return Notification.permission;
}

/**
 * Time budget for acquiring an FCM token. `navigator.serviceWorker.ready`
 * NEVER resolves when no service worker is active (e.g. a dev server without
 * the PWA SW registered), and `getToken()` can stall too. Without a bound the
 * caller (`enablePush`) hangs, `isEnabling` stays true, and the settings toggle
 * is wedged off-and-disabled with no error. Ten seconds is well beyond a real
 * fetch yet still recovers the UI.
 */
export const TOKEN_FETCH_TIMEOUT_MS = 10_000;

/** Reject if `promise` has not settled within `ms`; clears its own timer. */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error('Timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function fetchToken(): Promise<string | null> {
  if (!(await isSupported())) {
    return null;
  }
  try {
    const registration = await withTimeout(
      navigator.serviceWorker.ready,
      TOKEN_FETCH_TIMEOUT_MS,
    );
    const messaging = getMessaging(app);

    // Foreground messages: deliberate no-op subscriber (see docblock).
    onMessage(messaging, () => {});

    const token = await withTimeout(
      getToken(messaging, {
        vapidKey: import.meta.env.VITE_FIREBASE_VAPID_KEY,
        serviceWorkerRegistration: registration,
      }),
      TOKEN_FETCH_TIMEOUT_MS,
    );
    return token || null;
  } catch (error) {
    // A hung or failed SW/token fetch must not wedge the UI: callers treat a
    // null token as "couldn't enable push" (toast) and reset isEnabling.
    console.error('[usePushToken] Token fetch failed or timed out:', error);
    return null;
  }
}

/**
 * Whether push can actually work here, checked once when the settings UI
 * mounts. Beyond the Notification + service worker APIs existing, FCM must be
 * supported in this browser, the VAPID key configured, and a service worker
 * actually registered — a live registration is required or `getToken()` hangs
 * (see fetchToken / the 10s timeout). Lets unsupported devices hide the push
 * options instead of offering a toggle that only times out.
 */
async function detectPushSupport(): Promise<boolean> {
  if (getPermission() === 'unsupported') return false;
  if (!import.meta.env.VITE_FIREBASE_VAPID_KEY) return false;
  try {
    if (!(await isSupported())) return false;
    const registration = await navigator.serviceWorker.getRegistration();
    return !!registration;
  } catch {
    return false;
  }
}

export function usePushToken(): UsePushTokenResult {
  const [permission, setPermission] =
    useState<PushPermissionState>(getPermission);
  const [pushSupported, setPushSupported] = useState<boolean | null>(null);
  const [isEnabling, setIsEnabling] = useState(false);
  const [deviceEnabled, setDeviceEnabledState] = useState<boolean | null>(null);
  const lastTokenRef = useRef<string | null>(null);
  const syncedRef = useRef(false);
  const permissionRef = useRef(permission);
  const syncInFlightRef = useRef(false);

  /** Fetch the current token and register it with the backend. */
  const syncToken = useCallback(async (): Promise<boolean> => {
    const token = await fetchToken();
    if (!token) {
      return false;
    }
    if (token !== lastTokenRef.current) {
      // The register response carries this device's switch, so the settings
      // toggle can render the right state with no extra round trip (D-017).
      const enabled = await pushApi.registerToken(token, 'web');
      lastTokenRef.current = token;
      setDeviceEnabledState(enabled);
    }
    return true;
  }, []);

  /**
   * Record an observed permission value. On a transition to granted (the
   * user unblocked the site in browser settings and came back), register
   * the token right away so push works without an app restart.
   */
  const applyObservedPermission = useCallback(
    (next: PushPermissionState) => {
      const prev = permissionRef.current;
      permissionRef.current = next;
      setPermission(next);
      if (next !== 'granted' || prev === 'granted') return;
      if (syncInFlightRef.current) return;
      syncInFlightRef.current = true;
      syncToken()
        .catch((error) => {
          console.error(
            '[usePushToken] Token sync after permission change failed:',
            error,
          );
        })
        .finally(() => {
          syncInFlightRef.current = false;
        });
    },
    [syncToken],
  );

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

  // Detect whether push can actually work here (see detectPushSupport). Runs
  // once; consumers hide the push options when this resolves false.
  useEffect(() => {
    let cancelled = false;
    detectPushSupport().then((ok) => {
      if (!cancelled) setPushSupported(ok);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Observe the OS permission live (see docblock).
  useEffect(() => {
    if (getPermission() === 'unsupported') return;

    const reread = () => applyObservedPermission(getPermission());

    // Fallback that always runs: covers browsers without the Permissions
    // API and the "went to settings, came back" flow.
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') reread();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('focus', reread);

    // Permissions API where available: fires without a tab switch.
    let cancelled = false;
    let status: PermissionStatus | null = null;
    try {
      navigator.permissions
        ?.query({ name: 'notifications' as PermissionName })
        .then((result) => {
          if (cancelled) return;
          status = result;
          status.addEventListener('change', reread);
        })
        .catch(() => {
          // Permission name not recognized (older Safari): fallback only.
        });
    } catch {
      // Permissions API absent: fallback only.
    }

    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('focus', reread);
      status?.removeEventListener('change', reread);
    };
  }, [applyObservedPermission]);

  const enablePush = useCallback(async (): Promise<EnablePushOutcome> => {
    if (getPermission() === 'unsupported') {
      return 'failed';
    }
    setIsEnabling(true);
    try {
      const result = await Notification.requestPermission();
      // Direct update, not applyObservedPermission: the sync below is the
      // gesture's own registration, no transition-triggered one on top.
      permissionRef.current = result;
      setPermission(result);
      if (result !== 'granted') {
        return 'declined';
      }
      syncInFlightRef.current = true;
      try {
        const registered = await syncToken();
        return registered ? 'granted-and-registered' : 'failed';
      } finally {
        syncInFlightRef.current = false;
      }
    } catch (error) {
      console.error('[usePushToken] Enable failed:', error);
      return 'failed';
    } finally {
      setIsEnabling(false);
    }
  }, [syncToken]);

  /**
   * Turn push on or off for THIS device. Keeps the token row, so the
   * app-start re-registration cannot switch a disabled device back on.
   */
  const setDeviceEnabled = useCallback(
    async (enabled: boolean): Promise<void> => {
      const token =
        lastTokenRef.current ?? (await fetchToken().catch(() => null));
      if (!token) return;
      lastTokenRef.current = token;
      await pushApi.setTokenEnabled(token, enabled);
      setDeviceEnabledState(enabled);
    },
    [],
  );

  const disablePushOnThisDevice = useCallback(async (): Promise<void> => {
    const token =
      lastTokenRef.current ?? (await fetchToken().catch(() => null));
    if (token) {
      await pushApi.deleteToken(token);
      lastTokenRef.current = null;
    }
  }, []);

  return {
    permission,
    pushSupported,
    isEnabling,
    deviceEnabled,
    setDeviceEnabled,
    enablePush,
    disablePushOnThisDevice,
  };
}
