/**
 * In-process HTTP tests for `/api/support` (support tickets A1, slice C.1;
 * spec §7, §9; milestone R6 to R11, R14, R15). No server, no database, no
 * Redis, no Firebase, no `mock.module`: the handlers are registered on a
 * router whose auth is a stub that sets `pgUserId`, with the collaborators
 * of `SupportRouteDeps` faked, so what is asserted is the wiring the
 * DB-direct repository test and the HTTP integration suite do not isolate:
 *
 *   - each route's status codes and envelopes, per slice plan decision 6;
 *   - the beta gate (support modal A2, R2, S8): `deps.gate` runs on EVERY
 *     route before its limit, validator and handler, a refusing gate makes
 *     no call past it, and the real gate is `requireBetaFeature('support')`
 *     (proven through its injectable lookup);
 *   - the chain order: the limit runs before validation, validation before
 *     any repository call, and a refusal makes no call past it;
 *   - what reaches the repository: `pgUserId` (never the Firebase uid), the
 *     server-built capsule (headers included, degraded fields recorded), an
 *     absent name or attachment list normalised;
 *   - the after-commit emails: the team address and the idempotency keys,
 *     a throwing `sendEmail` still a 201 with an `ok: false` event;
 *   - the attachment stream: the row's mime, the bytes, private caching, and
 *     no path anywhere in an upload response or a 502 body (S7: a storage
 *     fault is the fixed message to the caller and the driver's error, path
 *     and all, in the server log).
 *
 * `admin-support.routes.test.ts` pins the real router's chain (`requireAuth`
 * first, by identity, in a clean import graph); this file adds that the real
 * router registers exactly these seven routes behind that one chain entry
 * and that `REAL_SUPPORT_ROUTE_DEPS` builds the real collaborators.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';
import { mkdtemp, readFile, rm, writeFile, mkdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join, dirname } from 'path';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type {
  SupportAttachment,
  SupportContext,
  SupportTicket,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';
import type { EmailMessage } from '../../services/email.service';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import {
  SupportRepository,
  SupportRepositoryError,
  type EmailSentEventData,
  type UserMessageResult,
} from '../../repositories/support.repository';
import { REAL_STORAGE_DEPS } from '../../services/object-storage.service';
import {
  STORAGE_FAULT_MESSAGES,
  SupportAttachmentError,
  type SupportAttachmentDeps,
} from '../../services/support-attachment.service';
import type { SupportContextDeps } from '../../services/support-context.service';
import type { SupportNotifyDeps } from '../../services/support-notify.service';
import type { User } from '../../types/frontend-types';
import { createErrorHandler } from '../../middleware/error-handler';
import { checkRateLimit, RATE_LIMITS } from '../../utils/rate-limiter';
import supportApp, {
  createSupportGate,
  REAL_SUPPORT_ROUTE_DEPS,
  registerSupportRoutes,
  SUPPORT_BETA_FEATURE,
  supportRateLimitKey,
  type SupportEnv,
  type SupportRouteDeps,
} from '../support.routes';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const FIREBASE_UID = 'fb-uid-support-routes';
const TICKET = '44444444-4444-4444-8444-444444444444';
const MESSAGE = '55555555-5555-4555-8555-555555555555';
const ATT_1 = '66666666-6666-4666-8666-666666666666';
const ATT_2 = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-09-05T12:00:00.000Z');
const TEAM = 'desk@example.com';

const context: SupportContext = {
  appVersion: '1.9.1187',
  platform: 'web',
  route: '/budgets',
  userAgent: 'UnitTest/1.0',
  locale: 'fr-CA',
  timezone: null,
  isPremium: false,
  tier: 'free',
  accountAgeDays: 3,
  lastLoginAt: null,
  plaidLinked: false,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: 1,
  receiptCount: 0,
  recentErrors: [],
  _degraded: [],
};

const ticket: SupportTicket = {
  id: TICKET,
  category: 'bug',
  status: 'open',
  subject: 'The chart is blank',
  providedName: 'Casey',
  source: 'modal',
  context,
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
};

const attachment = (id: string, mime = 'image/png'): SupportAttachment => ({
  id,
  ticketId: TICKET,
  messageId: MESSAGE,
  mime: mime as SupportAttachment['mime'],
  sizeBytes: 120,
  createdAt: NOW.toISOString(),
});

const thread: TicketWithThread = {
  ticket,
  messages: [
    {
      id: MESSAGE,
      ticketId: TICKET,
      authorRole: 'user',
      body: 'The chart is blank',
      createdAt: NOW.toISOString(),
    },
  ],
  attachments: [attachment(ATT_1)],
};

const reply: UserMessageResult = {
  message: {
    id: MESSAGE,
    ticketId: TICKET,
    authorRole: 'user',
    body: 'still broken',
    createdAt: NOW.toISOString(),
  },
  attachments: [],
  status: 'open',
  ticket: {
    id: TICKET,
    category: 'bug',
    subject: 'The chart is blank',
    providedName: 'Casey',
  },
};

const createBody = {
  category: 'bug',
  message: 'The chart is blank',
  providedName: 'Casey',
  route: '/budgets',
  appVersion: '1.9.1187',
  platform: 'web',
  attachmentIds: [ATT_1],
};

/** Real-looking headers followed by padding, long enough for the 100-char base64 floor. */
function withHeader(header: number[], length = 120): Buffer {
  const bytes = Buffer.alloc(length, 0x41);
  Buffer.from(header).copy(bytes);
  return bytes;
}
const PNG = withHeader([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

// ---------------------------------------------------------------------------
// Fakes
// ---------------------------------------------------------------------------

type FoundAttachment = {
  attachment: SupportAttachment;
  gcsPath: string;
} | null;

function fakeRepository() {
  return {
    createTicket: mock(async (): Promise<TicketWithThread> => thread),
    listOwn: mock(async (): Promise<SupportTicket[]> => [ticket]),
    findOwnWithThread: mock(
      async (): Promise<TicketWithThread | null> => thread,
    ),
    addUserMessage: mock(async (): Promise<UserMessageResult | null> => reply),
    latestProvidedName: mock(async (): Promise<string | null> => 'Casey'),
    createStagedAttachment: mock(
      async (
        _pgUserId: string,
        input: { id: string; mime: string; sizeBytes: number },
      ): Promise<SupportAttachment> => ({
        ...attachment(input.id, input.mime),
        ticketId: null,
        messageId: null,
        sizeBytes: input.sizeBytes,
      }),
    ),
    deleteStagedAttachment: mock(async (): Promise<boolean> => true),
    findOwnAttachment: mock(
      async (): Promise<FoundAttachment> => ({
        attachment: attachment(ATT_1, 'image/webp'),
        gcsPath: `support/${PG_USER}/${ATT_1}.webp`,
      }),
    ),
  };
}
type FakeRepository = ReturnType<typeof fakeRepository>;

function fakeContextDeps(
  overrides: Partial<SupportContextDeps> = {},
): SupportContextDeps {
  return {
    subscriptionStatus: async () => ({ isPremium: false, tier: 'free' }),
    userFacts: async () => ({
      createdAt: new Date('2026-09-02T12:00:00.000Z'),
      lastLogin: null,
    }),
    plaidFacts: async () => ({
      linked: false,
      lastSyncAt: null,
      lastSyncStatus: null,
    }),
    budgetCount: async () => 1,
    receiptCount: async () => 0,
    recentErrors: async () => [],
    now: () => NOW,
    ...overrides,
  };
}

interface Outbox {
  sent: EmailMessage[];
  events: Array<{
    ticketId: string;
    actorUserId: string | null;
    data: EmailSentEventData;
  }>;
}

function fakeNotifyDeps(
  outbox: Outbox,
  overrides: Partial<SupportNotifyDeps> = {},
): SupportNotifyDeps {
  return {
    sendEmail: async (message) => {
      outbox.sent.push(message);
      return { id: `resend-${outbox.sent.length}` };
    },
    teamEmail: () => TEAM,
    recordEvent: async (ticketId, actorUserId, data) => {
      outbox.events.push({ ticketId, actorUserId, data });
    },
    log: { warn: () => {}, error: () => {} },
    ...overrides,
  };
}

let storageDir: string;
const limitCalls: Array<{ key: string; max: number }> = [];
/** Every gate pass, in order with the limit and repository calls (`trace`). */
const trace: string[] = [];

interface Harness {
  app: Hono<SupportEnv>;
  repo: FakeRepository;
  outbox: Outbox;
  factories: { context: number; notify: number };
}

/** A passing gate that records itself on the trace with the request's path. */
const passingGate: SupportRouteDeps['gate'] = async (c, next) => {
  trace.push(`gate ${c.req.method} ${c.req.path}`);
  await next();
};

function harness(
  overrides: Partial<SupportRouteDeps> = {},
  pgUser: Partial<User> = {},
): Harness {
  const repo = fakeRepository();
  const outbox: Outbox = { sent: [], events: [] };
  const factories = { context: 0, notify: 0 };
  const deps: SupportRouteDeps = {
    gate: passingGate,
    repository: () => {
      trace.push('repository');
      return repo as unknown as SupportRepository;
    },
    contextDeps: () => {
      factories.context++;
      return fakeContextDeps();
    },
    attachmentDeps: (repository): SupportAttachmentDeps => ({
      repository,
      storage: {
        getBucket: () => Promise.reject(new Error('no bucket in unit tests')),
        storageDir: () => storageDir,
      },
      newId: () => ATT_2,
    }),
    notifyDeps: () => {
      factories.notify++;
      return fakeNotifyDeps(outbox);
    },
    checkRateLimit: async (key, config) => {
      trace.push('limit');
      limitCalls.push({ key, max: config.maxRequests });
      return { allowed: true, remaining: 1, resetInSeconds: 60 };
    },
    loadAttachment: async () => Buffer.from('webp-bytes'),
    ...overrides,
  };
  const app = new Hono<SupportEnv>();
  // The real root renderer (index.ts installs the same factory), so a thrown
  // refusal reads here exactly as it does on the running server.
  app.onError(createErrorHandler([]));
  app.use('*', async (c, next) => {
    c.set('user', { uid: FIREBASE_UID } as DecodedIdToken);
    c.set('pgUserId', PG_USER);
    c.set('pgUser', { id: PG_USER, ...pgUser } as unknown as User);
    await next();
  });
  registerSupportRoutes(app, deps);
  return { app, repo, outbox, factories };
}

const exhausted: SupportRouteDeps['checkRateLimit'] = async () => ({
  allowed: false,
  remaining: 0,
  resetInSeconds: 321,
});

function post(app: Hono<SupportEnv>, path: string, body: unknown) {
  return app.request(path, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'UnitTest/1.0',
      'Accept-Language': 'fr-CA,fr;q=0.9',
    },
    body: JSON.stringify(body),
  });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

beforeEach(async () => {
  limitCalls.length = 0;
  trace.length = 0;
  storageDir = await mkdtemp(join(tmpdir(), 'support-routes-'));
});

// ---------------------------------------------------------------------------
// The beta gate (A2, R2, S8)
// ---------------------------------------------------------------------------

/** One request per route, with ids that need no fixture. */
function everyRoute(
  app: Hono<SupportEnv>,
): Array<Response | Promise<Response>> {
  return [
    post(app, '/tickets', createBody),
    app.request('/tickets'),
    app.request(`/tickets/${TICKET}`),
    post(app, `/tickets/${TICKET}/messages`, { body: 'still broken' }),
    post(app, '/attachments', {
      imageBase64: PNG.toString('base64'),
      mimeType: 'image/png',
    }),
    app.request(`/tickets/${TICKET}/attachments/${ATT_1}`),
    app.request('/profile'),
  ];
}

describe('the beta gate (R2, S8)', () => {
  it('runs from the deps on every one of the seven routes, before the limit, the validator and any repository call', async () => {
    const h = harness();

    const responses = await Promise.all(everyRoute(h.app));

    expect(responses.map((r) => r.status)).toEqual([
      201, 200, 200, 201, 201, 200, 200,
    ]);
    const gatePasses = trace.filter((entry) => entry.startsWith('gate '));
    expect(gatePasses.sort()).toEqual(
      [
        'gate POST /tickets',
        'gate GET /tickets',
        `gate GET /tickets/${TICKET}`,
        `gate POST /tickets/${TICKET}/messages`,
        'gate POST /attachments',
        `gate GET /tickets/${TICKET}/attachments/${ATT_1}`,
        'gate GET /profile',
      ].sort(),
    );
    // On the routes with a limit the gate precedes it; on every route it
    // precedes the repository. Proven per request rather than over the
    // interleaved trace: each request runs alone here.
    trace.length = 0;
    await post(h.app, '/tickets', createBody);
    expect(trace.slice(0, 3)).toEqual([
      'gate POST /tickets',
      'limit',
      'repository',
    ]);
    trace.length = 0;
    await h.app.request('/profile');
    expect(trace).toEqual(['gate GET /profile', 'repository']);
  });

  it('a refusing gate answers on every route with no limit check, no validation and no repository call', async () => {
    const h = harness({
      gate: async (c) => {
        trace.push('gate refused');
        return c.json(
          {
            error: 'Feature not available',
            code: 'AUTH_ERROR',
            message: 'Feature not available',
          },
          403,
        );
      },
    });

    const responses = await Promise.all(everyRoute(h.app));

    expect(responses.map((r) => r.status)).toEqual([
      403, 403, 403, 403, 403, 403, 403,
    ]);
    expect(await json(responses[0]!)).toEqual({
      error: 'Feature not available',
      code: 'AUTH_ERROR',
      message: 'Feature not available',
    });
    expect(trace.filter((e) => e !== 'gate refused')).toEqual([]);
    expect(limitCalls).toEqual([]);
    expect(h.repo.createTicket).not.toHaveBeenCalled();
    expect(h.repo.listOwn).not.toHaveBeenCalled();
    expect(h.repo.findOwnWithThread).not.toHaveBeenCalled();
    expect(h.repo.addUserMessage).not.toHaveBeenCalled();
    expect(h.repo.createStagedAttachment).not.toHaveBeenCalled();
    expect(h.repo.findOwnAttachment).not.toHaveBeenCalled();
    expect(h.repo.latestProvidedName).not.toHaveBeenCalled();
    // A body the validator would refuse is never read: the gate answers first.
    const invalid = await post(h.app, '/tickets', { nope: true });
    expect(invalid.status).toBe(403);
  });

  it('the real gate is requireBetaFeature over the "support" flag: 403 Feature not available without it, through with it, keyed by the pg user', async () => {
    const lookups: string[] = [];
    let flags: string[] = [];
    const gate = createSupportGate(async (pgUserId) => {
      lookups.push(pgUserId);
      return [{ beta_features: flags }];
    });
    const h = harness({ gate });

    const without = await h.app.request('/profile');
    // The gate throws HTTPException(403) with the envelope in its `cause`;
    // the root `onError` (installed on this harness) renders it as JSON.
    // Same assertion against the running server: integration-tests/
    // support-user-api.test.ts.
    expect(without.status).toBe(403);
    expect(without.headers.get('content-type')).toContain('application/json');
    expect(await json(without)).toEqual({
      error: 'Feature not available',
      code: 'AUTH_ERROR',
      message: 'Feature not available',
    });
    expect(h.repo.latestProvidedName).not.toHaveBeenCalled();

    flags = ['other-flag'];
    expect((await h.app.request('/profile')).status).toBe(403);

    flags = [SUPPORT_BETA_FEATURE];
    const withFlag = await h.app.request('/profile');
    expect(withFlag.status).toBe(200);
    expect(await json(withFlag)).toEqual({ providedName: 'Casey' });
    expect(SUPPORT_BETA_FEATURE).toBe('support');
    expect(lookups).toEqual([PG_USER, PG_USER, PG_USER]);
  });
});

afterAll(async () => {
  await rm(storageDir, { recursive: true, force: true });
});

// ---------------------------------------------------------------------------
// POST /tickets
// ---------------------------------------------------------------------------

describe('POST /tickets (R7, R9, R14, R15)', () => {
  it('answers 201 { ticket, messages, attachments } and writes through the repository as the pg user', async () => {
    const h = harness();

    const res = await post(h.app, '/tickets', createBody);

    expect(res.status).toBe(201);
    expect(await json(res)).toEqual(
      thread as unknown as Record<string, unknown>,
    );
    expect(h.repo.createTicket).toHaveBeenCalledTimes(1);
    const [pgUserId, input] = h.repo.createTicket.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(pgUserId).toBe(PG_USER);
    expect(input).toMatchObject({
      category: 'bug',
      message: 'The chart is blank',
      providedName: 'Casey',
      attachmentIds: [ATT_1],
    });
  });

  it('builds the capsule on the server: the body half, the headers, the lookups, nothing degraded', async () => {
    const h = harness();

    await post(h.app, '/tickets', createBody);

    const [, input] = h.repo.createTicket.mock.calls[0] as unknown as [
      string,
      { context: SupportContext },
    ];
    expect(input.context).toEqual(context);
    // `locale` came from Accept-Language because the body carried none.
    expect(input.context.locale).toBe('fr-CA');
    expect(input.context.userAgent).toBe('UnitTest/1.0');
  });

  it('a failing lookup degrades its fields and the ticket still saves (R9)', async () => {
    const h = harness({
      contextDeps: () =>
        fakeContextDeps({
          subscriptionStatus: () => Promise.reject(new Error('billing down')),
        }),
    });

    const res = await post(h.app, '/tickets', createBody);

    expect(res.status).toBe(201);
    const [, input] = h.repo.createTicket.mock.calls[0] as unknown as [
      string,
      { context: SupportContext },
    ];
    expect(input.context.isPremium).toBeNull();
    expect(input.context.tier).toBeNull();
    expect(input.context._degraded).toEqual(['isPremium', 'tier']);
  });

  it('emails the team after the commit with the created key, and records the event', async () => {
    const h = harness();

    await post(h.app, '/tickets', createBody);

    expect(h.outbox.sent).toHaveLength(1);
    expect(h.outbox.sent[0]).toMatchObject({
      to: TEAM,
      subject: `[EB Desk] #${TICKET.slice(0, 8)} bug: The chart is blank`,
      idempotencyKey: `support:ticket:${TICKET}:created`,
    });
    expect(h.outbox.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: PG_USER,
        data: {
          emailId: 'resend-1',
          idempotencyKey: `support:ticket:${TICKET}:created`,
          ok: true,
        },
      },
    ]);
  });

  it('a throwing sendEmail is still a 201, with an ok: false event (R14)', async () => {
    const outbox: Outbox = { sent: [], events: [] };
    const h = harness({
      notifyDeps: () =>
        fakeNotifyDeps(outbox, {
          sendEmail: () => Promise.reject(new Error('Email is not configured')),
        }),
    });

    const res = await post(h.app, '/tickets', createBody);

    expect(res.status).toBe(201);
    expect(outbox.events).toHaveLength(1);
    expect(outbox.events[0]!.data).toEqual({
      emailId: null,
      idempotencyKey: `support:ticket:${TICKET}:created`,
      ok: false,
      error: 'Email is not configured',
    });
  });

  it('normalises an absent or empty name to null and an absent attachment list to []', async () => {
    const h = harness();

    await post(h.app, '/tickets', {
      category: 'question',
      message: 'How do I export?',
      providedName: '   ',
      appVersion: '1.9.1187',
      platform: 'ios',
    });

    const [, input] = h.repo.createTicket.mock.calls[0] as unknown as [
      string,
      Record<string, unknown>,
    ];
    expect(input.providedName).toBeNull();
    expect(input.attachmentIds).toEqual([]);
  });

  it('a body with a field the user may not set is 400 Invalid input before any lookup or write', async () => {
    const h = harness();

    const res = await post(h.app, '/tickets', {
      ...createBody,
      status: 'solved',
    });

    expect(res.status).toBe(400);
    expect((await json(res)).error).toBe('Invalid input');
    expect(h.factories.context).toBe(0);
    expect(h.repo.createTicket).not.toHaveBeenCalled();
    expect(h.outbox.sent).toEqual([]);
  });

  it('an attachment id that is not the caller’s is 400 ATTACHMENT_INVALID and no email is sent', async () => {
    const h = harness();
    h.repo.createTicket.mockImplementationOnce(() =>
      Promise.reject(
        new SupportRepositoryError('ATTACHMENT_INVALID', 'not yours'),
      ),
    );

    const res = await post(h.app, '/tickets', createBody);

    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({
      error: 'not yours',
      code: 'ATTACHMENT_INVALID',
    });
    expect(h.factories.notify).toBe(0);
  });

  it('checks SUPPORT_TICKET_CREATE under the caller’s own key', async () => {
    const h = harness();

    await post(h.app, '/tickets', createBody);

    expect(limitCalls).toEqual([
      {
        key: supportRateLimitKey('ticket', PG_USER),
        max: RATE_LIMITS.SUPPORT_TICKET_CREATE.maxRequests,
      },
    ]);
    expect(limitCalls[0]!.key).toBe(`support:ticket:${PG_USER}`);
    expect(limitCalls[0]!.key).not.toContain(FIREBASE_UID);
  });

  it('an exhausted limit is 429 RATE_LIMITED with Retry-After, before validation and before any write', async () => {
    const h = harness({ checkRateLimit: exhausted });

    // The body is invalid on purpose: the limit answers first (the plan's chain order).
    const res = await post(h.app, '/tickets', { nonsense: true });

    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('321');
    expect(await json(res)).toEqual({
      error: 'Too many requests; try again in 321 seconds',
      code: 'RATE_LIMITED',
      retryAfterSeconds: 321,
    });
    expect(h.factories.context).toBe(0);
    expect(h.repo.createTicket).not.toHaveBeenCalled();
  });

  it('an unexpected repository failure is the catch-all 500, not a refusal', async () => {
    const h = harness();
    h.repo.createTicket.mockImplementationOnce(() =>
      Promise.reject(new Error('connection reset')),
    );

    const res = await post(h.app, '/tickets', createBody);

    expect(res.status).toBe(500);
  });
});

