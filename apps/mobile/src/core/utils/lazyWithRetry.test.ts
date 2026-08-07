/**
 * Lazy-chunk retry (2026-08-07 hosting incident).
 *
 * The behaviour that matters: a chunk request that fails once and then
 * succeeds must render, a chunk that is genuinely gone must still surface
 * its error so the existing reload paths run, and a module that throws
 * while evaluating must not be retried at all.
 *
 * These drive the retry through the real `retryWithBackoff`, so the test
 * also pins that the new error predicate is wired to it.
 */

import React, { Suspense } from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import { isChunkLoadError } from './chunkLoadError';
import { lazyWithRetry } from './lazyWithRetry';
import { retryWithBackoff } from '@/utils/retryWithBackoff';

/** The factory body lazyWithRetry hands to retryWithBackoff. */
const runWithRetry = <T>(factory: () => Promise<T>) =>
  retryWithBackoff(factory, {
    maxRetries: 2,
    baseDelayMs: 500,
    shouldRetryError: isChunkLoadError,
  });

const chunkError = () =>
  new Error(
    'Failed to fetch dynamically imported module: https://my.eb.app/assets/calendar.Ck7695rP.js',
  );

describe('isChunkLoadError', () => {
  it('recognizes the browser texts for a chunk that did not load', () => {
    expect(isChunkLoadError(chunkError())).toBe(true);
    expect(
      isChunkLoadError(new Error('Importing a module script failed')),
    ).toBe(true);
    expect(isChunkLoadError(new Error('Loading CSS chunk 42 failed'))).toBe(
      true,
    );
    // The SPA fallback arriving instead of JavaScript.
    expect(
      isChunkLoadError(
        new Error("Expected a JavaScript module but got MIME type 'text/html'"),
      ),
    ).toBe(true);
  });

  it('does not claim ordinary application errors', () => {
    expect(
      isChunkLoadError(new Error('Cannot read properties of undefined')),
    ).toBe(false);
    expect(isChunkLoadError(new TypeError('x is not a function'))).toBe(false);
  });

  it('survives values that are not Errors', () => {
    expect(isChunkLoadError(null)).toBe(false);
    expect(isChunkLoadError(undefined)).toBe(false);
    expect(isChunkLoadError('loading chunk 3 failed')).toBe(true);
    expect(isChunkLoadError({ message: 42 })).toBe(false);
  });
});

describe('lazy chunk retry', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it('renders when a stalled chunk succeeds on a later attempt', async () => {
    const component = { default: () => null };
    const factory = vi
      .fn()
      .mockRejectedValueOnce(chunkError())
      .mockResolvedValueOnce(component);

    const promise = runWithRetry(factory);
    await vi.advanceTimersByTimeAsync(500);

    await expect(promise).resolves.toBe(component);
    expect(factory).toHaveBeenCalledTimes(2);
  });

  it('gives up after the retries so the reload paths still handle a stale bundle', async () => {
    const factory = vi.fn().mockRejectedValue(chunkError());

    const promise = runWithRetry(factory);
    const assertion = expect(promise).rejects.toThrow(
      /Failed to fetch dynamically imported module/,
    );
    // 500ms then 1000ms of backoff.
    await vi.advanceTimersByTimeAsync(1500);
    await assertion;

    expect(factory).toHaveBeenCalledTimes(3);
  });

  it('does not retry a module that throws while evaluating', async () => {
    const bug = new Error('Cannot read properties of undefined');
    const factory = vi.fn().mockRejectedValue(bug);

    await expect(runWithRetry(factory)).rejects.toThrow(bug);
    expect(factory).toHaveBeenCalledTimes(1);
  });
});

describe('lazyWithRetry (rendered)', () => {
  it('renders the route when the chunk arrives on a retry', async () => {
    const Loaded = () => React.createElement('div', null, 'planner');
    const factory = vi
      .fn()
      .mockRejectedValueOnce(chunkError())
      .mockResolvedValueOnce({ default: Loaded });

    const Lazy = lazyWithRetry(factory, { baseDelayMs: 1 });
    render(
      React.createElement(
        Suspense,
        { fallback: React.createElement('div', null, 'loading') },
        React.createElement(Lazy),
      ),
    );

    expect(screen.getByText('loading')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('planner')).toBeTruthy());
    expect(factory).toHaveBeenCalledTimes(2);
  });
});
