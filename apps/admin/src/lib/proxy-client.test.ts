import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { proxyFetch, proxyFetchBlob } from './proxy-client';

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

describe('proxyFetchBlob', () => {
  beforeEach(() => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('returns the bytes on 200, through the proxy and with the cookie', async () => {
    fetchMock.mockResolvedValueOnce(
      new Response('PNGBYTES', {
        status: 200,
        headers: { 'content-type': 'image/png' },
      }),
    );

    const result = await proxyFetchBlob(
      'api/admin/support/tickets/t1/attachments/a1',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/proxy/api/admin/support/tickets/t1/attachments/a1',
      { cache: 'no-store', credentials: 'same-origin' },
    );
    expect(result.status).toBe(200);
    expect(result.blob).not.toBeNull();
    expect(result.blob?.type).toBe('image/png');
    expect(await result.blob?.text()).toBe('PNGBYTES');
  });

  it('drops leading slashes from the path, like proxyFetch', async () => {
    fetchMock.mockResolvedValueOnce(new Response('x', { status: 200 }));
    await proxyFetchBlob('//api/admin/support/tickets/t1/attachments/a1');
    expect(fetchMock.mock.calls[0][0]).toBe(
      '/proxy/api/admin/support/tickets/t1/attachments/a1',
    );
  });

  it('returns blob null on a refusal, so an error body is never rendered as an image', async () => {
    fetchMock.mockResolvedValueOnce(
      Response.json({ error: 'Not staff', code: 'NOT_STAFF' }, { status: 403 }),
    );
    await expect(
      proxyFetchBlob('api/admin/support/tickets/t1/attachments/a1'),
    ).resolves.toEqual({ status: 403, blob: null });
  });

  it('returns blob null when the body cannot be read', async () => {
    const unreadable = {
      ok: true,
      status: 200,
      blob: () => Promise.reject(new TypeError('body already read')),
    } as unknown as Response;
    fetchMock.mockResolvedValueOnce(unreadable);
    await expect(
      proxyFetchBlob('api/admin/support/tickets/t1/attachments/a1'),
    ).resolves.toEqual({ status: 200, blob: null });
  });

  it('rejects on a network failure, like fetch', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      proxyFetchBlob('api/admin/support/tickets/t1/attachments/a1'),
    ).rejects.toThrow('Failed to fetch');
  });
});
