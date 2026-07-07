/**
 * Confirmation-timer tests (finding C-H1).
 *
 * Registration happens before the API call (so an event that beats the
 * HTTP response still confirms), but the countdown is armed only AFTER the
 * response resolves. Previously the timer started at registration, so any
 * request slower than the window guaranteed a false timeout whose recovery
 * was an SSE teardown + reconnect + full bootstrap refetch.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { MutationConfirmationTracker } from '../src/sse/MutationConfirmationTracker';
import type { SSEEvent } from '../src/types';

function makeTracker(overrides?: { isConnected?: () => boolean }) {
  const reconnect = vi.fn();
  const tracker = new MutationConfirmationTracker();
  tracker.init({
    isConnected: overrides?.isConnected ?? (() => true),
    hasActiveScope: () => true,
    reconnect,
  });
  return { tracker, reconnect };
}

function confirmEvent(correlationId: string): SSEEvent {
  return {
    eventType: 'item-event',
    operation: 'updated',
    timestamp: new Date().toISOString(),
    correlationId,
  } as SSEEvent;
}

describe('MutationConfirmationTracker arm-after-response (C-H1)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does NOT time out while the HTTP request is still in flight', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);

    // Simulate a 30s slow request: with the old behavior this fired the
    // timeout 2s in; with arm-after-response nothing happens until armed.
    vi.advanceTimersByTime(30_000);

    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(1);
  });

  it('drops the entry after the window WITHOUT reconnecting (a late echo is not a dead stream)', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);

    vi.advanceTimersByTime(5_000); // slow HTTP round-trip
    tracker.armTimeout('corr-1'); // response resolved

    // The confirmation never arrives. Half-dead-stream detection is
    // HeartbeatMonitor's job, so a missed echo must NOT tear down a healthy
    // stream; the timeout only cleans up its own bookkeeping.
    vi.advanceTimersByTime(2_001);
    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(0);
  });

  it('event arriving BEFORE the response confirms; later arming is a no-op', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);

    tracker.handleEvent(confirmEvent('corr-1'));
    expect(tracker.pendingCount).toBe(0);

    tracker.armTimeout('corr-1'); // HTTP resolves after the event
    vi.advanceTimersByTime(60_000);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('event arriving after arming clears the countdown', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);
    tracker.armTimeout('corr-1');

    vi.advanceTimersByTime(1_000);
    tracker.handleEvent(confirmEvent('corr-1'));

    vi.advanceTimersByTime(60_000);
    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(0);
  });

  it('cancelTracking before arming removes the entry (HTTP error path)', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);

    tracker.cancelTracking('corr-1');
    tracker.armTimeout('corr-1'); // must be a no-op

    vi.advanceTimersByTime(60_000);
    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(0);
  });

  it('arming an unknown correlationId is a no-op', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.armTimeout('never-tracked');
    vi.advanceTimersByTime(60_000);
    expect(reconnect).not.toHaveBeenCalled();
  });

  it('re-tracking the same correlationId resets cleanly (no orphaned timer)', () => {
    const { tracker, reconnect } = makeTracker();
    tracker.trackMutation('corr-1', 2000);
    tracker.armTimeout('corr-1');

    // Retry of the same logical mutation re-registers before its new request.
    tracker.trackMutation('corr-1', 2000);
    vi.advanceTimersByTime(10_000); // old timer must not fire
    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(1); // re-registered, new timer not armed yet

    tracker.armTimeout('corr-1');
    vi.advanceTimersByTime(2_001);
    // The new timer cleans up its entry; a timeout never reconnects.
    expect(reconnect).not.toHaveBeenCalled();
    expect(tracker.pendingCount).toBe(0);
  });

  it('reconnection handling still clears unarmed entries (no leak)', () => {
    const { tracker } = makeTracker();
    tracker.trackMutation('corr-1', 2000); // never armed (caller died mid-request)
    tracker.handleReconnection();
    expect(tracker.pendingCount).toBe(0);
  });

  it('disconnected at registration still requests the cooldown-guarded reconnect', () => {
    const { tracker, reconnect } = makeTracker({ isConnected: () => false });
    tracker.trackMutation('corr-1', 2000);
    expect(reconnect).toHaveBeenCalledTimes(1);
    expect(tracker.pendingCount).toBe(0);
  });
});