// ---------------------------------------------------------------------------
// GET /tickets, GET /tickets/:id, GET /profile
// ---------------------------------------------------------------------------

describe('GET /tickets, GET /tickets/:id, GET /profile (R11)', () => {
  it('GET /tickets answers { tickets } for the pg user', async () => {
    const h = harness();

    const res = await h.app.request('/tickets');

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ tickets: [ticket] });
    expect(h.repo.listOwn).toHaveBeenCalledWith(PG_USER);
  });

  it('GET /tickets/:id answers the thread the repository returned', async () => {
    const h = harness();

    const res = await h.app.request(`/tickets/${TICKET}`);

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual(
      thread as unknown as Record<string, unknown>,
    );
    expect(h.repo.findOwnWithThread).toHaveBeenCalledWith(PG_USER, TICKET);
  });

  it('GET /tickets/:id is 404 NOT_FOUND when the ticket is not the caller’s', async () => {
    const h = harness();
    h.repo.findOwnWithThread.mockImplementationOnce(() =>
      Promise.resolve(null),
    );

    const res = await h.app.request(`/tickets/${TICKET}`);

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
  });

  it('GET /tickets/:id with an id that is not a uuid is 404 without a repository call', async () => {
    const h = harness();

    const res = await h.app.request('/tickets/not-a-uuid');

    expect(res.status).toBe(404);
    expect(h.repo.findOwnWithThread).not.toHaveBeenCalled();
  });

  it('GET /profile answers { providedName } from the latest name, null when none', async () => {
    const h = harness();

    expect(await json(await h.app.request('/profile'))).toEqual({
      providedName: 'Casey',
    });
    expect(h.repo.latestProvidedName).toHaveBeenCalledWith(PG_USER);

    h.repo.latestProvidedName.mockImplementationOnce(() =>
      Promise.resolve(null),
    );
    expect(await json(await h.app.request('/profile'))).toEqual({
      providedName: null,
    });
  });
});

