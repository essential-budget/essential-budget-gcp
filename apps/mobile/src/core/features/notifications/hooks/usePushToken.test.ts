import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const {
  mockGetToken,
  mockIsSupported,
  mockOnMessage,
  mockGetMessaging,
  mockRegisterToken,
  mockDeleteToken,
  mockSetTokenEnabled,
} = vi.hoisted(() => ({
  mockGetToken: vi.fn(),
  mockIsSupported: vi.fn(),
  mockOnMessage: vi.fn(),
  mockGetMessaging: vi.fn(() => ({ kind: 'messaging' })),
  mockRegisterToken: vi.fn(),
  mockDeleteToken: vi.fn(),
  mockSetTokenEnabled: vi.fn(),
}));

vi.mock('firebase/messaging', () => ({
  getMessaging: mockGetMessaging,
  getToken: mockGetToken,
  isSupported: mockIsSupported,
  onMessage: mockOnMessage,
}));

vi.mock('@/core/config/firebase-config', () => ({
  app: { kind: 'app' },
}));

vi.mock('@/services/api/entities/PushApiService', () => ({
  pushApi: {
    registerToken: mockRegisterToken,
    deleteToken: mockDeleteToken,
    setTokenEnabled: mockSetTokenEnabled,
  },
}));

import { usePushToken, TOKEN_FETCH_TIMEOUT_MS } from './usePushToken';

const fakeRegistration = { kind: 'sw-registration' };

/**
 * Install a mutable stub Notification global with the given permission.
 * Mutate `stub.permission` to simulate the user changing the browser
 * setting out-of-band.
 */
function stubNotification(
  permission: NotificationPermission,
  requestResult?: NotificationPermission,
) {
  const stub = {
    permission,
    requestPermission: vi.fn(async () => requestResult ?? permission),
  };
  vi.stubGlobal('Notification', stub);
  return stub;
}

function stubServiceWorker() {
  Object.defineProperty(navigator, 'serviceWorker', {
    value: {
      ready: Promise.resolve(fakeRegistration),
      getRegistration: vi.fn(async () => fakeRegistration),
    },
    configurable: true,
  });
}

/** Install a stub Permissions API whose `change` event we can fire. */
function stubPermissionsApi() {
  const listeners = new Set<() => void>();
  const status = {
    state: 'prompt',
    addEventListener: vi.fn((_event: string, cb: () => void) => {
      listeners.add(cb);
    }),
    removeEventListener: vi.fn((_event: string, cb: () => void) => {
      listeners.delete(cb);
    }),
  };
  const query = vi.fn().mockResolvedValue(status);
  Object.defineProperty(navigator, 'permissions', {
    value: { query },
    configurable: true,
  });
  return {
    status,
    query,
    fireChange: () => listeners.forEach((cb) => cb()),
  };
}

