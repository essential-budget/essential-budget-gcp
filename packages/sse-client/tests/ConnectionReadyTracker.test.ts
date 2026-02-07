import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ConnectionReadyTracker } from '../src/sse/ConnectionReadyTracker.js';

describe('ConnectionReadyTracker', () => {
  let tracker: ConnectionReadyTracker;

  beforeEach(() => {
    vi.useFakeTimers();
    tracker = new ConnectionReadyTracker();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('should return true immediately if already connected', async () => {
    const isConnected = () => true;
    const result = await tracker.waitForReady(isConnected);
    expect(result).toBe(true);
  });

  it('should return false if no connection attempt was started', async () => {
    const isConnected = () => false;
    const result = await tracker.waitForReady(isConnected, 100);
    expect(result).toBe(false);
  });

  it('should resolve when onReady is called', async () => {
    const isConnected = () => false;
    tracker.onConnecting();

    const resultPromise = tracker.waitForReady(isConnected, 5000);

    // Simulate connection becoming ready
    tracker.onReady();

    const result = await resultPromise;
    expect(result).toBe(true);
  });

  it('should return false on timeout', async () => {
    const isConnected = () => false;
    tracker.onConnecting();

    const resultPromise = tracker.waitForReady(isConnected, 1000);

    // Advance past timeout
    vi.advanceTimersByTime(1000);

    const result = await resultPromise;
    expect(result).toBe(false);
  });

  it('should reset state on onDisconnected', async () => {
    tracker.onConnecting();
    tracker.onDisconnected();

    const isConnected = () => false;
    // After disconnect, promise is null, so should return false immediately
    const result = await tracker.waitForReady(isConnected, 100);
    expect(result).toBe(false);
  });

  it('should handle multiple concurrent waiters all resolving', async () => {
    const isConnected = () => false;
    tracker.onConnecting();

    const promise1 = tracker.waitForReady(isConnected, 5000);
    const promise2 = tracker.waitForReady(isConnected, 5000);
    const promise3 = tracker.waitForReady(isConnected, 5000);

    tracker.onReady();

    const [r1, r2, r3] = await Promise.all([promise1, promise2, promise3]);
    expect(r1).toBe(true);
    expect(r2).toBe(true);
    expect(r3).toBe(true);
  });

  it('should use default timeout of 5000ms', async () => {
    const isConnected = () => false;
    tracker.onConnecting();

    const resultPromise = tracker.waitForReady(isConnected);

    // Advance 4999ms - should still be waiting
    vi.advanceTimersByTime(4999);

    // Advance 1 more ms to hit timeout
    vi.advanceTimersByTime(1);

    const result = await resultPromise;
    expect(result).toBe(false);
  });

  it('should allow onReady before waitForReady is called', async () => {
    const isConnected = () => false;
    tracker.onConnecting();
    tracker.onReady(); // Ready before anyone waits

    // The promise was already resolved, so waitForReady should resolve immediately
    const result = await tracker.waitForReady(isConnected, 100);
    expect(result).toBe(true);
  });

  it('should support sequential connect/disconnect/connect cycles', async () => {
    const isConnected = () => false;

    // First cycle
    tracker.onConnecting();
    tracker.onDisconnected();

    // Second cycle
    tracker.onConnecting();
    const resultPromise = tracker.waitForReady(isConnected, 5000);
    tracker.onReady();

    const result = await resultPromise;
    expect(result).toBe(true);
  });

  it('should handle onReady called without onConnecting (no-op)', () => {
    // Should not throw
    tracker.onReady();
  });

  it('should handle onDisconnected called without onConnecting (no-op)', () => {
    // Should not throw
    tracker.onDisconnected();
  });
});
