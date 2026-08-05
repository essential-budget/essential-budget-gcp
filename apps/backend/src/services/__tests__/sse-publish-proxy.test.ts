/**
 * The job-side half of remote SSE publishing.
 *
 * A job in the isolated project cannot reach Memorystore, so it asks the API
 * to publish. What matters here is that the switch is unambiguous (a URL with
 * no token is OFF, not half-configured) and that the token never leaks into
 * an error message.
 */
import { describe, expect, it, mock } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const {
  buildSsePublishProxyConfig,
  currentToken,
  isSsePublishProxyEnabled,
  publishViaProxy,
} = await import('../sse-publish-proxy');

const TOKEN = 'shared-token';
const URL = 'https://api.eb.app/internal/sse-publish';
const config = { url: URL, token: TOKEN };

const event = {
  eventType: 'notification-change',
  userId: 'firebase-uid-1',
} as never;

function okFetch() {
  return mock(
    async (_url: string, _init: RequestInit) =>
      new Response(JSON.stringify({ success: true })),
  );
}

describe('isSsePublishProxyEnabled', () => {
  it('is on only when BOTH halves are configured', () => {
    expect(isSsePublishProxyEnabled({ url: URL, token: TOKEN })).toBe(true);
    // Half-configured is OFF, not "try anyway": a job that proxies without a
    // token would be rejected 401 on every publish.
    expect(isSsePublishProxyEnabled({ url: URL, token: undefined })).toBe(
      false,
    );
    expect(isSsePublishProxyEnabled({ url: undefined, token: TOKEN })).toBe(
      false,
    );
    expect(isSsePublishProxyEnabled({ url: undefined, token: undefined })).toBe(
      false,
    );
  });

  it('sends the CURRENT token during a rotation, which is the first entry', () => {
    // The secret carries "incoming,outgoing" mid-rotation. A publisher always
    // sends the incoming value; the trailing one exists for callers that have
    // not restarted yet.
    expect(currentToken('new-token,old-token')).toBe('new-token');
    expect(currentToken(' new-token , old-token ')).toBe('new-token');
    expect(currentToken('solo')).toBe('solo');
  });

  it('treats an empty or separator-only value as no token', () => {
    expect(currentToken(undefined)).toBeUndefined();
    expect(currentToken('')).toBeUndefined();
    expect(currentToken('  ')).toBeUndefined();
    expect(currentToken(',old')).toBeUndefined();
  });

  it('reads both halves from the environment', () => {
    expect(
      buildSsePublishProxyConfig({
        SSE_PUBLISH_URL: URL,
        SSE_PUBLISH_TOKEN: TOKEN,
      }),
    ).toEqual({ url: URL, token: TOKEN });
    // Mid-rotation the env holds a list; the config carries only the current.
    expect(
      buildSsePublishProxyConfig({
        SSE_PUBLISH_URL: URL,
        SSE_PUBLISH_TOKEN: `${TOKEN},older`,
      }),
    ).toEqual({ url: URL, token: TOKEN });
  });
});

describe('publishViaProxy', () => {
  it('posts the channel and event with the shared-secret header', async () => {
    const fetchImpl = okFetch();
    await publishViaProxy('data-changes', event, config, fetchImpl as never);

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(URL);
    expect(init.method).toBe('POST');
    // A dedicated header, never Authorization: this is a service secret and
    // must not be mistaken for a user bearer token by middleware or scrubbers.
    expect((init.headers as Record<string, string>)['X-Sse-Publish-Auth']).toBe(
      TOKEN,
    );
    expect(JSON.parse(init.body as string)).toEqual({
      channel: 'data-changes',
      event,
    });
  });

  it('throws when the proxy is not configured', async () => {
    await expect(
      publishViaProxy('data-changes', event, { url: URL, token: undefined }),
    ).rejects.toThrow('not configured');
  });

  it('throws on a rejected publish, without echoing the token', async () => {
    const fetchImpl = mock(
      async (_url: string, _init: RequestInit) =>
        new Response('nope', { status: 401 }),
    );
    let message = '';
    try {
      await publishViaProxy('data-changes', event, config, fetchImpl as never);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('401');
    expect(message).not.toContain(TOKEN);
  });

  it('bounds the error body it repeats', async () => {
    const fetchImpl = mock(
      async (_url: string, _init: RequestInit) =>
        new Response('x'.repeat(5000), { status: 500 }),
    );
    let message = '';
    try {
      await publishViaProxy('data-changes', event, config, fetchImpl as never);
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message.length).toBeLessThan(400);
  });
});
