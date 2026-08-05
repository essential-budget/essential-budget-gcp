/**
 * POST /internal/sse-publish.
 *
 * This is the one thing a scheduled job cannot do for itself: Memorystore is
 * on a private range inside the API project's VPC, unreachable from the jobs
 * project. A shared token that could publish arbitrary events would let a
 * holder push fabricated notifications to any user, so these tests pin the
 * controls, not just the happy path.
 */
import {
  describe,
  expect,
  it,
  mock,
  beforeEach,
  afterAll,
  spyOn,
} from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.NODE_ENV ||= 'test';

const TOKEN = 'a'.repeat(64);
const WRONG = 'b'.repeat(64);

const publish = mock(
  async (_channel: string, _event: Record<string, unknown>) => undefined,
);

// redisService is a singleton OBJECT: spyOn patches the one instance every
// importer holds, in any load order; the module itself is never mocked
// (a naked replacement here gutted the singleton for later files, D-035).
import { redisService } from '../../services/redis';
const publishSpy = spyOn(redisService, 'publish').mockImplementation(
  publish as unknown as typeof redisService.publish,
);
afterAll(() => {
  publishSpy.mockRestore();
});

const { default: internalRoutes, parseAcceptedTokens } = await import(
  '../internal.routes'
);

const app = new Hono();
app.route('/internal', internalRoutes);

const validEvent = {
  eventType: 'notification-change',
  userId: 'firebase-uid-1',
  operation: 'create',
  entityType: 'notification',
  data: { id: 'n-1' },
};

/** `null` means "send no auth header at all"; undefined would hit the default. */
function post(body: unknown, token: string | null = TOKEN) {
  return app.request('/internal/sse-publish', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { 'X-Sse-Publish-Auth': token } : {}),
    },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

beforeEach(() => {
  publish.mockClear();
  process.env.SSE_PUBLISH_TOKEN = TOKEN;
});

describe('authentication', () => {
  it('publishes with the right token', async () => {
    const res = await post({ channel: 'data-changes', event: validEvent });

    expect(res.status).toBe(200);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(publish.mock.calls[0][0]).toBe('data-changes');
  });

  it('rejects a wrong token', async () => {
    const res = await post(
      { channel: 'data-changes', event: validEvent },
      WRONG,
    );
    expect(res.status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects a missing token', async () => {
    const res = await post(
      { channel: 'data-changes', event: validEvent },
      null,
    );
    expect(res.status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects a token of the wrong length without comparing', async () => {
    const res = await post({ channel: 'data-changes', event: validEvent }, 'a');
    expect(res.status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it('FAILS CLOSED when the server has no token configured', async () => {
    // An unset token must never mean "no auth required".
    delete process.env.SSE_PUBLISH_TOKEN;
    const res = await post({ channel: 'data-changes', event: validEvent });
    expect(res.status).toBe(500);
    expect(publish).not.toHaveBeenCalled();
  });
});

describe('rotation: the API accepts the outgoing token too', () => {
  const NEXT = 'c'.repeat(64);

  it('accepts BOTH values while the secret holds a list', async () => {
    // Incoming value leads, outgoing trails. The API is deployed with both so
    // there is no window where a job that has not run yet is rejected.
    process.env.SSE_PUBLISH_TOKEN = `${NEXT},${TOKEN}`;

    expect(
      (await post({ channel: 'data-changes', event: validEvent }, NEXT)).status,
    ).toBe(200);
    expect(
      (await post({ channel: 'data-changes', event: validEvent }, TOKEN))
        .status,
    ).toBe(200);
    expect(publish).toHaveBeenCalledTimes(2);
  });

  it('rejects a token once it is dropped from the list', async () => {
    // The end of a rotation: the outgoing value stops working.
    process.env.SSE_PUBLISH_TOKEN = NEXT;
    const res = await post(
      { channel: 'data-changes', event: validEvent },
      TOKEN,
    );
    expect(res.status).toBe(401);
    expect(publish).not.toHaveBeenCalled();
  });

  it('tolerates whitespace around the entries', async () => {
    process.env.SSE_PUBLISH_TOKEN = ` ${NEXT} , ${TOKEN} `;
    expect(
      (await post({ channel: 'data-changes', event: validEvent }, TOKEN))
        .status,
    ).toBe(200);
  });

  it('fails closed on a list that is only separators or blanks', async () => {
    // ',,' must not parse as "one empty accepted token", which an empty
    // header would then match.
    process.env.SSE_PUBLISH_TOKEN = ' , , ';
    const res = await post({ channel: 'data-changes', event: validEvent }, '');
    expect(res.status).toBe(500);
    expect(publish).not.toHaveBeenCalled();
  });

  it('parseAcceptedTokens drops blanks and trims', () => {
    expect(parseAcceptedTokens(undefined)).toEqual([]);
    expect(parseAcceptedTokens('')).toEqual([]);
    expect(parseAcceptedTokens('   ')).toEqual([]);
    expect(parseAcceptedTokens(',,')).toEqual([]);
    expect(parseAcceptedTokens(' a , b ')).toEqual(['a', 'b']);
    expect(parseAcceptedTokens('solo')).toEqual(['solo']);
  });
});

describe('what a token holder can publish', () => {
  it('pins the channel: no other channel is reachable', async () => {
    const res = await post({ channel: 'admin-secrets', event: validEvent });
    expect(res.status).toBe(400);
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects an event that is not shaped like a routable event', async () => {
    const res = await post({
      channel: 'data-changes',
      event: { arbitrary: 'payload' },
    });
    expect(res.status).toBe(400);
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects an oversized body', async () => {
    const res = await post({
      channel: 'data-changes',
      event: { ...validEvent, data: { blob: 'x'.repeat(70_000) } },
    });
    expect(res.status).toBe(413);
    expect(publish).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON', async () => {
    const res = await post('{not json');
    expect(res.status).toBe(400);
    expect(publish).not.toHaveBeenCalled();
  });

  it('carries the event through unchanged when it is valid', async () => {
    await post({ channel: 'data-changes', event: validEvent });
    expect(publish.mock.calls[0][1]).toMatchObject({
      eventType: 'notification-change',
      userId: 'firebase-uid-1',
    });
  });
});

describe('failure handling', () => {
  it('500s without leaking the underlying error', async () => {
    publish.mockImplementationOnce(() => {
      throw new Error('redis connection refused');
    });
    const res = await post({ channel: 'data-changes', event: validEvent });

    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string };
    expect(body.error).toBe('Failed to publish');
    expect(body.error).not.toContain('redis');
  });
});
