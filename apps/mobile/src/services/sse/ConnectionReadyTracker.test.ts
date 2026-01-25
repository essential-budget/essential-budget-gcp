import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { ConnectionReadyTracker } from './ConnectionReadyTracker';

describe('ConnectionReadyTracker', () => {
  let tracker: ConnectionReadyTracker;

  beforeEach(() => {
    tracker = new ConnectionReadyTracker();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('should return true immediately if already connected', async () => {
    const isConnected = vi.fn().mockReturnValue(true);

    const result = await tracker.waitForReady(isConnected);

    expect(result).toBe(true);
    expect(isConnected).toHaveBeenCalled();
  });

  it('should return false if no connection attempt (no promise)', async () => {
    const isConnected = vi.fn().mockReturnValue(false);

    const result = await tracker.waitForReady(isConnected);

    expect(result).toBe(false);
  });

  it('should resolve when onReady is called', async () => {
    const isConnected = vi.fn().mockReturnValue(false);
    tracker.onConnecting();

    // Simulate connection becoming ready immediately
    const promise = tracker.waitForReady(isConnected);
    tracker.onReady();

    const result = await promise;
    expect(result).toBe(true);
  });

  it('should handle multiple onReady calls gracefully', async () => {
    const isConnected = vi.fn().mockReturnValue(false);
    tracker.onConnecting();

    const promise = tracker.waitForReady(isConnected);
    tracker.onReady();
    tracker.onReady(); // Second call should be harmless

    const result = await promise;
    expect(result).toBe(true);
  });

  it('should timeout and return false', async () => {
    const isConnected = vi.fn().mockReturnValue(false);
    tracker.onConnecting();

    // Use a very short timeout for testing
    const result = await tracker.waitForReady(isConnected, 1);

    expect(result).toBe(false);
  });

  it('should return false if disconnected clears promise', async () => {
    const isConnected = vi.fn().mockReturnValue(false);
    tracker.onConnecting();

    tracker.onDisconnected();

    // Now waitForReady should return false since no promise exists
    const result = await tracker.waitForReady(isConnected);
    expect(result).toBe(false);
  });

  it('should allow new connection attempt after disconnect', async () => {
    const isConnected = vi.fn().mockReturnValue(false);

    // First connection attempt
    tracker.onConnecting();
    tracker.onDisconnected();

    // Second connection attempt
    tracker.onConnecting();
    const promise = tracker.waitForReady(isConnected);
    tracker.onReady();

    const result = await promise;
    expect(result).toBe(true);
  });
});
