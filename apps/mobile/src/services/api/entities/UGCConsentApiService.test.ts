import { beforeEach, describe, expect, it, vi } from 'vitest';

const { mockRequest } = vi.hoisted(() => ({
  mockRequest: vi.fn(),
}));

vi.mock('../ApiClient', () => ({
  ApiClient: {
    getInstance: () => ({ request: mockRequest }),
  },
}));

import { ugcConsentApi } from './UGCConsentApiService';

describe('UGCConsentApiService', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    ugcConsentApi.setUser(`user-${Math.random()}`);
  });

  it('uses login-hydrated acceptance without another request', async () => {
    ugcConsentApi.hydrate('accepted-user', true);

    await expect(ugcConsentApi.checkConsent()).resolves.toBe(true);
    expect(ugcConsentApi.status).toBe('accepted');
    expect(mockRequest).not.toHaveBeenCalled();
  });

  it('deduplicates concurrent fallback checks', async () => {
    mockRequest.mockResolvedValue({ hasAccepted: true });

    const [first, second] = await Promise.all([
      ugcConsentApi.checkConsent(),
      ugcConsentApi.checkConsent(),
    ]);

    expect(first).toBe(true);
    expect(second).toBe(true);
    expect(mockRequest).toHaveBeenCalledTimes(1);
    expect(mockRequest).toHaveBeenCalledWith(
      'GET',
      '/api/users/ugc-consent',
      undefined,
      { timeoutMs: 8000, maxRetries: 1 },
    );
  });

  it('keeps request failures distinct from missing consent', async () => {
    mockRequest.mockRejectedValue(new Error('network unavailable'));

    await expect(ugcConsentApi.checkConsent()).rejects.toThrow(
      'network unavailable',
    );
    expect(ugcConsentApi.status).toBe('error');
  });

  it('publishes acceptance only after the mutation succeeds', async () => {
    ugcConsentApi.hydrate('required-user', false);
    mockRequest.mockResolvedValue({ success: true, message: 'accepted' });

    await ugcConsentApi.acceptConsent();

    expect(ugcConsentApi.status).toBe('accepted');
  });

  it('ignores a fallback result from a previous user session', async () => {
    let resolveRequest: ((value: { hasAccepted: boolean }) => void) | undefined;
    mockRequest.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const previousUserCheck = ugcConsentApi.checkConsent();
    ugcConsentApi.setUser('next-user');
    resolveRequest?.({ hasAccepted: true });

    await expect(previousUserCheck).resolves.toBe(true);
    expect(ugcConsentApi.status).toBe('unknown');
  });

  it('does not publish acceptance into a new user session', async () => {
    let resolveRequest:
      | ((value: { success: boolean; message: string }) => void)
      | undefined;
    mockRequest.mockReturnValue(
      new Promise((resolve) => {
        resolveRequest = resolve;
      }),
    );

    const previousUserAcceptance = ugcConsentApi.acceptConsent();
    ugcConsentApi.setUser('next-user');
    resolveRequest?.({ success: true, message: 'accepted' });

    await previousUserAcceptance;
    expect(ugcConsentApi.status).toBe('unknown');
  });
});
