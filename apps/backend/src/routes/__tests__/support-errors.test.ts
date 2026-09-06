/**
 * The support routers' refusal helper (support tickets A1, slice C.1; slice
 * plan decision 6, milestone S10). Pins the status per code, the one
 * envelope both renderers produce (`cause` for the app's `onError`, `res`
 * for Hono's default handler), a header set before the throw surviving in
 * the `res`, the mapping of the repository's and the attachment service's
 * errors, that a 5xx is logged with the correlation id and its `cause`
 * while the body carries the domain message only, and that anything else
 * passes through untouched.
 */

import { describe, it, expect, spyOn } from 'bun:test';
import { Hono, type Context } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import { correlationIdMiddleware } from '../../middleware/correlationId';
import { SupportRepositoryError } from '../../repositories/support.repository';
import { SupportAttachmentError } from '../../services/support-attachment.service';
import {
  notFound,
  refuse,
  refusing,
  supportRefusal,
  type SupportErrorCode,
} from '../support-errors';

const TICKET = '44444444-4444-4444-8444-444444444444';

/** Runs `work` inside a handler and returns what the bare router answered. */
async function answer(
  work: (c: Context) => Promise<Response>,
): Promise<Response> {
  const app = new Hono();
  app.get('/', (c) => work(c));
  return app.request('/');
}

describe('refuse', () => {
  const cases: Array<[SupportErrorCode, ContentfulStatusCode]> = [
    ['NOT_FOUND', 404],
    ['ATTACHMENT_INVALID', 400],
    ['ATTACHMENT_REJECTED', 400],
    ['TICKET_CLOSED', 409],
    ['CURSOR_INVALID', 400],
    ['STORAGE_UNAVAILABLE', 502],
    ['RATE_LIMITED', 429],
  ];

  for (const [code, status] of cases) {
    it(`${code} is ${status} with { error, code } in both the cause and the res`, async () => {
      let thrown: HTTPException | undefined;
      const res = await answer(async (c) => {
        thrown = refuse(c, code, `why ${code}`);
        throw thrown;
      });

      expect(res.status).toBe(status);
      expect(await res.json()).toEqual({ error: `why ${code}`, code });
      expect(thrown!.status).toBe(status);
      expect(thrown!.message).toBe(`why ${code}`);
      expect(thrown!.cause).toEqual({ code });
    });
  }

  it('carries `extra` in both renderings, and a header set on the context before the throw', async () => {
    let thrown: HTTPException | undefined;
    const res = await answer(async (c) => {
      c.header('Retry-After', '42');
      thrown = refuse(c, 'RATE_LIMITED', 'slow down', {
        retryAfterSeconds: 42,
      });
      throw thrown;
    });

    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('42');
    expect(await res.json()).toEqual({
      error: 'slow down',
      code: 'RATE_LIMITED',
      retryAfterSeconds: 42,
    });
    expect(thrown!.cause).toEqual({
      code: 'RATE_LIMITED',
      retryAfterSeconds: 42,
    });
  });

  it('notFound names the thing and never the check that missed', async () => {
    const res = await answer(async (c) => {
      throw notFound(c, 'Ticket');
    });

    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
  });
});

describe('supportRefusal and refusing', () => {
  it('maps a repository error to its code, with the ticket id when it carries one', async () => {
    const closed = await answer(async (c) => {
      throw supportRefusal(
        c,
        new SupportRepositoryError('TICKET_CLOSED', 'closed', TICKET),
      )!;
    });
    expect(closed.status).toBe(409);
    expect(await closed.json()).toEqual({
      error: 'closed',
      code: 'TICKET_CLOSED',
      ticketId: TICKET,
    });

    const cursor = await answer(async (c) => {
      throw supportRefusal(
        c,
        new SupportRepositoryError('CURSOR_INVALID', 'bad cursor'),
      )!;
    });
    expect(cursor.status).toBe(400);
    expect(await cursor.json()).toEqual({
      error: 'bad cursor',
      code: 'CURSOR_INVALID',
    });
  });

  it('maps an attachment-service error to its code', async () => {
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      const res = await answer(async (c) => {
        throw supportRefusal(
          c,
          new SupportAttachmentError('ATTACHMENT_REJECTED', 'not an image'),
        )!;
      });

      expect(res.status).toBe(400);
      expect(await res.json()).toEqual({
        error: 'not an image',
        code: 'ATTACHMENT_REJECTED',
      });
      // A 4xx is the caller's doing: nothing for the server log.
      expect(logged).not.toHaveBeenCalled();
    } finally {
      logged.mockRestore();
    }
  });

  it('logs a 5xx with the correlation id and the cause, and answers the domain message only', async () => {
    const driverError = new Error(
      'No such object: eb-bucket/support/11111111-1111-4111-8111-111111111111/x.png (sa@project.iam.gserviceaccount.com does not have storage.objects.get access)',
    );
    const logged = spyOn(console, 'error').mockImplementation(() => {});
    try {
      // The app's real correlation middleware: the id the caller sent is the
      // id the log line carries and the id the response header echoes, so
      // an operator can find the driver's error from `X-Correlation-Id`.
      const app = new Hono();
      app.use('*', correlationIdMiddleware);
      app.get('/api/support/tickets/t/attachments/a', (c) => {
        throw supportRefusal(
          c,
          new SupportAttachmentError(
            'STORAGE_UNAVAILABLE',
            'The image could not be read',
            { cause: driverError },
          ),
        )!;
      });
      const res = await app.request('/api/support/tickets/t/attachments/a', {
        headers: { 'x-correlation-id': 'corr-123' },
      });

      expect(res.status).toBe(502);
      expect(res.headers.get('x-correlation-id')).toBe('corr-123');
      const body = await res.text();
      expect(JSON.parse(body)).toEqual({
        error: 'The image could not be read',
        code: 'STORAGE_UNAVAILABLE',
      });
      expect(body).not.toContain('support/');
      expect(body).not.toContain('eb-bucket');
      expect(body).not.toContain('iam.gserviceaccount.com');

      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![0]).toBe(
        '[Support] STORAGE_UNAVAILABLE: The image could not be read',
      );
      expect(logged.mock.calls[0]![1]).toEqual({
        correlationId: 'corr-123',
        method: 'GET',
        path: '/api/support/tickets/t/attachments/a',
        cause: driverError,
      });
    } finally {
      logged.mockRestore();
    }
  });

  it('returns null for anything else, and refusing rethrows it unchanged', async () => {
    const plain = new Error('connection reset');
    let mapped: HTTPException | null | undefined;
    let rethrown: unknown;
    await answer(async (c) => {
      mapped = supportRefusal(c, plain);
      try {
        await refusing(c, () => Promise.reject(plain));
      } catch (error) {
        rethrown = error;
      }
      return c.text('ok');
    });

    expect(mapped).toBeNull();
    expect(rethrown).toBe(plain);
  });

  it('refusing returns the value of work that succeeds', async () => {
    const res = await answer(async (c) => {
      const value = await refusing(c, () => Promise.resolve(7));
      return c.json({ value });
    });

    expect(await res.json()).toEqual({ value: 7 });
  });

  it('refusing turns a domain error into its refusal', async () => {
    const res = await answer((c) =>
      refusing(c, () =>
        Promise.reject(
          new SupportRepositoryError('ATTACHMENT_INVALID', 'not yours'),
        ),
      ),
    );

    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'not yours',
      code: 'ATTACHMENT_INVALID',
    });
  });
});
