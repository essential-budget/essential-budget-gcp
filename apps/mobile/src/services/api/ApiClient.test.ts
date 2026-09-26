import { describe, it, expect, beforeEach, vi, afterEach } from 'vitest';
import { VersionConflictError } from '@eb-app/sse-client';

// Mock dependencies with vi.hoisted
const { mockGetIdToken, mockBuildApiUrl, mockAuthLogout, mockFetchWithAuth } =
  vi.hoisted(() => ({
    mockGetIdToken: vi.fn().mockResolvedValue('test-token'),
    mockBuildApiUrl: vi.fn((path: string) => `https://api.test.com${path}`),
    mockAuthLogout: vi.fn().mockResolvedValue(undefined),
    mockFetchWithAuth: vi.fn().mockResolvedValue({ ok: true }),
  }));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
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

// Mock withFetchTimeoutAndRetry to call the fetch function directly
vi.mock('@/utils/asyncUtils', () => ({
  withFetchTimeoutAndRetry: vi.fn(
    async (fetchFn: (signal: AbortSignal) => Promise<any>, options: any) => {
      const controller = new AbortController();
      try {
        return await fetchFn(controller.signal);
      } catch (error) {
        if (options?.shouldRetry && !options.shouldRetry(error)) {
          throw error;
        }
        throw error;
      }
    },
  ),
  TimeoutError: class TimeoutError extends Error {
    constructor(message: string) {
      super(message);
      this.name = 'TimeoutError';
    }
  },
}));

vi.mock('firebase/app', () => ({
  initializeApp: vi.fn(() => ({})),
}));

vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: class {
    setCustomParameters = vi.fn();
  },
  connectAuthEmulator: vi.fn(),
}));

vi.mock('firebase/storage', () => ({
  getStorage: vi.fn(() => ({})),
}));

import { ApiClient, SanitizedApiError } from './ApiClient';
import { withFetchTimeoutAndRetry } from '@/utils/asyncUtils';

