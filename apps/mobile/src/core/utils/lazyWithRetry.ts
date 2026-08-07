/**
 * `React.lazy` that survives a chunk which fails to arrive.
 *
 * Every lazily loaded route is one network request away from a blank
 * screen. React calls the import factory once: if that request fails, the
 * component rejects for good and the route never renders. The app's
 * existing recovery (the inline handler in index.html and ErrorBoundary)
 * answers that by reloading the page, which is right when a deploy replaced
 * the chunk, and useless when the chunk exists but the request timed out,
 * because the reload asks for the same asset again.
 *
 * The 2026-08-07 incident was the second kind: Firebase Hosting's CDN
 * missed on freshly deployed assets and its origin stalled, so the planner's
 * two chunks took 33 and 36 seconds and were cut off with a 503 while every
 * other asset that session served in about 2ms. The chunks were intact and
 * served normally minutes later. One retry would have rendered the page.
 *
 * So: retry the import a few times with backoff before giving up, and only
 * for errors that look like a failed chunk load, so a module that throws
 * while evaluating (a real bug) still surfaces immediately. When the
 * retries are exhausted the error propagates unchanged and the existing
 * reload paths take over, which is the correct answer for a stale bundle.
 */

import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import { retryWithBackoff } from '@/utils/retryWithBackoff';
import { isChunkLoadError } from './chunkLoadError';

export interface LazyRetryOptions {
  /** Extra attempts after the first (default: 2, so up to 3 fetches). */
  maxRetries?: number;
  /** Delay before the first retry; doubles after that (default: 500ms). */
  baseDelayMs?: number;
}

/**
 * Drop-in replacement for `React.lazy` that retries a failed chunk fetch.
 *
 * Defaults are deliberately short: two retries at 500ms and 1s add at most
 * ~1.5s before the user sees the existing error path, which is far less
 * than the reload it replaces, while covering the brief origin stalls that
 * cause this in practice.
 *
 * @example
 * const PlannerPage = lazyWithRetry(() => import('../pages/PlannerPage'));
 */
// `any` mirrors React.lazy's own constraint: the wrapper must accept the
// same component types React.lazy does, and narrowing it here would reject
// perfectly valid routes.
export function lazyWithRetry<T extends ComponentType<any>>(
  factory: () => Promise<{ default: T }>,
  options: LazyRetryOptions = {},
): LazyExoticComponent<T> {
  const { maxRetries = 2, baseDelayMs = 500 } = options;

  return lazy(() =>
    retryWithBackoff(factory, {
      maxRetries,
      baseDelayMs,
      // A module that throws while evaluating is a bug, not a bad network:
      // fetching it again would only delay the error.
      shouldRetryError: isChunkLoadError,
    }),
  );
}
