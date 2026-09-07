/**
 * Tests for the time-guarded notifications refetch in NotificationContext.
 *
 * What we're protecting against: on the first SSE handshake, `system.connected`
 * fires almost immediately after the mount-fetch resolves, producing a
 * duplicate fetch of identical data. We guard the `system.connected` handler
 * by checking how long ago the last *successful* fetch ran. Later reconnects
 * (network blip, post-deploy) and mount-fetch failures must still trigger a
 * refresh — that's what these tests pin down.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render } from '@testing-library/react';
import React from 'react';

type SSEHandler = (event?: unknown) => void | Promise<void>;

const {
  mockGetNotifications,
  mockSseSubscribe,
  sseHandlers,
  mockUseAuth,
  mockUseApp,
  mockGetCurrentVersion,
  mockApplyUpdate,
  mockUseRegisterSW,
  mockGetPrefs,
  mockUpdatePrefs,
  mockPresent,
  mockRequestNavigation,
} = vi.hoisted(() => {
  const handlers: Record<string, SSEHandler[]> = {};
  return {
    mockGetNotifications: vi.fn(),
    mockSseSubscribe: vi.fn((event: string, handler: SSEHandler) => {
      (handlers[event] ||= []).push(handler);
      return () => {
        handlers[event] = (handlers[event] || []).filter((h) => h !== handler);
      };
    }),
    sseHandlers: handlers,
    mockUseAuth: vi.fn(() => ({ user: { uid: 'test-user' } })),
    mockUseApp: vi.fn(() => ({
      isPostgresUserReady: true,
      isUserSynced: true,
    })),
    mockGetCurrentVersion: vi.fn(() => '1.0.0'),
    mockApplyUpdate: vi.fn(),
    mockUseRegisterSW: vi.fn(() => ({
      needRefresh: [false, vi.fn()],
      updateServiceWorker: vi.fn(),
    })),
    mockGetPrefs: vi.fn(),
    mockUpdatePrefs: vi.fn(),
    mockPresent: vi.fn(),
    mockRequestNavigation: vi.fn(),
  };
});

vi.mock('@/core/features/user-account/contexts/AuthContext', () => ({
  useAuth: mockUseAuth,
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: mockUseApp,
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: mockSseSubscribe,
  },
}));

vi.mock('@/services/api/entities/NotificationApiService', () => ({
  notificationApi: {
    getNotifications: mockGetNotifications,
    markAsRead: vi.fn(),
    respondToInvite: vi.fn(),
    bulkRespondToInvites: vi.fn(),
    flagBudget: vi.fn(),
    getBlockedUsers: vi.fn(),
    unblockUser: vi.fn(),
  },
}));

vi.mock('@/core/utils/VersionUtils', () => ({
  getCurrentVersion: mockGetCurrentVersion,
  applyUpdate: mockApplyUpdate,
}));

vi.mock('virtual:pwa-register/react', () => ({
  useRegisterSW: mockUseRegisterSW,
}));

vi.mock('@/services/api/entities/PushApiService', () => ({
  pushApi: {
    getPrefs: mockGetPrefs,
    updatePrefs: mockUpdatePrefs,
    registerToken: vi.fn(),
    deleteToken: vi.fn(),
  },
}));

vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    present: mockPresent,
    presentInfo: vi.fn(),
    presentSuccess: vi.fn(),
    presentError: vi.fn(),
    presentApiError: vi.fn(),
    guardOffline: vi.fn().mockReturnValue(false),
  }),
}));

vi.mock('@/core/utils/navigation-requests', () => ({
  requestNavigation: mockRequestNavigation,
}));

import { NotificationProvider, useNotifications } from './NotificationContext';

function fireSse(event: string) {
  const handlers = sseHandlers[event] || [];
  return Promise.all(handlers.map((h) => h()));
}

function clearSseHandlers() {
  for (const key of Object.keys(sseHandlers)) {
    sseHandlers[key] = [];
  }
}

async function flush() {
  // Two microtask turns cover the `await notificationApi.getNotifications`
  // plus the subsequent state-setting tick.
  await Promise.resolve();
  await Promise.resolve();
}

describe('NotificationContext time-guarded refetch', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.useFakeTimers();
    clearSseHandlers();
    mockGetNotifications.mockResolvedValue({
      notifications: [],
      unreadCount: 0,
    });
    mockGetPrefs.mockResolvedValue({
      pushEnabled: false,
      types: {},
      digestFrequency: 'daily',
      digestWeekday: 1,
      includePastDue: false,
      deliveryHour: 9,
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('skips the system.connected refetch when it fires right after the mount-fetch', async () => {
    render(
      <NotificationProvider>
        <div />
      </NotificationProvider>,
    );

    // Mount-fetch fires synchronously from the effect; flush the awaited
    // getNotifications call.
    await act(async () => {
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    // Immediate first SSE handshake — the redundant one we want to skip.
    await act(async () => {
      await fireSse('system.connected');
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
  });

  it('runs the system.connected refetch once the guard window expires (genuine reconnect)', async () => {
    render(
      <NotificationProvider>
        <div />
      </NotificationProvider>,
    );

    await act(async () => {
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    // Simulate time passing to represent a genuine reconnect (not the initial
    // handshake) — e.g., network drop + recovery or a backend deploy.
    await act(async () => {
      vi.advanceTimersByTime(10_000);
      await fireSse('system.connected');
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('lets system.connected retry when the mount-fetch failed (guard only tracks success)', async () => {
    mockGetNotifications.mockRejectedValueOnce(new Error('network blip'));

    render(
      <NotificationProvider>
        <div />
      </NotificationProvider>,
    );

    await act(async () => {
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    // Immediate system.connected after a failed mount-fetch — guard must NOT
    // skip, otherwise we'd leave the user with null notifications until the
    // next reconnect.
    mockGetNotifications.mockResolvedValueOnce({
      notifications: [],
      unreadCount: 0,
    });

    await act(async () => {
      await fireSse('system.connected');
      await flush();
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('surfaces a retryable load error and clears it after refresh succeeds', async () => {
    const ErrorProbe: React.FC = () => {
      const { notificationError, refreshNotifications } = useNotifications();
      return (
        <>
          <div data-testid="notification-error">
            {notificationError ?? 'none'}
          </div>
          <button type="button" onClick={refreshNotifications}>
            Retry
          </button>
        </>
      );
    };

    mockGetNotifications.mockRejectedValueOnce(new Error('network blip'));
    const { getByRole, getByTestId } = render(
      <NotificationProvider>
        <ErrorProbe />
      </NotificationProvider>,
    );

    await act(async () => {
      await flush();
    });

    expect(getByTestId('notification-error').textContent).toBe(
      'Notifications could not load. Try again.',
    );

    mockGetNotifications.mockResolvedValueOnce({
      notifications: [],
      unreadCount: 0,
    });

    await act(async () => {
      getByRole('button', { name: 'Retry' }).click();
      await flush();
    });

    expect(getByTestId('notification-error').textContent).toBe('none');
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('skips the system.connected refetch when SSE fires BEFORE the mount-fetch resolves', async () => {
    // Pin the mount-fetch in the middle of its async work so we can fire
    // `system.connected` while it's still in flight. This is the real-world
    // race: SSE handshake completes before the HTTP request returns.
    let resolveMountFetch!: (value: {
      notifications: [];
      unreadCount: 0;
    }) => void;
    mockGetNotifications.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveMountFetch = resolve;
        }),
    );

    render(
      <NotificationProvider>
        <div />
      </NotificationProvider>,
    );

    // Mount-fetch kicked off but NOT resolved yet.
    await act(async () => {
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    // Fire `system.connected` while the mount-fetch is still pending. The
    // guard previously checked only `lastSuccessfulRefreshAt` (still 0 here),
    // which meant the guard didn't trip and we'd fire a duplicate request.
    // With the in-flight-promise check, the handler waits for the mount-
    // fetch and skips its own fetch once it succeeds.
    const connectedPromise = fireSse('system.connected');

    // Resolve the mount-fetch while the connected handler is awaiting it.
    await act(async () => {
      resolveMountFetch({ notifications: [], unreadCount: 0 });
      await connectedPromise;
      await flush();
    });

    // Still only ONE request — the duplicate was elided.
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
  });
});

/**
 * Toast-on-arrival (in-app alert channel). The toast is gated by the
 * per-type inApp pref (channel-matrix defaults when unset); the row
 * prepend and unread badge are unconditional either way.
 */
