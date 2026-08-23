/**
 * ApiErrorRepository unit tests: the automatic error sender's payload.
 *
 * Milestone decision D2: the automatic path keeps posting EXACTLY the seven
 * fields it posts today (`error_name`, `error_message`, `error_stack`,
 * `component_stack`, `url`, `user_agent`, `app_version`) and never
 * `user_reported` or `user_note`, so an automatically sent row can never be
 * mistaken for one the user reported. The environment fields now come from the
 * helper the "Report Error" payload shares; this test pins that the body on
 * the wire did not change.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { mockFetchWithAuth } = vi.hoisted(() => ({
  mockFetchWithAuth: vi.fn(),
}));

vi.mock('@/services/api/fetchWithAuth', () => ({
  fetchWithAuth: mockFetchWithAuth,
}));

vi.mock('@/config/api', () => ({
  buildApiUrl: (path: string) => `https://api.example.test${path}`,
}));

import { ApiErrorRepository } from './ApiErrorRepository';

/** The body of the one POST `logError` made, parsed. */
async function postedBody(): Promise<Record<string, unknown>> {
  await vi.waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(1));
  const [, init] = mockFetchWithAuth.mock.calls[0] as [
    string,
    { method: string; body: string },
  ];
  return JSON.parse(init.body) as Record<string, unknown>;
}

describe('ApiErrorRepository.logError (the automatic sender, D2)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    mockFetchWithAuth.mockReset();
    mockFetchWithAuth.mockResolvedValue({ ok: true, status: 201 });
    vi.stubEnv('VITE_APP_VERSION', '1.9.1183');
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('POSTs /api/errors with the seven original fields and nothing else', async () => {
    const repo = new ApiErrorRepository();
    const error = new Error('Cannot read properties of undefined');
    error.name = 'TypeError';
    error.stack = 'TypeError: Cannot read properties of undefined\n    at x';

    await repo.logError(error, { operation: 'save', entity: 'budget' });

    const body = await postedBody();
    expect(mockFetchWithAuth).toHaveBeenCalledWith(
      'https://api.example.test/api/errors',
      expect.objectContaining({ method: 'POST' }),
    );
    expect(body).toEqual({
      error_name: 'TypeError',
      error_message: 'Cannot read properties of undefined',
      error_stack: 'TypeError: Cannot read properties of undefined\n    at x',
      component_stack: null,
      url: window.location.href,
      user_agent: navigator.userAgent,
      app_version: '1.9.1183',
    });
    // The exact key set: a sender that grew a field would change the row's
    // provenance, which D2 forbids.
    expect(Object.keys(body).sort()).toEqual([
      'app_version',
      'component_stack',
      'error_message',
      'error_name',
      'error_stack',
      'url',
      'user_agent',
    ]);
    expect('user_reported' in body).toBe(false);
    expect('user_note' in body).toBe(false);
  });

  it('sends a missing stack as null and a React component stack when the error carries one', async () => {
    const repo = new ApiErrorRepository();
    const error = new Error('render failed') as Error & {
      componentStack?: string;
    };
    error.stack = undefined;
    error.componentStack = '    at Panel\n    at App';

    await repo.logError(error, { operation: 'render', entity: 'panel' });

    const body = await postedBody();
    expect(body.error_stack).toBeNull();
    expect(body.component_stack).toBe('    at Panel\n    at App');
  });

  it('never throws to the caller when the send fails (fire and forget)', async () => {
    mockFetchWithAuth.mockResolvedValue({
      ok: false,
      status: 500,
      statusText: 'Server Error',
    });
    const repo = new ApiErrorRepository();

    await expect(
      repo.logError(new Error('boom'), { operation: 'x', entity: 'y' }),
    ).resolves.toBeUndefined();
    await vi.waitFor(() => expect(mockFetchWithAuth).toHaveBeenCalledTimes(1));
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledWith(
        '[ApiErrorRepository] Error sending to backend:',
        expect.any(Error),
      ),
    );
  });
});