// ---------------------------------------------------------------------------
// POST /tickets/:id/messages
// ---------------------------------------------------------------------------

describe('POST /tickets/:id/messages (R8, R14, R15)', () => {
  const path = `/tickets/${TICKET}/messages`;

  it('answers 201 { message, attachments, status } and emails the team with the message key', async () => {
    const h = harness();

    const res = await post(h.app, path, {
      body: 'still broken',
      attachmentIds: [ATT_1],
    });

    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({
      message: reply.message,
      attachments: [],
      status: 'open',
    });
    expect(h.repo.addUserMessage).toHaveBeenCalledWith(PG_USER, TICKET, {
      body: 'still broken',
      attachmentIds: [ATT_1],
    });
    expect(h.outbox.sent).toHaveLength(1);
    expect(h.outbox.sent[0]).toMatchObject({
      to: TEAM,
      subject: `[EB Desk] #${TICKET.slice(0, 8)} bug: The chart is blank`,
      idempotencyKey: `support:message:${MESSAGE}`,
    });
    expect(h.outbox.events[0]!.data.idempotencyKey).toBe(
      `support:message:${MESSAGE}`,
    );
  });

  it('an absent attachment list reaches the repository as []', async () => {
    const h = harness();

    await post(h.app, path, { body: 'still broken' });

    expect(h.repo.addUserMessage).toHaveBeenCalledWith(PG_USER, TICKET, {
      body: 'still broken',
      attachmentIds: [],
    });
  });

  it('is 404 NOT_FOUND when the ticket is not the caller’s, and emails nobody', async () => {
    const h = harness();
    h.repo.addUserMessage.mockImplementationOnce(() => Promise.resolve(null));

    const res = await post(h.app, path, { body: 'still broken' });

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
    expect(h.outbox.sent).toEqual([]);
  });

  it('is 404 for an id that is not a uuid, without a repository call', async () => {
    const h = harness();

    const res = await post(h.app, '/tickets/nope/messages', { body: 'x' });

    expect(res.status).toBe(404);
    expect(h.repo.addUserMessage).not.toHaveBeenCalled();
  });

  it('a closed ticket is 409 TICKET_CLOSED { ticketId } and emails nobody', async () => {
    const h = harness();
    h.repo.addUserMessage.mockImplementationOnce(() =>
      Promise.reject(
        new SupportRepositoryError(
          'TICKET_CLOSED',
          'This ticket is closed; open a new one and reference it',
          TICKET,
        ),
      ),
    );

    const res = await post(h.app, path, { body: 'still broken' });

    expect(res.status).toBe(409);
    expect(await json(res)).toEqual({
      error: 'This ticket is closed; open a new one and reference it',
      code: 'TICKET_CLOSED',
      ticketId: TICKET,
    });
    expect(h.factories.notify).toBe(0);
  });

  it('a foreign attachment id is 400 ATTACHMENT_INVALID', async () => {
    const h = harness();
    h.repo.addUserMessage.mockImplementationOnce(() =>
      Promise.reject(
        new SupportRepositoryError('ATTACHMENT_INVALID', 'not yours'),
      ),
    );

    const res = await post(h.app, path, { body: 'x', attachmentIds: [ATT_2] });

    expect(res.status).toBe(400);
    expect((await json(res)).code).toBe('ATTACHMENT_INVALID');
  });

  it('an empty body is 400 Invalid input before any repository call', async () => {
    const h = harness();

    const res = await post(h.app, path, { body: '   ' });

    expect(res.status).toBe(400);
    expect(h.repo.addUserMessage).not.toHaveBeenCalled();
  });

  it('checks SUPPORT_MESSAGE_CREATE under the message key and answers 429 when exhausted', async () => {
    const ok = harness();
    await post(ok.app, path, { body: 'x' });
    expect(limitCalls).toEqual([
      {
        key: `support:message:${PG_USER}`,
        max: RATE_LIMITS.SUPPORT_MESSAGE_CREATE.maxRequests,
      },
    ]);

    const h = harness({ checkRateLimit: exhausted });
    const res = await post(h.app, path, { body: 'x' });
    expect(res.status).toBe(429);
    expect(res.headers.get('Retry-After')).toBe('321');
    expect(h.repo.addUserMessage).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// POST /attachments, GET /tickets/:id/attachments/:aid
// ---------------------------------------------------------------------------

describe('POST /attachments (R10, S7, S8)', () => {
  const upload = {
    imageBase64: PNG.toString('base64'),
    mimeType: 'image/png',
  };

  it('answers 201 { attachmentId, mime, sizeBytes } with no path, and stores the bytes under the caller', async () => {
    const h = harness();

    const res = await post(h.app, '/attachments', upload);

    expect(res.status).toBe(201);
    const body = await json(res);
    expect(body).toEqual({
      attachmentId: ATT_2,
      mime: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(JSON.stringify(body)).not.toContain('support/');
    expect(h.repo.createStagedAttachment).toHaveBeenCalledWith(PG_USER, {
      id: ATT_2,
      gcsPath: `support/${PG_USER}/${ATT_2}.png`,
      mime: 'image/png',
      sizeBytes: PNG.length,
    });
    const stored = await readFile(
      join(storageDir, `support/${PG_USER}/${ATT_2}.png`),
    );
    expect(stored.equals(PNG)).toBe(true);
  });

  it('PNG bytes labelled image/jpeg are 400 ATTACHMENT_REJECTED with no row written', async () => {
    const h = harness();

    const res = await post(h.app, '/attachments', {
      ...upload,
      mimeType: 'image/jpeg',
    });

    expect(res.status).toBe(400);
    const body = await json(res);
    expect(body.code).toBe('ATTACHMENT_REJECTED');
    expect(body.error).toContain('image/png');
    expect(h.repo.createStagedAttachment).not.toHaveBeenCalled();
  });

  it('a storage failure is 502 STORAGE_UNAVAILABLE and the staged row is removed', async () => {
    const h = harness({
      attachmentDeps: (repository) => ({
        repository,
        storage: {
          getBucket: () => Promise.reject(new Error('bucket unreachable')),
          storageDir: () => null,
        },
        newId: () => ATT_2,
      }),
    });

    const res = await post(h.app, '/attachments', upload);

    expect(res.status).toBe(502);
    // The body is the fixed message: the driver's error stays server-side.
    expect(await json(res)).toEqual({
      error: STORAGE_FAULT_MESSAGES.store,
      code: 'STORAGE_UNAVAILABLE',
    });
    expect(h.repo.deleteStagedAttachment).toHaveBeenCalledWith(PG_USER, ATT_2);
  });

  it('a body that fails the schema is 400 Invalid input', async () => {
    const h = harness();

    const res = await post(h.app, '/attachments', {
      imageBase64: 'short',
      mimeType: 'image/png',
    });

    expect(res.status).toBe(400);
    expect(h.repo.createStagedAttachment).not.toHaveBeenCalled();
  });

  it('checks SUPPORT_ATTACHMENT_UPLOAD under the attachment key and answers 429 when exhausted', async () => {
    const ok = harness();
    await post(ok.app, '/attachments', upload);
    expect(limitCalls).toEqual([
      {
        key: `support:attachment:${PG_USER}`,
        max: RATE_LIMITS.SUPPORT_ATTACHMENT_UPLOAD.maxRequests,
      },
    ]);

    const h = harness({ checkRateLimit: exhausted });
    const res = await post(h.app, '/attachments', upload);
    expect(res.status).toBe(429);
    expect((await json(res)).code).toBe('RATE_LIMITED');
    expect(h.repo.createStagedAttachment).not.toHaveBeenCalled();
  });
});

describe('GET /tickets/:id/attachments/:aid (R10, S7)', () => {
  const path = `/tickets/${TICKET}/attachments/${ATT_1}`;

  it('streams the bytes with the row’s mime and private caching', async () => {
    const h = harness();

    const res = await h.app.request(path);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/webp');
    expect(res.headers.get('Content-Length')).toBe('10');
    expect(res.headers.get('Cache-Control')).toBe(
      'private, max-age=86400, immutable',
    );
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('webp-bytes');
    expect(h.repo.findOwnAttachment).toHaveBeenCalledWith(
      PG_USER,
      TICKET,
      ATT_1,
    );
  });

  it('is 404 NOT_FOUND when the attachment is not the caller’s, without touching storage', async () => {
    let loads = 0;
    const h = harness({
      loadAttachment: async () => {
        loads++;
        return Buffer.alloc(0);
      },
    });
    h.repo.findOwnAttachment.mockImplementationOnce(() =>
      Promise.resolve(null),
    );

    const res = await h.app.request(path);

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Attachment not found',
      code: 'NOT_FOUND',
    });
    expect(loads).toBe(0);
  });

  it('is 404 for a malformed attachment id, without a repository call', async () => {
    const h = harness();

    const res = await h.app.request(`/tickets/${TICKET}/attachments/nope`);

    expect(res.status).toBe(404);
    expect(h.repo.findOwnAttachment).not.toHaveBeenCalled();
  });

  it('is 502 STORAGE_UNAVAILABLE with the fixed message when the object cannot be read: the path never reaches the body', async () => {
    // What the real seam throws (`loadAttachment`): the fixed message, the
    // driver's ENOENT naming the absolute object path as the cause.
    const driverError = new Error(
      `ENOENT: no such file or directory, open '/srv/storage/support/${PG_USER}/${ATT_1}.png'`,
    );
    const h = harness({
      loadAttachment: () =>
        Promise.reject(
          new SupportAttachmentError(
            'STORAGE_UNAVAILABLE',
            STORAGE_FAULT_MESSAGES.read,
            { cause: driverError },
          ),
        ),
    });
    const logged = spyOn(console, 'error').mockImplementation(() => {});

    try {
      const res = await h.app.request(path);

      expect(res.status).toBe(502);
      const body = await json(res);
      expect(body).toEqual({
        error: STORAGE_FAULT_MESSAGES.read,
        code: 'STORAGE_UNAVAILABLE',
      });
      expect(JSON.stringify(body)).not.toContain('support/');
      expect(JSON.stringify(body)).not.toContain('ENOENT');
      // ... and the server log has it, under the request.
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![1]).toMatchObject({
        path,
        method: 'GET',
        cause: driverError,
      });
    } finally {
      logged.mockRestore();
    }
  });

  it('lets a non-domain failure of the loader propagate to the catch-all 500 rather than building a message from it', async () => {
    const h = harness({
      loadAttachment: () => Promise.reject(new Error('socket hang up')),
    });

    const res = await h.app.request(path);

    // The root renderer's catch-all, not a body the route composed: its
    // `message` is the raw error only in development (error-handler.test.ts).
    expect(res.status).toBe(500);
    expect(await json(res)).toMatchObject({ error: 'Internal Server Error' });
  });
});

// ---------------------------------------------------------------------------
// The real router and the real collaborators
// ---------------------------------------------------------------------------

describe('the real router (default export)', () => {
  it('is two wildcard chain entries first (requireAuth, then the gate from the deps), then exactly the seven routes of spec §7', () => {
    // The first entry is `requireAuth` by identity in
    // `admin-support.routes.test.ts`, which captures both bindings in one
    // clean import graph; here, after a later routes-phase file has
    // `mock.module`d `middleware/auth` process-wide, only the shape holds
    // for it. The second is the gate `REAL_SUPPORT_ROUTE_DEPS` carries,
    // by identity: registered by `registerSupportRoutes`, never at the mount.
    expect(supportApp.routes[0]).toMatchObject({ method: 'ALL', path: '/*' });
    expect(supportApp.routes[1]).toMatchObject({ method: 'ALL', path: '/*' });
    expect(supportApp.routes[1]!.handler).toBe(REAL_SUPPORT_ROUTE_DEPS.gate);
    expect(supportApp.routes.filter((r) => r.method === 'ALL')).toHaveLength(2);
    expect(supportApp.routes.findIndex((r) => r.method !== 'ALL')).toBe(2);
    const concrete = supportApp.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => `${route.method} ${route.path}`);
    // Each route with a limit and a validator registers three handlers on
    // the same method + path; the set is what matters here.
    expect([...new Set(concrete)].sort()).toEqual(
      [
        'POST /tickets',
        'GET /tickets',
        'GET /tickets/:id',
        'POST /tickets/:id/messages',
        'POST /attachments',
        'GET /tickets/:id/attachments/:aid',
        'GET /profile',
      ].sort(),
    );
  });

  it('REAL_SUPPORT_ROUTE_DEPS builds the real collaborators', async () => {
    const options = { correlationId: 'unit', firebaseUid: FIREBASE_UID };
    const repository = REAL_SUPPORT_ROUTE_DEPS.repository(options);
    expect(repository).toBeInstanceOf(SupportRepository);

    const contextDeps = REAL_SUPPORT_ROUTE_DEPS.contextDeps(options, null);
    expect(Object.keys(contextDeps).sort()).toEqual(
      [
        'subscriptionStatus',
        'userFacts',
        'plaidFacts',
        'budgetCount',
        'receiptCount',
        'recentErrors',
        'now',
      ].sort(),
    );

    const attachmentDeps = REAL_SUPPORT_ROUTE_DEPS.attachmentDeps(repository);
    expect(attachmentDeps.repository).toBe(repository);
    expect(attachmentDeps.storage).toBe(REAL_STORAGE_DEPS);

    const notifyDeps = REAL_SUPPORT_ROUTE_DEPS.notifyDeps(options);
    expect(Object.keys(notifyDeps).sort()).toEqual(
      ['sendEmail', 'teamEmail', 'recordEvent', 'log'].sort(),
    );

    expect(REAL_SUPPORT_ROUTE_DEPS.checkRateLimit).toBe(checkRateLimit);

    // The real loader reads through the object-storage seam: with the
    // filesystem driver pointed at a temp directory it returns the bytes.
    const saved = process.env.RECEIPT_STORAGE_DIR;
    process.env.RECEIPT_STORAGE_DIR = storageDir;
    try {
      const objectPath = `support/${PG_USER}/${ATT_1}.png`;
      await mkdir(dirname(join(storageDir, objectPath)), { recursive: true });
      await writeFile(join(storageDir, objectPath), PNG);
      const bytes = await REAL_SUPPORT_ROUTE_DEPS.loadAttachment(objectPath);
      expect(bytes.equals(PNG)).toBe(true);

      // A missing object is the service's STORAGE_UNAVAILABLE: the fixed
      // message, the driver's ENOENT (absolute path and all) in the cause.
      const missing = `support/${PG_USER}/${ATT_2}.png`;
      const error = await REAL_SUPPORT_ROUTE_DEPS.loadAttachment(missing).catch(
        (e: unknown) => e,
      );
      expect(error).toBeInstanceOf(SupportAttachmentError);
      const fault = error as SupportAttachmentError;
      expect(fault.code).toBe('STORAGE_UNAVAILABLE');
      expect(fault.message).toBe(STORAGE_FAULT_MESSAGES.read);
      expect(fault.message).not.toContain(storageDir);
      expect((fault.cause as Error).message).toContain(
        join(storageDir, missing),
      );
    } finally {
      if (saved === undefined) delete process.env.RECEIPT_STORAGE_DIR;
      else process.env.RECEIPT_STORAGE_DIR = saved;
    }
  });
});

describe('POST /tickets: the account facts come from pgUser (code review F5)', () => {
  it('passes created_at (up) and last_login (in) into the capsule deps and never re-reads users', async () => {
    let account: unknown = 'not called';
    const h = harness(
      {
        contextDeps: (_options, given) => {
          account = given;
          return fakeContextDeps();
        },
      },
      {
        up: '2026-09-02T12:00:00.000Z',
        in: '2026-09-05T08:00:00.000Z',
      } as unknown as Partial<User>,
    );
    const res = await post(h.app, '/tickets', createBody);
    expect(res.status).toBe(201);
    expect(account).toEqual({
      createdAt: new Date('2026-09-02T12:00:00.000Z'),
      lastLogin: new Date('2026-09-05T08:00:00.000Z'),
    });
  });

  it('is null when the row carries no created_at (the account is mid-deletion)', async () => {
    let account: unknown = 'not called';
    const h = harness({
      contextDeps: (_options, given) => {
        account = given;
        return fakeContextDeps();
      },
    });
    const res = await post(h.app, '/tickets', createBody);
    expect(res.status).toBe(201);
    expect(account).toBeNull();
  });
});