describe('ApiClient', () => {
  let client: ApiClient;

  beforeEach(() => {
    // Reset singleton
    (ApiClient as any).instance = undefined;
    client = ApiClient.getInstance();
    vi.clearAllMocks();
    mockGetIdToken.mockResolvedValue('test-token');
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe('version conflict detection (409)', () => {
    it('parses 409 VERSION_CONFLICT response into VersionConflictError', async () => {
      const conflictBody = {
        code: 'VERSION_CONFLICT',
        error: 'Record was modified',
        currentVersion: 5,
        currentData: { id: 'a1', nm: 'Server Name', ver: 5 },
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 409,
        text: async () => JSON.stringify(conflictBody),
      } as Response);

      await expect(
        client.request('PUT', '/api/accounts/a1', { nm: 'My Name' }),
      ).rejects.toThrow(VersionConflictError);

      try {
        await client.request('PUT', '/api/accounts/a1', { nm: 'My Name' });
      } catch (error) {
        expect(error).toBeInstanceOf(VersionConflictError);
        const vce = error as VersionConflictError;
        expect(vce.currentVersion).toBe(5);
        expect(vce.currentData).toEqual({
          id: 'a1',
          nm: 'Server Name',
          ver: 5,
        });
        expect(vce.message).toBe('Record was modified');
      }
    });

    it('treats 409 without VERSION_CONFLICT code as normal error', async () => {
      const body = {
        code: 'DUPLICATE',
        error: 'Entity already exists',
      };

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 409,
        text: async () => JSON.stringify(body),
      } as Response);

      await expect(client.request('PUT', '/api/test')).rejects.not.toThrow(
        VersionConflictError,
      );
    });

    it('uses default error message when none provided in conflict', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            code: 'VERSION_CONFLICT',
            currentVersion: 3,
            currentData: { id: 'x' },
          }),
      } as Response);

      try {
        await client.request('PUT', '/api/test');
      } catch (error) {
        expect(error).toBeInstanceOf(VersionConflictError);
        expect((error as VersionConflictError).message).toBe(
          'This record changed since you opened it',
        );
      }
    });

    /** A 409 VERSION_CONFLICT body with `extra` merged in. */
    function mockConflict(extra: Record<string, unknown>) {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            code: 'VERSION_CONFLICT',
            error: 'This account changed since you opened it.',
            currentVersion: 6,
            currentData: { id: 'a1', ver: 6 },
            ...extra,
          }),
      } as Response);
    }

    async function conflictFrom(): Promise<VersionConflictError> {
      const error = await client
        .request('PUT', '/api/accounts/a1', { bal: 100 })
        .catch((e: unknown) => e);
      expect(error).toBeInstanceOf(VersionConflictError);
      return error as VersionConflictError;
    }

    it('carries a valid modifiedBy from the 409 body (R005c)', async () => {
      mockConflict({ modifiedBy: { kind: 'member', label: 'sam' } });

      expect((await conflictFrom()).modifiedBy).toEqual({
        kind: 'member',
        label: 'sam',
      });
    });

    it('strips anything but the shared shape, so no user id reaches the UI', async () => {
      mockConflict({
        modifiedBy: {
          kind: 'member',
          label: 'sam',
          pgUserId: '11111111-1111-4111-8111-111111111111',
        },
      });

      expect((await conflictFrom()).modifiedBy).toEqual({
        kind: 'member',
        label: 'sam',
      });
    });

    it('drops a malformed modifiedBy but still reports the conflict', async () => {
      mockConflict({ modifiedBy: { kind: 'admin' } });

      const error = await conflictFrom();
      expect(error.modifiedBy).toBeUndefined();
      expect(error.currentVersion).toBe(6);
    });

    it('has no modifiedBy when the body has none (every non-account 409)', async () => {
      mockConflict({});

      expect((await conflictFrom()).modifiedBy).toBeUndefined();
    });
  });

  describe('correlation ID header', () => {
    it('passes provided correlationId as X-Correlation-ID header', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ data: 'ok' }),
      } as Response);

      await client.request('GET', '/api/test', undefined, {
        correlationId: 'corr-abc-123',
      });

      const fetchCall = fetchSpy.mock.calls[0];
      const headers = (fetchCall[1] as RequestInit).headers as Record<
        string,
        string
      >;
      expect(headers['X-Correlation-ID']).toBe('corr-abc-123');
    });

    it('generates correlation ID when none provided', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ data: 'ok' }),
      } as Response);

      await client.request('GET', '/api/test');

      const fetchCall = fetchSpy.mock.calls[0];
      const headers = (fetchCall[1] as RequestInit).headers as Record<
        string,
        string
      >;
      expect(headers['X-Correlation-ID']).toBeTruthy();
    });
  });

  describe('shouldRetry logic', () => {
    it('does not retry VersionConflictError', async () => {
      const { withFetchTimeoutAndRetry } = await import('@/utils/asyncUtils');
      const mockWithRetry = vi.mocked(withFetchTimeoutAndRetry);

      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 409,
        text: async () =>
          JSON.stringify({
            code: 'VERSION_CONFLICT',
            currentVersion: 2,
            currentData: {},
          }),
      } as Response);

      await client.request('PUT', '/api/test').catch(() => {});

      // Verify the shouldRetry callback was provided and returns false for VCE
      const callArgs = mockWithRetry.mock.calls[0]?.[1];
      expect(callArgs?.shouldRetry).toBeDefined();
      const vce = new VersionConflictError('test', 1, {});
      expect(callArgs!.shouldRetry!(vce, 0)).toBe(false);
    });
  });

  describe('401 handling', () => {
    it('calls AuthService.logout on 401 response', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Unauthorized',
      } as Response);

      await expect(client.request('GET', '/api/test')).rejects.toThrow(
        'Session expired',
      );
      expect(mockAuthLogout).toHaveBeenCalled();
    });
  });

  describe('successful request', () => {
    it('returns parsed JSON on success', async () => {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({ items: [1, 2, 3] }),
      } as Response);

      const result = await client.request<{ items: number[] }>(
        'GET',
        '/api/items',
      );
      expect(result).toEqual({ items: [1, 2, 3] });
    });

    it('sends authorization header with token', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({}),
      } as Response);

      await client.request('GET', '/api/test');

      const headers = (fetchSpy.mock.calls[0][1] as RequestInit)
        .headers as Record<string, string>;
      expect(headers['Authorization']).toBe('Bearer test-token');
    });

    it('sends JSON body for POST/PUT', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({}),
      } as Response);

      await client.request('POST', '/api/items', { nm: 'Test' });

      const body = (fetchSpy.mock.calls[0][1] as RequestInit).body;
      expect(body).toBe(JSON.stringify({ nm: 'Test' }));
    });

    it('serializes falsy JSON bodies except undefined', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({}),
      } as Response);

      await client.request('POST', '/api/test', false);

      const body = (fetchSpy.mock.calls[0][1] as RequestInit).body;
      expect(body).toBe('false');
    });
  });

  describe('retry attempt counts', () => {
    // Regression tests for the #470 mutation outage: non-idempotent requests
    // were given maxRetries: 0, which withRetry interpreted as "zero total
    // attempts" - fn() was never invoked and every mutation rejected with
    // null before reaching the network. Mutations must request exactly one
    // attempt; idempotent reads keep the retry budget.

    async function captureMaxRetries(method: string): Promise<number> {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({}),
      } as Response);
      await client.request(method, '/api/capture');
      const calls = vi.mocked(withFetchTimeoutAndRetry).mock.calls;
      const lastCall = calls[calls.length - 1];
      return (lastCall[1] as { maxRetries: number }).maxRetries;
    }

    it('requests exactly one attempt for mutations (no auto-retry, but it MUST run)', async () => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        expect(await captureMaxRetries(method)).toBe(1);
      }
    });

    it('keeps the retry budget for idempotent reads', async () => {
      expect(await captureMaxRetries('GET')).toBe(3);
    });
  });

  describe('shouldRetry policy', () => {
    // Regression tests for the 2026-04-22 incident. Prior to the fix, the
    // retry-exclusion check compared SanitizedApiError.code values (like
    // 'RATE_LIMITED') against HTTP status prefixes ('4'), meaning none of
    // them matched and every error class was retried — including 429s, which
    // amplified transient Cloud Run 429s into Cloud Armor cascades.
    //
    // Approach: trigger an HTTP response so request() calls
    // withFetchTimeoutAndRetry with the options object, then capture the
    // shouldRetry function from the mock call args and test it directly
    // against every code we care about.

    async function captureShouldRetry(): Promise<(error: unknown) => boolean> {
      vi.spyOn(globalThis, 'fetch').mockResolvedValue({
        ok: true,
        json: async () => ({}),
      } as Response);
      await client.request('GET', '/api/capture');
      const firstCallArgs = vi.mocked(withFetchTimeoutAndRetry).mock.calls[0];
      return (firstCallArgs[1] as { shouldRetry: (e: unknown) => boolean })
        .shouldRetry;
    }

    it('does NOT retry RATE_LIMITED (429) — prevents Cloud Armor cascade', async () => {
      const shouldRetry = await captureShouldRetry();
      expect(
        shouldRetry(new SanitizedApiError('Too many requests', 'RATE_LIMITED')),
      ).toBe(false);
    });

    it('does NOT retry BAD_REQUEST, UNAUTHORIZED, FORBIDDEN, NOT_FOUND, CONFLICT, UNPROCESSABLE', async () => {
      const shouldRetry = await captureShouldRetry();
      const nonRetryable = [
        'BAD_REQUEST',
        'UNAUTHORIZED',
        'FORBIDDEN',
        'NOT_FOUND',
        'CONFLICT',
        'UNPROCESSABLE',
      ];
      for (const code of nonRetryable) {
        expect(shouldRetry(new SanitizedApiError('err', code))).toBe(false);
      }
    });

    it('does NOT retry PREFLIGHT_FAILED', async () => {
      const shouldRetry = await captureShouldRetry();
      expect(
        shouldRetry(new SanitizedApiError('err', 'PREFLIGHT_FAILED')),
      ).toBe(false);
    });

    it('DOES retry SERVER_ERROR, NETWORK_ERROR, TIMEOUT, UNKNOWN_ERROR', async () => {
      const shouldRetry = await captureShouldRetry();
      const retryable = [
        'SERVER_ERROR',
        'NETWORK_ERROR',
        'TIMEOUT',
        'UNKNOWN_ERROR',
      ];
      for (const code of retryable) {
        expect(shouldRetry(new SanitizedApiError('err', code))).toBe(true);
      }
    });

    it('does NOT retry VersionConflictError', async () => {
      const shouldRetry = await captureShouldRetry();
      expect(
        shouldRetry(new VersionConflictError('conflict', 5, { id: 'x' })),
      ).toBe(false);
    });

    it('does NOT retry "Session expired" errors', async () => {
      const shouldRetry = await captureShouldRetry();
      expect(shouldRetry(new Error('Session expired'))).toBe(false);
    });
  });

  describe('preflight failure handling', () => {
    it('maps browser fetch failures to PREFLIGHT_FAILED', async () => {
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new TypeError('Failed to fetch'),
      );

      await expect(
        client.request('GET', '/api/subscription/status'),
      ).rejects.toMatchObject({
        name: 'SanitizedApiError',
        code: 'PREFLIGHT_FAILED',
      });
    });
  });

  describe('rate-limit diagnostic report', () => {
    it('reports the failed requests to /api/errors when the heuristic fires (no server 429)', async () => {
      // Reset the singleton's failure history + debounce for a deterministic run.
      (client as unknown as { requestHistory: unknown[] }).requestHistory = [];
      (
        client as unknown as { lastRateLimitReportTs: number }
      ).lastRateLimitReportTs = 0;
      mockFetchWithAuth.mockClear();
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new TypeError('Failed to fetch'),
      );

      // 3 consecutive connection failures: the 3rd trips isLikelyRateLimit
      // (>= 2 prior failures in 60s) and fires the diagnostic report.
      for (let i = 0; i < 3; i++) {
        await expect(
          client.request('GET', `/api/budgets/x${i}`),
        ).rejects.toThrow();
      }

      const errorCalls = mockFetchWithAuth.mock.calls.filter((c) =>
        String(c[0]).includes('/api/errors'),
      );
      expect(errorCalls.length).toBe(1);
      const body = JSON.parse((errorCalls[0][1] as { body: string }).body) as {
        error_name: string;
        error_message: string;
        user_agent: string;
        app_version: string;
      };
      expect(body.error_name).toBe('ClientRateLimitHeuristic');
      expect(body.error_message).toContain('/api/budgets');
      // The two environment fields come from the one shared builder
      // (clientEnvironmentFields) and carry the same values they always did.
      expect(body.user_agent).toBe(navigator.userAgent);
      expect(body.app_version).toBe(
        import.meta.env.VITE_APP_VERSION || 'unknown',
      );
    });

    it('debounces: a second cascade within 60s does not double-report', async () => {
      (client as unknown as { requestHistory: unknown[] }).requestHistory = [];
      (
        client as unknown as { lastRateLimitReportTs: number }
      ).lastRateLimitReportTs = 0;
      mockFetchWithAuth.mockClear();
      vi.spyOn(globalThis, 'fetch').mockRejectedValue(
        new TypeError('Failed to fetch'),
      );

      for (let i = 0; i < 5; i++) {
        await expect(client.request('GET', `/api/x${i}`)).rejects.toThrow();
      }

      const errorCalls = mockFetchWithAuth.mock.calls.filter((c) =>
        String(c[0]).includes('/api/errors'),
      );
      expect(errorCalls.length).toBe(1);
    });
  });
});
