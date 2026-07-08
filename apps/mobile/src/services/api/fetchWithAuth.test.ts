import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { DateUtils } from '@my-eb-app/shared';
import { generateCorrelationId as sseClientGenerateCorrelationId } from '@eb-app/sse-client';

const mockAuth: { currentUser: { getIdToken: () => Promise<string> } | null } =
  {
    currentUser: null,
  };

vi.mock('@/core/config/firebase-config', () => ({
  get auth() {
    return mockAuth;
  },
}));

import { fetchWithAuth, generateCorrelationId } from './fetchWithAuth';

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

describe('fetchWithAuth headers', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    mockAuth.currentUser = null;
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function sentHeaders(): Record<string, string> {
    const [, options] = fetchSpy.mock.calls[0];
    return options.headers;
  }

  it('auto-generates an X-Correlation-ID in the shared format', async () => {
    await fetchWithAuth('https://api.test/api/thing');

    const headers = sentHeaders();
    expect(headers['X-Correlation-ID']).toMatch(/^\d{13}-[a-z0-9]{1,9}$/);
  });

  it('passes a provided correlationId through unchanged', async () => {
    await fetchWithAuth('https://api.test/api/thing', {
      correlationId: 'corr-fixed-123',
    });

    expect(sentHeaders()['X-Correlation-ID']).toBe('corr-fixed-123');
  });

  it('sends the device timezone as X-Timezone', async () => {
    await fetchWithAuth('https://api.test/api/thing');

    expect(sentHeaders()['X-Timezone']).toBe(DateUtils.getDeviceTimezone());
    expect(sentHeaders()['X-Timezone'].length).toBeGreaterThan(0);
  });

  it('sets Content-Type json and merges custom headers', async () => {
    await fetchWithAuth('https://api.test/api/thing', {
      headers: { 'X-Custom': 'yes' },
    });

    const headers = sentHeaders();
    expect(headers['Content-Type']).toBe('application/json');
    expect(headers['X-Custom']).toBe('yes');
  });

  it('attaches the Firebase bearer token when authenticated', async () => {
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockResolvedValue('token-abc'),
    };

    await fetchWithAuth('https://api.test/api/thing');

    expect(sentHeaders()['Authorization']).toBe('Bearer token-abc');
  });

  it('omits Authorization when skipAuth is set', async () => {
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockResolvedValue('token-abc'),
    };

    await fetchWithAuth('https://api.test/api/thing', { skipAuth: true });

    expect(sentHeaders()['Authorization']).toBeUndefined();
  });
});

describe('generateCorrelationId re-export', () => {
  it('is the exact sse-client function, so all generators share one format', () => {
    expect(generateCorrelationId).toBe(sseClientGenerateCorrelationId);
  });
});

describe('fetchWithAuth timeout containment', () => {
  const fetchSpy = vi.fn();

  beforeEach(() => {
    mockAuth.currentUser = null;
    fetchSpy.mockReset();
    fetchSpy.mockResolvedValue(new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('does not add a timeout unless a caller opts in', async () => {
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockReturnValue(new Promise<string>(() => {})),
    };

    const request = fetchWithAuth('https://api.test/api/startup');
    void request.catch(() => {});

    await expect(settlesWithin(request, 100)).resolves.toBe(false);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('settles when token retrieval stalls and timeoutMs is provided', async () => {
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockReturnValue(new Promise<string>(() => {})),
    };

    const request = fetchWithAuth('https://api.test/api/startup', {
      timeoutMs: 50,
    });

    await expect(settlesWithin(request, 500)).resolves.toBe(true);
    await expect(request).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('aborts the in-flight fetch when timeoutMs is provided', async () => {
    mockAuth.currentUser = {
      getIdToken: vi.fn().mockResolvedValue('token-abc'),
    };
    fetchSpy.mockImplementation(
      (_url, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            reject(new DOMException('The operation was aborted', 'AbortError'));
          });
        }),
    );

    const request = fetchWithAuth('https://api.test/api/startup', {
      timeoutMs: 50,
    });

    await expect(settlesWithin(request, 500)).resolves.toBe(true);
    await expect(request).rejects.toMatchObject({ name: 'TimeoutError' });
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });
});
