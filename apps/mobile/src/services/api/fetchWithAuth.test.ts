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
