import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { HeartbeatMonitor } from '@eb-app/sse-client';

describe('HeartbeatMonitor', () => {
  let monitor: HeartbeatMonitor;
  let onStale: ReturnType<typeof vi.fn<() => void>>;
  let isConnected: ReturnType<typeof vi.fn<() => boolean>>;
  let mockNow: number;
  let intervalCallback: (() => void) | null;

  beforeEach(() => {
    monitor = new HeartbeatMonitor();
    onStale = vi.fn<() => void>();
    isConnected = vi.fn<() => boolean>().mockReturnValue(true);
    mockNow = 1000000;
    intervalCallback = null;

    vi.spyOn(Date, 'now').mockImplementation(() => mockNow);

    // Capture the interval callback instead of running it
    vi.spyOn(globalThis, 'setInterval').mockImplementation((cb: () => void) => {
      intervalCallback = cb;
      return 123 as unknown as ReturnType<typeof setInterval>;
    });

    vi.spyOn(globalThis, 'clearInterval').mockImplementation(() => {
      intervalCallback = null;
    });
  });

  afterEach(() => {
    monitor.stop();
    vi.restoreAllMocks();
  });

  // Helper to simulate interval check
  const triggerIntervalCheck = () => {
    if (intervalCallback) {
      intervalCallback();
    }
  };

  it('should not trigger staleness if heartbeats are received recently', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    // Advance only 30s (under 60s threshold)
    mockNow += 30 * 1000;
    triggerIntervalCheck();

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should trigger staleness after 60s without heartbeat', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    // Advance past staleness threshold (60s)
    mockNow += 65 * 1000;
    triggerIntervalCheck();

    expect(onStale).toHaveBeenCalledTimes(1);
  });

  it('should not trigger staleness if not connected', () => {
    isConnected.mockReturnValue(false);
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    mockNow += 65 * 1000;
    triggerIntervalCheck();

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should not trigger staleness if no heartbeat ever received', () => {
    monitor.start({ onStale, isConnected });

    // No heartbeat received, just advance time
    mockNow += 120 * 1000;
    triggerIntervalCheck();

    expect(onStale).not.toHaveBeenCalled();
  });

  it('should stop monitoring on stop()', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    monitor.stop();

    mockNow += 120 * 1000;
    triggerIntervalCheck();

    // Should not trigger because stop was called
    expect(onStale).not.toHaveBeenCalled();
  });

  it('should reset heartbeat time on stop()', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    monitor.stop();

    // Restart - should need new heartbeat before triggering staleness
    monitor.start({ onStale, isConnected });
    mockNow += 120 * 1000;
    triggerIntervalCheck();

    // No heartbeat since restart, so no staleness trigger
    expect(onStale).not.toHaveBeenCalled();
  });

  it('should trigger staleness repeatedly if connection stays stale', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    // First staleness check - after 65s
    mockNow += 65 * 1000;
    triggerIntervalCheck();
    expect(onStale).toHaveBeenCalledTimes(1);

    // Second staleness check - another 30s later (still stale)
    mockNow += 30 * 1000;
    triggerIntervalCheck();
    expect(onStale).toHaveBeenCalledTimes(2);
  });

  it('should not trigger staleness after receiving fresh heartbeat', () => {
    monitor.start({ onStale, isConnected });
    monitor.onHeartbeatReceived();

    // Advance 50s (close to threshold but not over)
    mockNow += 50 * 1000;

    // Receive fresh heartbeat
    monitor.onHeartbeatReceived();

    // Advance another 50s (would be over if we hadn't received heartbeat)
    mockNow += 50 * 1000;
    triggerIntervalCheck();

    // Not stale because last heartbeat was 50s ago, under 60s threshold
    expect(onStale).not.toHaveBeenCalled();
  });

  it('should update lastHeartbeatTime on each heartbeat', () => {
    monitor.start({ onStale, isConnected });

    // First heartbeat
    monitor.onHeartbeatReceived();
    mockNow += 30 * 1000;

    // Second heartbeat - resets the timer
    monitor.onHeartbeatReceived();
    mockNow += 50 * 1000;

    triggerIntervalCheck();

    // Only 50s since last heartbeat, not stale
    expect(onStale).not.toHaveBeenCalled();
  });
});
