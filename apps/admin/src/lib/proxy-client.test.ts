import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proxyFetch } from './proxy-client';

const fetchMock = vi.fn<typeof fetch>();

describe('proxyFetch', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('calls /proxy/<path> with the session cookie and no caching', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }));
    const result = await proxyFetch('api/health');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('/proxy/api/health', {
      cache: 'no-store',
      credentials: 'same-origin',
    });
    expect(result).toEqual({ status: 200, json: { status: 'ok' } });
  });

  it('drops leading slashes from the path', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await proxyFetch('//api/users/profile');
    expect(fetchMock.mock.calls[0][0]).toBe('/proxy/api/users/profile');
  });

  it('passes the init through, keeping the cookie mandatory', async () => {
    fetchMock.mockResolvedValueOnce(Response.json({ ok: true }));
    await proxyFetch('api/admin/users', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      credentials: 'omit',
    });
    expect(fetchMock).toHaveBeenCalledWith('/proxy/api/admin/users', {
      cache: 'no-store',
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"a":1}',
      credentials: 'same-origin',
    });
  });

  it('returns the status and the JSON body on an HTTP error, without throwing', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json(
        { error: 'Not signed in', code: 'NO_SESSION' },
        { status: 401 },
      ),
    );
    await expect(proxyFetch('api/health')).resolves.toEqual({
      status: 401,
      json: { error: 'Not signed in', code: 'NO_SESSION' },
    });
  });

  it('returns json null for an empty or non-JSON body', async () => {
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 204 }));
    await expect(proxyFetch('api/health')).resolves.toEqual({
      status: 204,
      json: null,
    });
    fetchMock.mockResolvedValueOnce(
      new Response('<html>', {
        status: 502,
        headers: { 'content-type': 'text/html' },
      }),
    );
    await expect(proxyFetch('api/health')).resolves.toEqual({
      status: 502,
      json: null,
    });
  });

  it('rejects on a network failure, like fetch', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(proxyFetch('api/health')).rejects.toThrow('Failed to fetch');
  });
});
