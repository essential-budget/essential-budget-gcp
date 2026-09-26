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
    mockUseAuth: vi.fn((): { user: { uid: string } | null } => ({
      user: { uid: 'test-user' },
    })),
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

import {
  NotificationProvider,
  useNotifications,
  deriveNotificationLoadStatus,
} from './NotificationContext';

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

/**
 * Bug batch R010: deleting a budget deletes every notification about it on the
 * server and sends each affected user a `notification` event with operation
 * `deleted` (reason `budget-deleted`). The client has no row to apply, so it
 * refetches: the removed rows disappear without a reload, no toast fires, and
 * the badge follows the refetched unread count. Budget events never touch the
 * list (revoking access also sends one).
 */
describe('a budget deletion refreshes the notification list (R010)', () => {
  const BUDGET_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

  const ListProbe: React.FC = () => {
    const { notifications, unreadCount } = useNotifications();
    return (
      <div>
        <div data-testid="ids">
          {(notifications ?? []).map((n) => n.id).join(',')}
        </div>
        <div data-testid="unread">{unreadCount}</div>
      </div>
    );
  };

  const row = (id: string, type: string, data: Record<string, unknown>) => ({
    id,
    type,
    data,
    readAt: null,
    actionedAt: null,
    responseAction: null,
    createdAt: '2026-09-25T12:00:00.000Z',
  });

  const inviteForA = row('n-invite-a', 'budget_invite', {
    budgetId: BUDGET_A,
    budgetName: 'Road Trip',
  });
  const system = row('n-system', 'system', { title: 'Hi', message: 'There' });

  function fireNotificationEvent(event: unknown) {
    const handlers = sseHandlers['notification'] || [];
    return Promise.all(handlers.map((h) => h(event)));
  }

  const budgetDeleted = {
    eventType: 'notification',
    operation: 'deleted',
    data: { reason: 'budget-deleted', budgetId: BUDGET_A },
  };

  async function renderAndSettle() {
    const result = render(
      <NotificationProvider>
        <ListProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });
    return result;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearSseHandlers();
    mockGetNotifications.mockResolvedValue({
      notifications: [inviteForA, system],
      unreadCount: 2,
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

  it('refetches exactly once and shows the server list: no local row, no toast', async () => {
    const { getByTestId } = await renderAndSettle();
    expect(getByTestId('ids').textContent).toBe('n-invite-a,n-system');
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    mockGetNotifications.mockResolvedValue({
      notifications: [system],
      unreadCount: 1,
    });
    await act(async () => {
      await fireNotificationEvent(budgetDeleted);
      await flush();
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
    expect(getByTestId('ids').textContent).toBe('n-system');
    expect(getByTestId('unread').textContent).toBe('1');
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it('ignores a deleted event with a reason this build does not know', async () => {
    const { getByTestId } = await renderAndSettle();

    await act(async () => {
      await fireNotificationEvent({
        ...budgetDeleted,
        data: { reason: 'something-new', budgetId: BUDGET_A },
      });
      await flush();
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
    expect(getByTestId('ids').textContent).toBe('n-invite-a,n-system');
    expect(getByTestId('unread').textContent).toBe('2');
    expect(mockPresent).not.toHaveBeenCalled();
  });

  it('never listens to budget events, so a budget deleted or revoked event leaves the list alone', async () => {
    const { getByTestId } = await renderAndSettle();

    const channels = mockSseSubscribe.mock.calls.map((call) => call[0]);
    expect(channels).not.toContain('budget');
    expect(channels).not.toContain('budget.deleted');
    expect(channels).not.toContain('composite');

    await act(async () => {
      await Promise.all(
        ['budget', 'budget.deleted', 'composite'].flatMap((channel) =>
          (sseHandlers[channel] || []).map((h) =>
            h({
              eventType: 'budget',
              operation: 'deleted',
              entityId: BUDGET_A,
            }),
          ),
        ),
      );
      await flush();
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
    expect(getByTestId('ids').textContent).toBe('n-invite-a,n-system');
  });

  it('does not settle for a fetch that was already in flight when the budget was deleted', async () => {
    // The mount fetch is still running when the event arrives, so it may have
    // read the list before the server removed the rows.
    let resolveStale: (value: unknown) => void = () => {};
    mockGetNotifications.mockImplementationOnce(
      () => new Promise((resolve) => (resolveStale = resolve)),
    );
    const { getByTestId } = render(
      <NotificationProvider>
        <ListProbe />
      </NotificationProvider>,
    );
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    mockGetNotifications.mockResolvedValue({
      notifications: [system],
      unreadCount: 1,
    });
    let handled: Promise<unknown> = Promise.resolve();
    act(() => {
      handled = fireNotificationEvent(budgetDeleted);
    });

    await act(async () => {
      resolveStale({ notifications: [inviteForA, system], unreadCount: 2 });
      await handled;
      await flush();
    });

    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
    expect(getByTestId('ids').textContent).toBe('n-system');
    expect(getByTestId('unread').textContent).toBe('1');
  });
});

/**
 * Bug batch R017 (D-148): a failed load must never look like one still
 * running. The context derives ONE load status (`loading | ready | error`)
 * that the panel, the page and the home card all read; opening the panel
 * after a failure retries; a retry reads as `loading` until it settles; and
 * sign-out drops both the failure and any fetch still in flight for the
 * previous user.
 */
describe('notification load status (R017)', () => {
  const StatusProbe: React.FC = () => {
    const {
      loadStatus,
      notificationError,
      notifications,
      openPanel,
      refreshNotifications,
    } = useNotifications();
    return (
      <div>
        <div data-testid="status">{loadStatus}</div>
        <div data-testid="error">{notificationError ?? 'none'}</div>
        <div data-testid="ids">
          {notifications === null
            ? 'null'
            : notifications.map((n) => n.id).join(',')}
        </div>
        <button type="button" onClick={openPanel}>
          open
        </button>
        <button type="button" onClick={() => void refreshNotifications()}>
          retry
        </button>
        <button
          type="button"
          onClick={() => {
            openPanel();
            openPanel();
          }}
        >
          double open
        </button>
      </div>
    );
  };

  const row = {
    id: 'n-1',
    type: 'system',
    data: { title: 'Hi', message: 'There' },
    readAt: null,
    actionedAt: null,
    responseAction: null,
    createdAt: '2026-09-26T12:00:00.000Z',
  };

  function deferred<T>() {
    let resolve!: (value: T) => void;
    let reject!: (error: unknown) => void;
    const promise = new Promise<T>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    return { promise, resolve, reject };
  }

  async function renderFailedLoad() {
    mockGetNotifications.mockRejectedValueOnce(new Error('preflight failed'));
    const result = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });
    return result;
  }

  beforeEach(() => {
    vi.clearAllMocks();
    clearSseHandlers();
    mockUseAuth.mockImplementation(() => ({ user: { uid: 'test-user' } }));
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
    mockUseAuth.mockImplementation(() => ({ user: { uid: 'test-user' } }));
  });

  it('is loading until the first fetch settles, then ready', async () => {
    const pending = deferred<{
      notifications: unknown[];
      unreadCount: number;
    }>();
    mockGetNotifications.mockImplementationOnce(() => pending.promise);
    const { getByTestId } = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    expect(getByTestId('status').textContent).toBe('loading');

    await act(async () => {
      pending.resolve({ notifications: [row], unreadCount: 1 });
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('ready');
    expect(getByTestId('ids').textContent).toBe('n-1');
  });

  it('a rejected fetch reads as error with the message, not as loading or empty', async () => {
    const { getByTestId } = await renderFailedLoad();
    expect(getByTestId('status').textContent).toBe('error');
    expect(getByTestId('error').textContent).toBe(
      'Notifications could not load. Try again.',
    );
    expect(getByTestId('ids').textContent).toBe('null');
  });

  it('a retry reads as loading while in flight, then ready with the list', async () => {
    const { getByTestId, getByRole } = await renderFailedLoad();
    const pending = deferred<{
      notifications: unknown[];
      unreadCount: number;
    }>();
    mockGetNotifications.mockImplementationOnce(() => pending.promise);

    await act(async () => {
      getByRole('button', { name: 'retry' }).click();
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('loading');
    expect(getByTestId('error').textContent).toBe('none');

    await act(async () => {
      pending.resolve({ notifications: [row], unreadCount: 1 });
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('ready');
    expect(getByTestId('ids').textContent).toBe('n-1');
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('a retry that fails again returns to error, never to an empty list', async () => {
    const { getByTestId, getByRole } = await renderFailedLoad();
    mockGetNotifications.mockRejectedValueOnce(new Error('still down'));

    await act(async () => {
      getByRole('button', { name: 'retry' }).click();
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('error');
    expect(getByTestId('ids').textContent).toBe('null');
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('opening the panel after a failure retries with exactly one fetch', async () => {
    const { getByTestId, getByRole } = await renderFailedLoad();
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);

    await act(async () => {
      getByRole('button', { name: 'open' }).click();
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
    expect(getByTestId('status').textContent).toBe('ready');
    expect(getByTestId('ids').textContent).toBe('');
  });

  it('two quick opens after a failure share one fetch', async () => {
    const { getByRole } = await renderFailedLoad();
    const pending = deferred<{
      notifications: unknown[];
      unreadCount: number;
    }>();
    mockGetNotifications.mockImplementationOnce(() => pending.promise);

    await act(async () => {
      getByRole('button', { name: 'double open' }).click();
      await flush();
    });
    await act(async () => {
      pending.resolve({ notifications: [], unreadCount: 0 });
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);
  });

  it('opening the panel once the list is ready does not refetch', async () => {
    const { getByRole, getByTestId } = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('ready');

    await act(async () => {
      getByRole('button', { name: 'open' }).click();
      await flush();
    });
    expect(mockGetNotifications).toHaveBeenCalledTimes(1);
  });

  it('sign-out while in error resets to a clean state with no stale error', async () => {
    const { getByTestId, rerender } = await renderFailedLoad();
    expect(getByTestId('status').textContent).toBe('error');

    mockUseAuth.mockImplementation(() => ({ user: null }));
    rerender(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    expect(getByTestId('error').textContent).toBe('none');
    expect(getByTestId('status').textContent).toBe('loading');

    // The next user starts from a fresh first load, not the old failure.
    mockUseAuth.mockImplementation(() => ({ user: { uid: 'other-user' } }));
    mockGetNotifications.mockResolvedValueOnce({
      notifications: [row],
      unreadCount: 1,
    });
    rerender(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('ready');
    expect(getByTestId('ids').textContent).toBe('n-1');
  });

  it('a retry while signed out fetches nothing and leaves no error', async () => {
    mockUseAuth.mockImplementation(() => ({ user: null }));
    const { getByTestId, getByRole } = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );

    await act(async () => {
      getByRole('button', { name: 'retry' }).click();
      await flush();
    });
    expect(mockGetNotifications).not.toHaveBeenCalled();
    expect(getByTestId('error').textContent).toBe('none');
    expect(getByTestId('ids').textContent).toBe('null');
  });

  it('a failure that lands after sign-out publishes no error', async () => {
    const pending = deferred<never>();
    mockGetNotifications.mockImplementationOnce(() => pending.promise);
    const { getByTestId, rerender } = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );

    mockUseAuth.mockImplementation(() => ({ user: null }));
    rerender(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    await act(async () => {
      pending.reject(new Error('late failure'));
      await flush();
    });
    expect(getByTestId('error').textContent).toBe('none');
    expect(getByTestId('status').textContent).toBe('loading');
  });

  it('a list that lands after sign-out is not shown to the next user', async () => {
    const stale = deferred<{ notifications: unknown[]; unreadCount: number }>();
    mockGetNotifications.mockImplementationOnce(() => stale.promise);
    const { getByTestId, rerender } = render(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );

    mockUseAuth.mockImplementation(() => ({ user: null }));
    rerender(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    const fresh = deferred<{ notifications: unknown[]; unreadCount: number }>();
    mockGetNotifications.mockImplementationOnce(() => fresh.promise);
    mockUseAuth.mockImplementation(() => ({ user: { uid: 'other-user' } }));
    rerender(
      <NotificationProvider>
        <StatusProbe />
      </NotificationProvider>,
    );
    // The second user's first load is its own request, not the stale one.
    expect(mockGetNotifications).toHaveBeenCalledTimes(2);

    await act(async () => {
      stale.resolve({ notifications: [row], unreadCount: 1 });
      await flush();
    });
    expect(getByTestId('ids').textContent).toBe('null');
    expect(getByTestId('status').textContent).toBe('loading');

    await act(async () => {
      fresh.resolve({ notifications: [], unreadCount: 0 });
      await flush();
    });
    expect(getByTestId('status').textContent).toBe('ready');
    expect(getByTestId('ids').textContent).toBe('');
  });
});

describe('deriveNotificationLoadStatus', () => {
  it('is ready whenever a list has loaded, even after a later failed refresh', () => {
    expect(deriveNotificationLoadStatus([], null)).toBe('ready');
    expect(
      deriveNotificationLoadStatus([], 'Notifications could not load.'),
    ).toBe('ready');
  });

  it('is error with no list and a failure, loading with neither', () => {
    expect(deriveNotificationLoadStatus(null, 'failed')).toBe('error');
    expect(deriveNotificationLoadStatus(null, null)).toBe('loading');
  });
});