describe('usePushToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubServiceWorker();
    vi.stubEnv('VITE_FIREBASE_VAPID_KEY', 'test-vapid-key');
    mockIsSupported.mockResolvedValue(true);
    mockGetToken.mockResolvedValue('fcm-token-1');
    mockRegisterToken.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    Reflect.deleteProperty(navigator, 'permissions');
  });

  it('detects push as supported when APIs, FCM, VAPID, and a registered SW are present', async () => {
    stubNotification('default');
    const { result } = renderHook(() => usePushToken());
    await waitFor(() => expect(result.current.pushSupported).toBe(true));
  });

  it('detects push as unsupported when no service worker is registered', async () => {
    stubNotification('default');
    Object.defineProperty(navigator, 'serviceWorker', {
      value: {
        ready: Promise.resolve(fakeRegistration),
        getRegistration: vi.fn(async () => undefined),
      },
      configurable: true,
    });
    const { result } = renderHook(() => usePushToken());
    await waitFor(() => expect(result.current.pushSupported).toBe(false));
  });

  it('detects push as unsupported when FCM is not supported in this browser', async () => {
    stubNotification('default');
    mockIsSupported.mockResolvedValue(false);
    const { result } = renderHook(() => usePushToken());
    await waitFor(() => expect(result.current.pushSupported).toBe(false));
  });

  it('reports unsupported when the Notification API is missing', async () => {
    vi.stubGlobal('Notification', undefined);
    const { result } = renderHook(() => usePushToken());
    expect(result.current.permission).toBe('unsupported');

    let outcome = '';
    await act(async () => {
      outcome = await result.current.enablePush();
    });
    expect(outcome).toBe('failed');
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('returns declined and registers nothing when the user denies the prompt', async () => {
    stubNotification('default', 'denied');
    const { result } = renderHook(() => usePushToken());

    let outcome = '';
    await act(async () => {
      outcome = await result.current.enablePush();
    });

    expect(outcome).toBe('declined');
    expect(result.current.permission).toBe('denied');
    expect(mockGetToken).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('enables push: permission -> getToken against the SW registration -> register', async () => {
    const { requestPermission } = stubNotification('default', 'granted');
    const { result } = renderHook(() => usePushToken());

    let outcome = '';
    await act(async () => {
      outcome = await result.current.enablePush();
    });

    expect(outcome).toBe('granted-and-registered');
    expect(requestPermission).toHaveBeenCalled();
    expect(mockGetToken).toHaveBeenCalledWith(
      { kind: 'messaging' },
      expect.objectContaining({ serviceWorkerRegistration: fakeRegistration }),
    );
    expect(mockRegisterToken).toHaveBeenCalledWith('fcm-token-1', 'web');
    // Foreground messages are a deliberate no-op subscriber.
    expect(mockOnMessage).toHaveBeenCalled();
  });

  it('returns failed when token fetch throws after permission is granted', async () => {
    stubNotification('default', 'granted');
    mockGetToken.mockRejectedValue(new Error('messaging/failed-sw'));
    const consoleSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { result } = renderHook(() => usePushToken());

    let outcome = '';
    await act(async () => {
      outcome = await result.current.enablePush();
    });

    expect(outcome).toBe('failed');
    expect(mockRegisterToken).not.toHaveBeenCalled();
    // Diagnostics stay on the console.
    expect(consoleSpy).toHaveBeenCalled();
    consoleSpy.mockRestore();
  });

  it('recovers to failed (not stuck enabling) when the service worker never becomes ready', async () => {
    vi.useFakeTimers();
    try {
      stubNotification('default', 'granted');
      // SW ready never resolves — mirrors a dev server with no registered SW,
      // the case that used to hang enablePush and wedge the toggle disabled.
      Object.defineProperty(navigator, 'serviceWorker', {
        value: { ready: new Promise<never>(() => {}) },
        configurable: true,
      });
      const consoleSpy = vi
        .spyOn(console, 'error')
        .mockImplementation(() => {});
      const { result } = renderHook(() => usePushToken());

      let outcome = '';
      await act(async () => {
        const pending = result.current.enablePush();
        await vi.advanceTimersByTimeAsync(TOKEN_FETCH_TIMEOUT_MS + 10);
        outcome = await pending;
      });

      expect(outcome).toBe('failed');
      // The toggle reads isEnabling for its disabled state; it must reset.
      expect(result.current.isEnabling).toBe(false);
      expect(mockRegisterToken).not.toHaveBeenCalled();
      consoleSpy.mockRestore();
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns failed when FCM is unsupported in this browser', async () => {
    stubNotification('granted');
    mockIsSupported.mockResolvedValue(false);
    const { result } = renderHook(() => usePushToken());

    let outcome = '';
    await act(async () => {
      outcome = await result.current.enablePush();
    });

    expect(outcome).toBe('failed');
    expect(mockGetToken).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('re-syncs the token on mount when permission is already granted', async () => {
    stubNotification('granted');
    renderHook(() => usePushToken());

    await waitFor(() => {
      expect(mockRegisterToken).toHaveBeenCalledWith('fcm-token-1', 'web');
    });
  });

  it('never prompts or registers on mount when permission was not granted', async () => {
    const { requestPermission } = stubNotification('default');
    const { result } = renderHook(() => usePushToken());

    // Let the mount effects (incl. the support probe) settle.
    await waitFor(() => expect(result.current.pushSupported).not.toBeNull());

    expect(requestPermission).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('updates permission from the Permissions API change event and syncs the token', async () => {
    const notification = stubNotification('denied');
    const { query, fireChange } = stubPermissionsApi();
    const { result } = renderHook(() => usePushToken());

    expect(result.current.permission).toBe('denied');
    await waitFor(() => {
      expect(query).toHaveBeenCalledWith({ name: 'notifications' });
    });

    // The user unblocks the site in browser settings.
    notification.permission = 'granted';
    await act(async () => {
      fireChange();
    });

    expect(result.current.permission).toBe('granted');
    await waitFor(() => {
      expect(mockRegisterToken).toHaveBeenCalledWith('fcm-token-1', 'web');
    });
  });

  it('re-reads permission on visibilitychange and window focus (fallback path)', async () => {
    const notification = stubNotification('default');
    const { result } = renderHook(() => usePushToken());
    expect(result.current.permission).toBe('default');

    notification.permission = 'denied';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current.permission).toBe('denied');

    notification.permission = 'default';
    act(() => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(result.current.permission).toBe('default');

    // Flush the async support probe so its state update stays wrapped in act.
    await waitFor(() => expect(result.current.pushSupported).not.toBeNull());
  });

  it('syncs exactly once when several observers report the same grant', async () => {
    const notification = stubNotification('denied');
    const { query, fireChange } = stubPermissionsApi();
    renderHook(() => usePushToken());
    await waitFor(() => {
      expect(query).toHaveBeenCalled();
    });

    notification.permission = 'granted';
    await act(async () => {
      fireChange();
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
    });

    await waitFor(() => {
      expect(mockRegisterToken).toHaveBeenCalledTimes(1);
    });
    expect(mockGetToken).toHaveBeenCalledTimes(1);
  });

  it('removes permission listeners on unmount', async () => {
    stubNotification('default');
    const { status } = stubPermissionsApi();
    const { unmount } = renderHook(() => usePushToken());

    await waitFor(() => {
      expect(status.addEventListener).toHaveBeenCalled();
    });
    unmount();
    expect(status.removeEventListener).toHaveBeenCalled();
  });

  it('works without the Permissions API (older Safari)', async () => {
    const notification = stubNotification('denied');
    // navigator.permissions deliberately absent.
    const { result } = renderHook(() => usePushToken());

    notification.permission = 'granted';
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });

    expect(result.current.permission).toBe('granted');
    await waitFor(() => {
      expect(mockRegisterToken).toHaveBeenCalledTimes(1);
    });
  });

  it('unregisters the device token on disablePushOnThisDevice', async () => {
    stubNotification('granted');
    const { result } = renderHook(() => usePushToken());

    await waitFor(() => {
      expect(mockRegisterToken).toHaveBeenCalled();
    });

    await act(async () => {
      await result.current.disablePushOnThisDevice();
    });

    expect(mockDeleteToken).toHaveBeenCalledWith('fcm-token-1');
  });

  describe('per-device push switch (D-017)', () => {
    it('exposes the switch the register call reported', async () => {
      // The register response carries this device's state, so the settings
      // toggle needs no extra round trip.
      mockRegisterToken.mockResolvedValue(false);
      stubNotification('granted');
      const { result } = renderHook(() => usePushToken());

      await waitFor(() => expect(result.current.deviceEnabled).toBe(false));
    });

    it('is null until the token has registered', () => {
      // Null is "not known yet", which the toggle must not treat as off.
      stubNotification('default');
      const { result } = renderHook(() => usePushToken());
      expect(result.current.deviceEnabled).toBeNull();
    });

    it('setDeviceEnabled(false) disables THIS token and keeps the row', async () => {
      mockRegisterToken.mockResolvedValue(true);
      stubNotification('granted');
      const { result } = renderHook(() => usePushToken());
      await waitFor(() => expect(mockRegisterToken).toHaveBeenCalled());

      await act(async () => {
        await result.current.setDeviceEnabled(false);
      });

      expect(mockSetTokenEnabled).toHaveBeenCalledWith('fcm-token-1', false);
      // Deleting would let the app-start re-registration resurrect the device.
      expect(mockDeleteToken).not.toHaveBeenCalled();
      expect(result.current.deviceEnabled).toBe(false);
    });

    it('setDeviceEnabled(true) re-enables this token', async () => {
      mockRegisterToken.mockResolvedValue(false);
      stubNotification('granted');
      const { result } = renderHook(() => usePushToken());
      await waitFor(() => expect(mockRegisterToken).toHaveBeenCalled());

      await act(async () => {
        await result.current.setDeviceEnabled(true);
      });

      expect(mockSetTokenEnabled).toHaveBeenCalledWith('fcm-token-1', true);
      expect(result.current.deviceEnabled).toBe(true);
    });

    it('is a no-op when no token can be obtained', async () => {
      // Nothing to scope the switch to, so it must not call the API at all.
      mockGetToken.mockResolvedValue('');
      stubNotification('default');
      const { result } = renderHook(() => usePushToken());

      await act(async () => {
        await result.current.setDeviceEnabled(false);
      });

      expect(mockSetTokenEnabled).not.toHaveBeenCalled();
    });
  });
});
