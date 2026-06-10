import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';

const {
  mockGetToken,
  mockIsSupported,
  mockOnMessage,
  mockGetMessaging,
  mockRegisterToken,
  mockDeleteToken,
} = vi.hoisted(() => ({
  mockGetToken: vi.fn(),
  mockIsSupported: vi.fn(),
  mockOnMessage: vi.fn(),
  mockGetMessaging: vi.fn(() => ({ kind: 'messaging' })),
  mockRegisterToken: vi.fn(),
  mockDeleteToken: vi.fn(),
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
  },
}));

import { usePushToken } from './usePushToken';

const fakeRegistration = { kind: 'sw-registration' };

/** Install a stub Notification global with the given permission. */
function stubNotification(
  permission: NotificationPermission,
  requestResult?: NotificationPermission,
) {
  const requestPermission = vi.fn(async () => requestResult ?? permission);
  vi.stubGlobal('Notification', {
    permission,
    requestPermission,
  });
  return { requestPermission };
}

function stubServiceWorker() {
  Object.defineProperty(navigator, 'serviceWorker', {
    value: { ready: Promise.resolve(fakeRegistration) },
    configurable: true,
  });
}

describe('usePushToken', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    stubServiceWorker();
    mockIsSupported.mockResolvedValue(true);
    mockGetToken.mockResolvedValue('fcm-token-1');
    mockRegisterToken.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports unsupported when the Notification API is missing', async () => {
    vi.stubGlobal('Notification', undefined);
    const { result } = renderHook(() => usePushToken());
    expect(result.current.permission).toBe('unsupported');

    let enabled = true;
    await act(async () => {
      enabled = await result.current.enablePush();
    });
    expect(enabled).toBe(false);
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('does not register a token when permission is denied', async () => {
    stubNotification('default', 'denied');
    const { result } = renderHook(() => usePushToken());

    let enabled = true;
    await act(async () => {
      enabled = await result.current.enablePush();
    });

    expect(enabled).toBe(false);
    expect(result.current.permission).toBe('denied');
    expect(mockGetToken).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('enables push: permission -> getToken against the SW registration -> register', async () => {
    const { requestPermission } = stubNotification('default', 'granted');
    const { result } = renderHook(() => usePushToken());

    let enabled = false;
    await act(async () => {
      enabled = await result.current.enablePush();
    });

    expect(enabled).toBe(true);
    expect(requestPermission).toHaveBeenCalled();
    expect(mockGetToken).toHaveBeenCalledWith(
      { kind: 'messaging' },
      expect.objectContaining({ serviceWorkerRegistration: fakeRegistration }),
    );
    expect(mockRegisterToken).toHaveBeenCalledWith('fcm-token-1', 'web');
    // Foreground messages are a deliberate no-op subscriber.
    expect(mockOnMessage).toHaveBeenCalled();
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
    renderHook(() => usePushToken());

    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(requestPermission).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
  });

  it('skips registration when FCM is unsupported in this browser', async () => {
    stubNotification('granted');
    mockIsSupported.mockResolvedValue(false);
    const { result } = renderHook(() => usePushToken());

    let enabled = true;
    await act(async () => {
      enabled = await result.current.enablePush();
    });

    expect(enabled).toBe(false);
    expect(mockGetToken).not.toHaveBeenCalled();
    expect(mockRegisterToken).not.toHaveBeenCalled();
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
});