describe('NotificationContext toast on arrival', () => {
  const UnreadProbe: React.FC = () => {
    const { unreadCount } = useNotifications();
    return <div data-testid="unread">{unreadCount}</div>;
  };

  function makeNotification(type: string, data: Record<string, unknown> = {}) {
    return {
      id: `n-${type}`,
      type,
      data,
      readAt: null,
      actionedAt: null,
      responseAction: null,
      createdAt: '2026-06-09T12:00:00.000Z',
    };
  }

  async function renderAndSettle() {
    const result = render(
      <NotificationProvider>
        <UnreadProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });
    return result;
  }

  function fireNotification(notification: unknown) {
    const handlers = sseHandlers['notification'] || [];
    return Promise.all(handlers.map((h) => h({ data: { notification } })));
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearSseHandlers();
    mockGetNotifications.mockResolvedValue({
      notifications: [],
      unreadCount: 0,
    });
    mockGetPrefs.mockResolvedValue({
      pushEnabled: false,
      types: {},
      digestFrequency: 'daily',
      digestWeekday: 1,
      includePastDue: false,
      deliveryHour: 9,
    });
  });

  it('shows a toast for a matrix type with default prefs', async () => {
    const { getByTestId } = await renderAndSettle();

    await act(async () => {
      await fireNotification(
        makeNotification('budget_invite', { inviterName: 'Sam' }),
      );
    });

    expect(mockPresent).toHaveBeenCalledTimes(1);
    const toast = mockPresent.mock.calls[0][0];
    expect(toast.message).toBe('Sam invited you to a budget');
    expect(getByTestId('unread').textContent).toBe('1');
  });

  it('toast View button navigates to the notifications page via the bridge', async () => {
    await renderAndSettle();

    await act(async () => {
      await fireNotification(makeNotification('budget_invite'));
    });

    const toast = mockPresent.mock.calls[0][0];
    expect(toast.buttons).toHaveLength(1);
    expect(toast.buttons[0].text).toBe('View');
    toast.buttons[0].handler();
    expect(mockRequestNavigation).toHaveBeenCalledWith('/user/notifications');
  });

  it('suppresses the toast when the type inApp pref is off, but still updates the badge', async () => {
    mockGetPrefs.mockResolvedValue({
      pushEnabled: true,
      types: { budget_invite: { inApp: false } },
      digestFrequency: 'daily',
      digestWeekday: 1,
      includePastDue: false,
      deliveryHour: 9,
    });
    const { getByTestId } = await renderAndSettle();

    await act(async () => {
      await fireNotification(makeNotification('budget_invite'));
    });

    expect(mockPresent).not.toHaveBeenCalled();
    expect(getByTestId('unread').textContent).toBe('1');
  });

  it('a support reply is badge-only in A2: the row and the count, no toast', async () => {
    // Amendment A1 #1: `support_reply` has no channel-matrix entry until D,
    // so the arrival must still count and still show as a row - it is only
    // the in-app toast (and the push) that waits for the settings row. The
    // View action's per-type destination is `notificationDestination`, unit
    // tested in notificationPresentation.test.ts.
    const { getByTestId } = await renderAndSettle();

    await act(async () => {
      await fireNotification(
        makeNotification('support_reply', { ticketId: 'ticket-1' }),
      );
    });

    expect(mockPresent).not.toHaveBeenCalled();
    expect(getByTestId('unread').textContent).toBe('1');
  });

  it('never toasts for types outside the channel matrix (badge-only v1 types)', async () => {
    const { getByTestId } = await renderAndSettle();

    await act(async () => {
      await fireNotification(makeNotification('budget_updated'));
    });

    expect(mockPresent).not.toHaveBeenCalled();
    expect(getByTestId('unread').textContent).toBe('1');
  });

  it('falls back to channel-matrix defaults while prefs are still loading', async () => {
    // Prefs request never resolves during the test.
    mockGetPrefs.mockImplementation(() => new Promise(() => {}));
    await renderAndSettle();

    await act(async () => {
      await fireNotification(
        makeNotification('plaid_reauth_required', {
          institutionName: 'Test Bank',
        }),
      );
    });

    expect(mockPresent).toHaveBeenCalledTimes(1);
    expect(mockPresent.mock.calls[0][0].message).toBe(
      'Test Bank needs to be reconnected',
    );
  });
});

