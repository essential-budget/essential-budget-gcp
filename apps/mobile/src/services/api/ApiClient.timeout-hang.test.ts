/**
 * Proof test for the "History loads indefinitely" hang.
 *
 * Hypothesis (from the 2026-06-20 investigation): a request can hang forever
 * with no timeout when something it awaits BEFORE the fetch stalls. The request
 * timeout in `withFetchTimeout` (asyncUtils.ts) is signal-only: it aborts an
 * AbortController, but `ApiClient.executeRequest` awaits `getAuthToken()`
 * (Firebase `getIdToken()`) before the fetch, and that await never observes the
 * abort signal. So a stale-token refresh that stalls after a long-idle login is
 * never bounded by the 30s timeout, the request never settles, and the History
 * page's `isLoading` never clears.
 *
 * This file uses the REAL asyncUtils timeout wrapper on purpose. The sibling
 * ApiClient.test.ts mocks `withFetchTimeoutAndRetry` away, so it cannot exercise
 * the timeout at all.
 *
 * Expectation: the first test is RED today (the request hangs). It turns GREEN
 * once a timeout backstop wraps the whole request, not just the fetch. The
 * second test is the control: it PASSES today, proving the timeout DOES fire
 * when the stall is in the fetch (which honors the signal) - so the gap is
 * specifically the pre-fetch `getAuthToken()` await.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

const { mockGetIdToken, mockBuildApiUrl, mockAuthLogout } = vi.hoisted(() => ({
  mockGetIdToken: vi.fn().mockResolvedValue('test-token'),
  mockBuildApiUrl: vi.fn((path: string) => `https://api.test.com${path}`),
  mockAuthLogout: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('@/core/config/firebase-config', () => ({
  auth: {
    currentUser: { getIdToken: mockGetIdToken },
  },
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: mockBuildApiUrl,
}));

vi.mock('@/core/features/user-account/services/AuthService', () => ({
  AuthService: { logout: mockAuthLogout },
}));

// Defensive: prevent Firebase init side effects if any import pulls them in.
vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

// NOTE: intentionally NOT mocking '@/utils/asyncUtils' - the real timeout
// wrapper is the subject under test.

import { ApiClient } from './ApiClient';

/**
 * Resolve to true if `p` settles (resolves or rejects) within `ms`, false if it
 * is still pending. Returns as soon as `p` settles, so a prompt settle is fast
 * and a genuine hang waits out the full window.
 */
async function settlesWithin(
  p: Promise<unknown>,
  ms: number,
): Promise<boolean> {
  const pending = Symbol('pending');
  const timer = new Promise<typeof pending>((resolve) =>
    setTimeout(() => resolve(pending), ms),
  );
  const outcome = await Promise.race([
    p.then(
      () => 'settled' as const,
      () => 'settled' as const,
    ),
    timer,
  ]);
  return outcome === 'settled';
}

describe('ApiClient request timeout - pre-fetch hang', () => {
  let client: ApiClient;

  beforeEach(() => {
    (ApiClient as unknown as { instance?: ApiClient }).instance = undefined;
    client = ApiClient.getInstance();
    vi.clearAllMocks();
    mockBuildApiUrl.mockImplementation(
      (path: string) => `https://api.test.com${path}`,
    );
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('settles within its timeout even when getAuthToken stalls (regression guard for the History-loads-forever hang)', async () => {
    // A stale-token network refresh that never returns and never observes any
    // abort signal - exactly what Firebase getIdToken() can do after a
    // long-idle login.
    mockGetIdToken.mockReturnValue(new Promise<string>(() => {}));
    const fetchSpy = vi.spyOn(globalThis, 'fetch');

    const requestPromise = client.request(
      'GET',
      '/api/budgets/b1/history?status=R&limit=100',
      undefined,
      { timeoutMs: 50, maxRetries: 1 },
    );
    // Swallow the eventual rejection (once fixed) so it never leaks as an
    // unhandled rejection; harmless while it hangs.
    void requestPromise.catch(() => {});

    // Wait 10x the timeout. There is no timing race: getAuthToken never
    // resolves, so the ONLY thing that can settle this request is the timeout
    // firing a rejection.
    const settled = await settlesWithin(requestPromise, 500);

    // Confirms the stall is BEFORE the fetch (the timeout's only lever).
    expect(fetchSpy).not.toHaveBeenCalled();

    // A request that hits its timeout MUST settle. Today it does not: the
    // History spinner is this promise never resolving.
    expect(settled).toBe(true);
  });

  it('control: times out promptly when the fetch stalls but honors the abort signal', async () => {
    mockGetIdToken.mockResolvedValue('test-token');
    // A fetch that hangs until its abort signal fires. Real fetch honors the
    // signal, so the timeout CAN cancel it - unlike the getAuthToken case.
    vi.spyOn(globalThis, 'fetch').mockImplementation(
      (_url, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('The operation was aborted', 'AbortError')),
          );
        }),
    );

    const requestPromise = client.request(
      'GET',
      '/api/budgets/b1/history?status=R&limit=100',
      undefined,
      { timeoutMs: 50, maxRetries: 1 },
    );

    const settled = await settlesWithin(requestPromise, 500);
    expect(settled).toBe(true);
    // The timeout now surfaces as a TimeoutError (was mislabeled "Request was
    // cancelled"/ABORTED before the race fix, because executeRequest's catch
    // sanitized the AbortError first). TimeoutError stays retryable for GETs.
    await expect(requestPromise).rejects.toMatchObject({
      name: 'TimeoutError',
    });
  });
});
