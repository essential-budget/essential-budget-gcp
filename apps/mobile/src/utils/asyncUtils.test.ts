import { describe, it, expect, vi } from 'vitest';
import {
  withRetry,
  withFetchTimeoutAndRetry,
  TimeoutError,
} from './asyncUtils';

describe('withRetry', () => {
  // Regression tests for the #470 mutation outage: ApiClient passed
  // maxRetries: 0 for non-idempotent requests ("no auto-retry"), but the
  // attempt loop ran `attempt < maxRetries` times, so fn() was NEVER called
  // and the function fell through to `throw lastError` with lastError still
  // null. Every optimistic mutation in the app rejected with null without
  // a network request. withRetry must always attempt at least once.

  it('invokes fn exactly once when maxRetries is 0', async () => {
    const fn = vi.fn().mockResolvedValue('ok');
    await expect(withRetry(fn, { maxRetries: 0 })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('propagates the real error (never null) when maxRetries is 0', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('backend said no'));
    await expect(withRetry(fn, { maxRetries: 0 })).rejects.toThrow(
      'backend said no',
    );
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('invokes fn exactly once when maxRetries is 1 (single attempt, no retry)', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('fail'));
    await expect(withRetry(fn, { maxRetries: 1 })).rejects.toThrow('fail');
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('attempts maxRetries times in total on persistent failure', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('fail'));
    await expect(
      withRetry(fn, { maxRetries: 3, retryDelayMs: 1 }),
    ).rejects.toThrow('fail');
    expect(fn).toHaveBeenCalledTimes(3);
  });

  it('returns the first successful result without further attempts', async () => {
    const fn = vi
      .fn()
      .mockRejectedValueOnce(new Error('transient'))
      .mockResolvedValueOnce('recovered');
    await expect(
      withRetry(fn, { maxRetries: 3, retryDelayMs: 1 }),
    ).resolves.toBe('recovered');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('stops immediately when shouldRetry returns false', async () => {
    const fn = vi.fn().mockRejectedValue(new Error('permanent'));
    await expect(
      withRetry(fn, {
        maxRetries: 3,
        retryDelayMs: 1,
        shouldRetry: () => false,
      }),
    ).rejects.toThrow('permanent');
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe('withFetchTimeoutAndRetry', () => {
  it('invokes fn exactly once when maxRetries is 0 (mutation path)', async () => {
    const fn = vi.fn().mockResolvedValue({ saved: true });
    await expect(
      withFetchTimeoutAndRetry(fn, { maxRetries: 0 }),
    ).resolves.toEqual({ saved: true });
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('converts timeout aborts into TimeoutError', async () => {
    const fn = vi.fn(
      (signal: AbortSignal) =>
        new Promise((_, reject) => {
          signal.addEventListener('abort', () => {
            const err = new Error('Aborted');
            err.name = 'AbortError';
            reject(err);
          });
        }),
    );
    await expect(
      withFetchTimeoutAndRetry(fn, { timeoutMs: 10, maxRetries: 1 }),
    ).rejects.toThrow(TimeoutError);
  });
});