describe('markAllAsRead keeps the app-update row unread (D-008)', () => {
  const MarkAllProbe: React.FC = () => {
    const { markAllAsRead } = useNotifications();
    return (
      <button data-testid="mark-all" onClick={() => void markAllAsRead()}>
        mark all
      </button>
    );
  };

  const row = (id: string, type: string, readAt: string | null = null) => ({
    id,
    type,
    data:
      type === 'app_update'
        ? { currentVersion: '1.0.0', newVersion: '2.0.0' }
        : {},
    readAt,
    actionedAt: null,
    responseAction: null,
    createdAt: '2026-06-09T12:00:00.000Z',
  });

  beforeEach(() => {
    vi.clearAllMocks();
    clearSseHandlers();
    mockGetPrefs.mockResolvedValue({
      pushEnabled: false,
      types: {},
      digestFrequency: 'daily',
      digestWeekday: 1,
      includePastDue: false,
      deliveryHour: 9,
    });
  });

  it('sends every unread id except the synthesized app-update row', async () => {
    mockGetNotifications.mockResolvedValue({
      notifications: [
        row('n-update', 'app_update'),
        row('n-left', 'user_left'),
        row('n-read', 'access_changed', '2026-06-09T13:00:00.000Z'),
      ],
      unreadCount: 2,
    });
    const { notificationApi } = await import(
      '@/services/api/entities/NotificationApiService'
    );
    const { getByTestId } = render(
      <NotificationProvider>
        <MarkAllProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });

    await act(async () => {
      getByTestId('mark-all').click();
      await flush();
    });

    expect(notificationApi.markAsRead).toHaveBeenCalledTimes(1);
    expect(notificationApi.markAsRead).toHaveBeenCalledWith(['n-left']);
  });
});
