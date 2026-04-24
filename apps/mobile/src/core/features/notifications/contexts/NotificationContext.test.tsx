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
    mockUseApp: vi.fn(() => ({ isUserSynced: true })),
    mockGetCurrentVersion: vi.fn(() => '1.0.0'),
    mockApplyUpdate: vi.fn(),
    mockUseRegisterSW: vi.fn(() => ({
      needRefresh: [false, vi.fn()],
      updateServiceWorker: vi.fn(),
    })),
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

import { NotificationProvider } from './NotificationContext';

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
    mockGetNotifications.mockResolvedValue({ notifications: [], unreadCount: 0 });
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

  it('skips the system.connected refetch when SSE fires BEFORE the mount-fetch resolves', async () => {
    // Pin the mount-fetch in the middle of its async work so we can fire
    // `system.connected` while it's still in flight. This is the real-world
    // race: SSE handshake completes before the HTTP request returns.
    let resolveMountFetch!: (value: { notifications: []; unreadCount: 0 }) => void;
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
