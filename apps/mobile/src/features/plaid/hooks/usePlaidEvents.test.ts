/**
 * Tests for usePlaidEvents — the SSE-driven hook that surfaces a toast and
 * refreshes account state when a Plaid item changes.
 *
 * Pinning: when an SSE arrives saying status is `disabled` (the user revoked
 * access at their bank), the hook must surface a warning toast so the user
 * sees something happened. Before this fix, only `requires_update` produced
 * a toast and a permission-revoked event was silent until the user
 * happened to open Settings.
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook } from '@testing-library/react';

const { presentToastMock, sseHandlers } = vi.hoisted(() => ({
  presentToastMock: vi.fn(),
  sseHandlers: new Map<string, (event: unknown) => void>(),
}));

vi.mock('@ionic/react', () => ({
  useIonToast: () => [presentToastMock, vi.fn()],
}));

vi.mock('@/services/DataSyncSSEService', () => ({
  dataSyncSSE: {
    subscribe: (eventName: string, handler: (event: unknown) => void) => {
      sseHandlers.set(eventName, handler);
      return () => sseHandlers.delete(eventName);
    },
  },
}));

vi.mock('./usePlaidAccounts', () => ({
  usePlaidAccounts: () => ({ refresh: vi.fn() }),
}));

vi.mock('./usePlaidBalances', () => ({
  usePlaidBalances: () => ({ refresh: vi.fn() }),
}));

import { usePlaidEvents } from './usePlaidEvents';

describe('usePlaidEvents — plaid_item_updated toast handling', () => {
  beforeEach(() => {
    presentToastMock.mockReset();
    sseHandlers.clear();
  });

  function fireItemUpdated(status: 'active' | 'requires_update' | 'disabled') {
    const handler = sseHandlers.get('plaid_item_updated');
    if (!handler) throw new Error('plaid_item_updated handler not registered');
    handler({ data: { itemId: 'item-uuid', status } });
  }

  it('shows a warning toast when status flips to requires_update', async () => {
    renderHook(() => usePlaidEvents());
    await fireItemUpdated('requires_update');
    await Promise.resolve();

    expect(presentToastMock).toHaveBeenCalledTimes(1);
    expect(presentToastMock.mock.calls[0][0]).toMatchObject({
      color: 'warning',
    });
    expect(presentToastMock.mock.calls[0][0].message).toMatch(
      /needs to be updated/i,
    );
  });

  it('shows a warning toast when status flips to disabled (permission revoked)', async () => {
    // Before this fix, only requires_update toasted; a disabled event was
    // silent. The user got no signal that their bank had cut off access
    // until they happened to open Settings.
    renderHook(() => usePlaidEvents());
    await fireItemUpdated('disabled');
    await Promise.resolve();

    expect(presentToastMock).toHaveBeenCalledTimes(1);
    expect(presentToastMock.mock.calls[0][0]).toMatchObject({
      color: 'warning',
    });
    expect(presentToastMock.mock.calls[0][0].message).toMatch(
      /revoked|reconnect/i,
    );
  });

  it('does NOT toast when status flips to active (healthy state)', async () => {
    renderHook(() => usePlaidEvents());
    await fireItemUpdated('active');
    await Promise.resolve();

    expect(presentToastMock).not.toHaveBeenCalled();
  });
});
