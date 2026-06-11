/**
 * user:disabled handling (client side of the ban flow, plan Phase 2).
 *
 * The backend publishes user:disabled and then force-closes the stream;
 * the client must sign out immediately rather than sit in a dead session.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';

const { logoutMock } = vi.hoisted(() => ({
  logoutMock: vi.fn(() => Promise.resolve()),
}));

vi.mock('@/core/features/user-account/services/AuthService', () => ({
  AuthService: { logout: logoutMock },
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: { subscribe: vi.fn(), isConnected: () => true },
}));

import { handleUserDisabled } from './SSESystemSync';

describe('handleUserDisabled', () => {
  beforeEach(() => {
    logoutMock.mockClear();
  });

  it('signs the user out', async () => {
    handleUserDisabled();
    // The handler lazy-imports AuthService; wait for the microtask chain.
    await vi.waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
  });

  it('does not throw when sign-out fails (stream is dying anyway)', async () => {
    logoutMock.mockRejectedValueOnce(new Error('firebase down'));
    expect(() => handleUserDisabled()).not.toThrow();
    await vi.waitFor(() => expect(logoutMock).toHaveBeenCalledTimes(1));
  });
});
