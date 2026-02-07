import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HeartbeatMonitor } from '../src/sse/HeartbeatMonitor.js';
import type { HeartbeatMonitorCallbacks } from '../src/sse/HeartbeatMonitor.js';

describe('HeartbeatMonitor', () => {
  let monitor: HeartbeatMonitor;
  let callbacks: HeartbeatMonitorCallbacks;
  let onStale: ReturnType<typeof vi.fn>;
  let isConnected: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.useFakeTimers();
    onStale = vi.fn();
    isConnected = vi.fn().mockReturnValue(true);
    callbacks = { onStale, isConnected };
    monitor = new HeartbeatMonitor();
  });

  afterEach(() => {
    monitor.stop();
    vi.useRealTimers();
  });

  it('should not detect stale if no heartbeats received (lastHeartbeatTime = 0)', () => {
    monitor.start(callbacks);

    // Advance past the check interval multiple times
    vi.advanceTimersByTime(30_000);
    vi.advanceTimersByTime(30_000);
    vi.advanceTimersByTime(30_000);

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should not detect stale if not connected', () => {
    isConnected.mockReturnValue(false);
    monitor.start(callbacks);

    // Receive a heartbeat so lastHeartbeatTime > 0
    monitor.onHeartbeatReceived();

    // Advance past threshold + check interval
    vi.advanceTimersByTime(90_000);

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should detect stale after threshold exceeded', () => {
    monitor.start(callbacks);

    // Receive a heartbeat
    monitor.onHeartbeatReceived();

    // Advance past the staleness threshold (60s) + check interval (30s)
    // First check at 30s: 30s since heartbeat, threshold is 60s -> no stale
    vi.advanceTimersByTime(30_000);
    expect(onStale).not.toHaveBeenCalled();

    // Second check at 60s: 60s since heartbeat, threshold is 60s -> not stale (not >)
    vi.advanceTimersByTime(30_000);
    expect(onStale).not.toHaveBeenCalled();

    // Third check at 90s: 90s since heartbeat, threshold is 60s -> stale
    vi.advanceTimersByTime(30_000);
    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('should not fire stale when heartbeats are received in time', () => {
    monitor.start(callbacks);

    // Receive a heartbeat
    monitor.onHeartbeatReceived();

    // Advance 25s then receive another heartbeat
    vi.advanceTimersByTime(25_000);
    monitor.onHeartbeatReceived();

    // Advance another 25s then receive another heartbeat
    vi.advanceTimersByTime(25_000);
    monitor.onHeartbeatReceived();

    // First check fires at 30s - only 5s since last heartbeat at 25s
    // Second check fires at 60s - only 10s since last heartbeat at 50s
    vi.advanceTimersByTime(30_000);

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should cancel timer on stop()', () => {
    monitor.start(callbacks);
    monitor.onHeartbeatReceived();

    monitor.stop();

    // Advance well past threshold
    vi.advanceTimersByTime(120_000);

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should support configurable thresholds', () => {
    const customMonitor = new HeartbeatMonitor({
      stalenessThresholdMs: 10_000,
      checkIntervalMs: 5_000,
    });

    customMonitor.start(callbacks);
    customMonitor.onHeartbeatReceived();

    // First check at 5s: 5s < 10s threshold -> not stale
    vi.advanceTimersByTime(5_000);
    expect(onStale).not.toHaveBeenCalled();

    // Second check at 10s: 10s = 10s threshold -> not stale (must be >)
    vi.advanceTimersByTime(5_000);
    expect(onStale).not.toHaveBeenCalled();

    // Third check at 15s: 15s > 10s threshold -> stale
    vi.advanceTimersByTime(5_000);
    expect(onStale).toHaveBeenCalledTimes(1);

    customMonitor.stop();
  });

  it('should call stop() before starting to prevent duplicate timers', () => {
    monitor.start(callbacks);
    monitor.onHeartbeatReceived();

    // Start again with new callbacks
    const onStale2 = vi.fn();
    const callbacks2: HeartbeatMonitorCallbacks = {
      onStale: onStale2,
      isConnected: () => true,
    };
    monitor.start(callbacks2);

    // After restart, lastHeartbeatTime is reset to 0 by stop()
    // So no stale detection should happen even after threshold
    vi.advanceTimersByTime(90_000);

    // Original callback should never fire (timer was cleared)
    expect(onStale).not.toHaveBeenCalled();
    // New callback also should not fire since lastHeartbeatTime was reset to 0
    expect(onStale2).not.toHaveBeenCalled();
  });

  it('should reset lastHeartbeatTime on stop()', () => {
    monitor.start(callbacks);
    monitor.onHeartbeatReceived();
    monitor.stop();

    // Restart with same callbacks
    monitor.start(callbacks);

    // Even though time has advanced, lastHeartbeatTime was reset
    vi.advanceTimersByTime(90_000);
    expect(onStale).not.toHaveBeenCalled();
  });

  it('should fire stale repeatedly if heartbeats continue to be absent', () => {
    monitor.start(callbacks);
    monitor.onHeartbeatReceived();

    // Third check at 90s triggers stale
    vi.advanceTimersByTime(90_000);
    expect(onStale).toHaveBeenCalledTimes(1);

    // Fourth check at 120s also triggers stale
    vi.advanceTimersByTime(30_000);
    expect(onStale).toHaveBeenCalledTimes(2);
  });
});
