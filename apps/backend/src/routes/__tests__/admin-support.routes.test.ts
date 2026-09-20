/**
 * The staff router (support tickets A1, slices B.1 and C.2): the middleware
 * chain it carries, in order, read from the Hono registry, the key check's
 * behaviour in process (it answers before any token work), and, behind a
 * stub chain with fakes, every handler's status codes and envelopes. No
 * server, no database, no Redis, no Firebase, no `mock.module`.
 *
 * Bindings are captured at module load, in the same synchronous import graph
 * the routers evaluate in, so the identity assertions hold even after a later
 * routes-phase file has `mock.module`'d `middleware/auth` process-wide
 * (bun preloads files concurrently, D-034/D-035). For the same reason this
 * file asserts nothing that depends on `requireAuth`'s own behaviour: the
 * live chain (key alone → `AUTH_REQUIRED`, key + non-staff token →
 * `NOT_STAFF`) is proven against the running server by the integration
 * suite (`integration-tests/support-staff-api.test.ts`) and the R16 e2e (D.1).
 *
 * The handler suite (C.2) asserts what the DB-direct repository test and the
 * HTTP integration suite do not isolate:
 *
 *   - each route's status codes and envelopes, per slice plan decision 6;
 *   - validation before any repository call, and no call past a refusal;
 *   - what reaches the repository: `staffUserId` (the id `requireStaff` set
 *     after its `users.is_staff` read), never `pgUserId` or the Firebase uid;
 *   - a zero-row staff write: `404 NOT_FOUND` plus the `staff_write_zero_rows`
 *     warn with the staff id and the correlation id (R12);
 *   - the after-commit email of a public reply to the OWNER's address with
 *     the message key, nothing for an internal note, a throwing `sendEmail`
 *     still a 201 with an `ok: false` event (R14);
 *   - the after-commit in-app `support_reply` notification of a public
 *     reply (support modal A2, R3): the repository spy receives the OWNER's
 *     pg id and Firebase uid (never the staff member's, whose uid the
 *     request carries), nothing for an internal note, a throwing `create`
 *     still a 201 with a logged error;
 *   - the stream: the row's mime, the bytes, private caching, and no path in
 *     a 502 body (S7).
 *
 * Support desk C's slice A.2 adds the same treatment for the four MACRO
 * routes: each reaches `deps.macroRepository` with `staffUserId`, an
 * over-long title or body and an empty patch are 400 before the repository
 * is touched, an unknown id is 404 with the `staff_write_zero_rows` warn
 * carrying `macroId`, and a create that writes nothing logs `macroId: null`
 * because an INSERT names no existing row.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  mock,
  spyOn,
} from 'bun:test';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { Hono } from 'hono';
import type {
  Consultant,
  ConsultantEquity,
  CreateMacro,
  Macro,
  PatchMacro,
  QueuePage,
  QueueRow,
  StaffStats,
  StaffThread,
  StaffTicket,
} from '@my-eb-app/admin-shared';
import { MACRO_TITLE_MAX } from '@my-eb-app/admin-shared';
import type { EmailMessage } from '../../services/email.service';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

import { requireAuth } from '../../middleware/auth';
import {
  requireAdminKey,
  ADMIN_KEY_REQUIRED,
} from '../../middleware/admin-key';
import { correlationIdMiddleware } from '../../middleware/correlationId';
import { requireStaff } from '../../middleware/staff';
import {
  createNotificationRepository,
  type NotificationRepository,
} from '../../repositories/notification.repository';
import { SupportMacroRepository } from '../../repositories/support-macro.repository';
import { ConsultantRepository } from '../../repositories/consultant.repository';
import {
  SupportRepository,
  SupportRepositoryError,
  type EmailSentEventData,
  type StaffMessageResult,
} from '../../repositories/support.repository';
import {
  STORAGE_FAULT_MESSAGES,
  SupportAttachmentError,
} from '../../services/support-attachment.service';
import type { SupportNotifyDeps } from '../../services/support-notify.service';
import type { User } from '../../types/frontend-types';
import {
  adminSupportApp,
  registerAdminSupportRoutes,
  REAL_ADMIN_SUPPORT_ROUTE_DEPS,
  STAFF_WRITE_ZERO_ROWS,
  SUPPORT_REPLY_NOTIFICATION_FAILED,
  staffRouteList,
  type AdminSupportEnv,
  type AdminSupportRouteDeps,
} from '../admin-support.routes';
import supportApp, { REAL_SUPPORT_ROUTE_DEPS } from '../support.routes';

type RouterLike = {
  routes: Array<{ method: string; path: string; handler: unknown }>;
};

/** The wildcard chain entries of a router, captured now (see the header). */
function chainOf(app: RouterLike): unknown[] {
  return app.routes
    .filter((route) => route.method === 'ALL' && route.path === '/*')
    .map((route) => route.handler);
}
const staffChain = chainOf(adminSupportApp);
const staffFirst = adminSupportApp.routes[0]?.handler;
const userChain = chainOf(supportApp);
const userFirst = supportApp.routes[0]?.handler;
const expectedStaffChain = [requireAdminKey, requireAuth, requireStaff];
// A2 (R2, S8): the beta gate follows requireAuth, from the router's deps.
const expectedUserChain = [requireAuth, REAL_SUPPORT_ROUTE_DEPS.gate];

const KEY = 'unit-test-admin-key';
const savedEnv = process.env.ADMIN_API_KEY;

/**
 * The fourteen routes the staff router carries, once each (a validator adds a
 * registry entry): the seven of spec §7, support desk C's four macro
 * routes, and the three consultant routes, which are registered on this
 * same router so the three-link chain and `staffRouteList()` cover them
 * without a second mount.
 */
const ALL_ROUTES = [
  'GET /tickets',
  'GET /stats',
  'GET /tickets/:id',
  'POST /tickets/:id/messages',
  'PATCH /tickets/:id',
  'GET /users/:userId/tickets',
  'GET /tickets/:id/attachments/:aid',
  'GET /macros',
  'POST /macros',
  'PATCH /macros/:id',
  'DELETE /macros/:id',
  'GET /consultants',
  'POST /consultants',
  'GET /consultants/:id/equity',
];

describe('adminSupportApp (the real staff router)', () => {
  beforeEach(() => {
    process.env.ADMIN_API_KEY = KEY;
  });
  afterEach(() => {
    if (savedEnv === undefined) delete process.env.ADMIN_API_KEY;
    else process.env.ADMIN_API_KEY = savedEnv;
  });

  it('registers requireAdminKey, requireAuth, requireStaff on every route, in that order', () => {
    expect(staffChain).toEqual(expectedStaffChain);
    // The chain is the first thing registered: nothing runs before the key.
    expect(staffFirst).toBe(requireAdminKey);
    expect(adminSupportApp.routes.slice(0, 3).map((r) => r.method)).toEqual([
      'ALL',
      'ALL',
      'ALL',
    ]);
  });

  it("registers exactly the fourteen routes (spec §7, C's macros, consultants) after the chain", () => {
    const concrete = adminSupportApp.routes
      .filter((route) => route.method !== 'ALL')
      .map((route) => `${route.method} ${route.path}`);
    expect([...new Set(concrete)].sort()).toEqual([...ALL_ROUTES].sort());
    // Nothing concrete is registered before the third chain entry.
    expect(adminSupportApp.routes.findIndex((r) => r.method !== 'ALL')).toBe(3);
  });

  it('staffRouteList() lists each concrete route once and never a chain entry', () => {
    const listed = staffRouteList().map((r) => `${r.method} ${r.path}`);
    expect(listed.sort()).toEqual([...ALL_ROUTES].sort());
    expect(new Set(listed).size).toBe(listed.length);
    expect(staffRouteList().some((route) => route.method === 'ALL')).toBe(
      false,
    );
  });

  it('a request with neither key nor token is 401 ADMIN_KEY_REQUIRED (the key answers first)', async () => {
    const res = await adminSupportApp.request('/tickets');

    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({
      error: 'Unauthorized',
      code: ADMIN_KEY_REQUIRED,
    });
  });

  it('a token without the key is still 401 ADMIN_KEY_REQUIRED (no token verification is attempted)', async () => {
    const res = await adminSupportApp.request('/tickets', {
      headers: { Authorization: 'Bearer some-token' },
    });

    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe(
      ADMIN_KEY_REQUIRED,
    );
  });

  it('the key check applies to any path and method under the router, not only registered ones', async () => {
    const res = await adminSupportApp.request('/not/a/route', {
      method: 'POST',
    });

    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe(
      ADMIN_KEY_REQUIRED,
    );
  });

  it('REAL_ADMIN_SUPPORT_ROUTE_DEPS builds the real collaborators', () => {
    const options = { correlationId: 'unit', firebaseUid: 'fb-staff' };
    expect(REAL_ADMIN_SUPPORT_ROUTE_DEPS.repository(options)).toBeInstanceOf(
      SupportRepository,
    );
    expect(
      REAL_ADMIN_SUPPORT_ROUTE_DEPS.macroRepository(options),
    ).toBeInstanceOf(SupportMacroRepository);
    expect(
      REAL_ADMIN_SUPPORT_ROUTE_DEPS.consultantRepository(options),
    ).toBeInstanceOf(ConsultantRepository);
    expect(
      Object.keys(REAL_ADMIN_SUPPORT_ROUTE_DEPS.notifyDeps(options)).sort(),
    ).toEqual(['sendEmail', 'teamEmail', 'recordEvent', 'log'].sort());
    // Held against a direct factory call made at the same moment rather than
    // `toBeInstanceOf(NotificationRepository)`: four routes-phase files
    // (`notifications-mark-read-route.test.ts` among them) `mock.module` the
    // repository process-wide (D-034), so in a full run both sides are the
    // mock and in isolation both are the real class; the wiring holds either way.
    const fromDeps = REAL_ADMIN_SUPPORT_ROUTE_DEPS.notifications(options);
    const direct = createNotificationRepository(options);
    expect(Object.getPrototypeOf(fromDeps)).toBe(Object.getPrototypeOf(direct));
    expect(fromDeps).not.toBe(direct);
    expect(typeof REAL_ADMIN_SUPPORT_ROUTE_DEPS.loadAttachment).toBe(
      'function',
    );

    const warned = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      REAL_ADMIN_SUPPORT_ROUTE_DEPS.log.warn(STAFF_WRITE_ZERO_ROWS, { a: 1 });
      expect(warned).toHaveBeenCalledWith(
        `[AdminSupport] ${STAFF_WRITE_ZERO_ROWS}`,
        { a: 1 },
      );
    } finally {
      warned.mockRestore();
    }
    const errored = spyOn(console, 'error').mockImplementation(() => {});
    try {
      REAL_ADMIN_SUPPORT_ROUTE_DEPS.log.error(
        SUPPORT_REPLY_NOTIFICATION_FAILED,
        { b: 2 },
      );
      expect(errored).toHaveBeenCalledWith(
        `[AdminSupport] ${SUPPORT_REPLY_NOTIFICATION_FAILED}`,
        { b: 2 },
      );
    } finally {
      errored.mockRestore();
    }
  });
});

describe('supportApp (user router)', () => {
  it('registers requireAuth first, then the beta gate from its deps, on every route (R2, S8)', () => {
    expect(userChain).toEqual(expectedUserChain);
    expect(userFirst).toBe(requireAuth);
    expect(typeof REAL_SUPPORT_ROUTE_DEPS.gate).toBe('function');
  });
});

// ---------------------------------------------------------------------------
// The handlers behind a stub chain (C.2)
// ---------------------------------------------------------------------------

/**
 * `pgUserId` and `staffUserId` are the same id in production (`requireStaff`
 * sets the latter from the former after its read). They are DIFFERENT here
 * so an assertion can tell which variable a handler read: every repository
 * call must carry STAFF, the one the staff gate set.
 */
const PG_USER = '11111111-1111-4111-8111-111111111111';
const STAFF = '33333333-3333-4333-8333-333333333333';
const FIREBASE_UID = 'fb-uid-admin-support-routes';
const OWNER = '22222222-2222-4222-8222-222222222222';
const OWNER_EMAIL = 'owner@example.com';
const OWNER_FIREBASE_UID = 'fb-uid-ticket-owner';
const TICKET = '44444444-4444-4444-8444-444444444444';
const MESSAGE = '55555555-5555-4555-8555-555555555555';
const ATT = '66666666-6666-4666-8666-666666666666';
const MACRO_ID = '77777777-7777-4777-8777-777777777777';
const NOW = new Date('2026-09-05T12:00:00.000Z');
const CORRELATION = 'corr-admin-support-unit';

const staffTicket: StaffTicket = {
  id: TICKET,
  category: 'bug',
  status: 'open',
  subject: 'The chart is blank',
  providedName: 'Casey',
  source: 'modal',
  context: {
    appVersion: '1.9.1187',
    platform: 'web',
    route: '/budgets',
    userAgent: 'UnitTest/1.0',
    locale: 'en-US',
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
  },
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
  userId: OWNER,
  userEmail: OWNER_EMAIL,
};

const queueRow: QueueRow = {
  id: TICKET,
  category: 'bug',
  status: 'open',
  subject: 'The chart is blank',
  providedName: 'Casey',
  source: 'modal',
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
  userId: OWNER,
  userEmail: OWNER_EMAIL,
  isPremium: false,
  lastMessageAt: NOW.toISOString(),
};

const queuePage: QueuePage = { rows: [queueRow], nextCursor: 'bmV4dA' };

const thread: StaffThread = {
  ticket: staffTicket,
  messages: [
    {
      id: MESSAGE,
      ticketId: TICKET,
      authorRole: 'user',
      body: 'The chart is blank',
      createdAt: NOW.toISOString(),
      visibility: 'public',
      authorUserId: OWNER,
    },
  ],
  attachments: [
    {
      id: ATT,
      ticketId: TICKET,
      messageId: MESSAGE,
      mime: 'image/png',
      sizeBytes: 120,
      createdAt: NOW.toISOString(),
      userId: OWNER,
    },
  ],
  events: [
    {
      id: '88888888-8888-4888-8888-888888888888',
      ticketId: TICKET,
      actorUserId: OWNER,
      kind: 'created',
      data: null,
      createdAt: NOW.toISOString(),
    },
  ],
};

const stats: StaffStats = {
  byStatus: { open: 1, pending: 0, solved: 0, closed: 0 },
  byCategory: {
    bug: 1,
    account: 0,
    payment: 0,
    feature_request: 0,
    question: 0,
    feedback: 0,
  },
};

function staffReply(
  visibility: 'public' | 'internal',
  body: string,
): StaffMessageResult {
  return {
    message: {
      id: MESSAGE,
      ticketId: TICKET,
      authorRole: 'staff',
      body,
      createdAt: NOW.toISOString(),
      visibility,
      authorUserId: STAFF,
    },
    ticket: {
      id: TICKET,
      userId: OWNER,
      ownerEmail: OWNER_EMAIL,
      ownerFirebaseUid: OWNER_FIREBASE_UID,
      subject: 'The chart is blank',
      providedName: 'Casey',
      category: 'bug',
      status: visibility === 'public' ? 'pending' : 'open',
      previousStatus: 'open',
    },
  };
}

function fakeRepository() {
  return {
    queue: mock(async (): Promise<QueuePage> => queuePage),
    findThreadForStaff: mock(async (): Promise<StaffThread | null> => thread),
    addStaffMessage: mock(
      async (
        _staffUserId: string,
        _ticketId: string,
        input: { visibility: 'public' | 'internal'; body: string },
      ): Promise<StaffMessageResult | null> =>
        staffReply(input.visibility, input.body),
    ),
    patchTicket: mock(
      async (
        _staffUserId: string,
        _ticketId: string,
        patch: Partial<Pick<StaffTicket, 'status' | 'category' | 'subject'>>,
      ): Promise<StaffTicket | null> => ({ ...staffTicket, ...patch }),
    ),
    listUserTickets: mock(async (): Promise<QueueRow[]> => [queueRow]),
    stats: mock(async (): Promise<StaffStats> => stats),
    findAttachmentForStaff: mock(
      async (): Promise<{
        attachment: StaffThread['attachments'][number];
        gcsPath: string;
      } | null> => ({
        attachment: thread.attachments[0]!,
        gcsPath: `support/${OWNER}/${ATT}.png`,
      }),
    ),
  };
}
type FakeRepository = ReturnType<typeof fakeRepository>;

/** One macro as the API returns it (C, R2): no author field, ever. */
const macro: Macro = {
  id: MACRO_ID,
  category: 'bug',
  title: 'Ask for the app version',
  body: 'Could you tell us which version you are on?',
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
};

/** The macro store seam (C, R2): what each route hands it, and what it answers. */
function fakeMacroRepository() {
  return {
    list: mock(async (): Promise<Macro[]> => [macro]),
    create: mock(
      async (
        _staffUserId: string,
        input: CreateMacro,
      ): Promise<Macro | null> => ({
        ...macro,
        category: input.category ?? null,
        title: input.title,
        body: input.body,
      }),
    ),
    patch: mock(
      async (
        _staffUserId: string,
        _macroId: string,
        input: PatchMacro,
      ): Promise<Macro | null> => ({ ...macro, ...input }),
    ),
    remove: mock(async (): Promise<boolean> => true),
  };
}
type FakeMacroRepository = ReturnType<typeof fakeMacroRepository>;

function fakeConsultantRepository() {
  return {
    list: mock(async (): Promise<Consultant[]> => []),
    create: mock(async (): Promise<Consultant | null> => null),
    equity: mock(async (): Promise<ConsultantEquity | null> => null),
  };
}
type FakeConsultantRepository = ReturnType<typeof fakeConsultantRepository>;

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
    teamEmail: () => 'desk@example.com',
    recordEvent: async (ticketId, actorUserId, data) => {
      outbox.events.push({ ticketId, actorUserId, data });
    },
    log: { warn: () => {}, error: () => {} },
    ...overrides,
  };
}

/** The in-app notification seam (A2, R3): what `create` was handed. */
function fakeNotifications() {
  return {
    create: mock(
      async (
        pgUserId: string,
        type: string,
        data: Record<string, unknown>,
        firebaseUid?: string,
      ) => ({
        id: '88888888-8888-4888-8888-888888888888',
        type,
        data,
        readAt: null,
        actionedAt: null,
        responseAction: null,
        createdAt: NOW.toISOString(),
        _pgUserId: pgUserId,
        _firebaseUid: firebaseUid,
      }),
    ),
  };
}
type FakeNotifications = ReturnType<typeof fakeNotifications>;

interface Harness {
  app: Hono<AdminSupportEnv>;
  repo: FakeRepository;
  macros: FakeMacroRepository;
  consultants: FakeConsultantRepository;
  outbox: Outbox;
  notifications: FakeNotifications;
  warns: Array<{ message: string; meta?: Record<string, unknown> }>;
  errors: Array<{ message: string; meta?: Record<string, unknown> }>;
  notifyFactoryCalls: number;
}

function harness(overrides: Partial<AdminSupportRouteDeps> = {}): Harness {
  const repo = fakeRepository();
  const macros = fakeMacroRepository();
  const consultants = fakeConsultantRepository();
  const outbox: Outbox = { sent: [], events: [] };
  const notifications = fakeNotifications();
  const warns: Harness['warns'] = [];
  const errors: Harness['errors'] = [];
  const h: Harness = {
    app: new Hono<AdminSupportEnv>(),
    repo,
    macros,
    consultants,
    outbox,
    notifications,
    warns,
    errors,
    notifyFactoryCalls: 0,
  };
  const deps: AdminSupportRouteDeps = {
    repository: () => repo as unknown as SupportRepository,
    macroRepository: () => macros as unknown as SupportMacroRepository,
    consultantRepository: () => consultants as unknown as ConsultantRepository,
    notifyDeps: () => {
      h.notifyFactoryCalls++;
      return fakeNotifyDeps(outbox);
    },
    notifications: () => notifications as unknown as NotificationRepository,
    loadAttachment: async () => Buffer.from('png-bytes'),
    log: {
      warn: (message, meta) => warns.push({ message, meta }),
      error: (message, meta) => errors.push({ message, meta }),
    },
    ...overrides,
  };
  // The app's real correlation middleware (the id every request below
  // sends is the id a warn or error line must carry), then the stub chain:
  // what requireAdminKey -> requireAuth -> requireStaff leave behind.
  h.app.use('*', correlationIdMiddleware);
  h.app.use('*', async (c, next) => {
    c.set('user', { uid: FIREBASE_UID } as DecodedIdToken);
    c.set('pgUserId', PG_USER);
    c.set('pgUser', { id: PG_USER } as unknown as User);
    c.set('staffUserId', STAFF);
    await next();
  });
  registerAdminSupportRoutes(h.app, deps);
  return h;
}

const CORRELATION_HEADER = { 'X-Correlation-Id': CORRELATION };

function get(app: Hono<AdminSupportEnv>, path: string) {
  return app.request(path, { headers: CORRELATION_HEADER });
}

function send(
  app: Hono<AdminSupportEnv>,
  method: 'POST' | 'PATCH',
  path: string,
  body: unknown,
) {
  return app.request(path, {
    method,
    headers: { 'Content-Type': 'application/json', ...CORRELATION_HEADER },
    body: JSON.stringify(body),
  });
}

function del(app: Hono<AdminSupportEnv>, path: string) {
  return app.request(path, { method: 'DELETE', headers: CORRELATION_HEADER });
}

async function json(res: Response): Promise<Record<string, unknown>> {
  return (await res.json()) as Record<string, unknown>;
}

describe('GET /tickets (the queue, R13, decision 3)', () => {
  it('answers the page for the staff id with the validated query', async () => {
    const h = harness();

    const res = await get(
      h.app,
      '/tickets?status=open&category=bug&cursor=bmV4dA',
    );

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual(
      queuePage as unknown as Record<string, unknown>,
    );
    expect(h.repo.queue).toHaveBeenCalledWith(STAFF, {
      status: 'open',
      category: 'bug',
      cursor: 'bmV4dA',
    });
  });

  it('an empty query reaches the repository as no filters', async () => {
    const h = harness();

    await get(h.app, '/tickets');

    expect(h.repo.queue).toHaveBeenCalledWith(STAFF, {});
  });

  it('an unknown status, an unknown query key or a cursor that is not base64url is 400 Invalid input without a call', async () => {
    const h = harness();

    for (const query of [
      'status=archived',
      'userId=abc',
      'cursor=not+base64url!',
    ]) {
      const res = await get(h.app, `/tickets?${query}`);
      expect(res.status).toBe(400);
      expect((await json(res)).error).toBe('Invalid input');
    }
    expect(h.repo.queue).not.toHaveBeenCalled();
  });

  it('a cursor the API did not issue is 400 CURSOR_INVALID', async () => {
    const h = harness();
    h.repo.queue.mockImplementationOnce(() =>
      Promise.reject(
        new SupportRepositoryError(
          'CURSOR_INVALID',
          'The queue cursor is not one this API issued',
        ),
      ),
    );

    const res = await get(h.app, '/tickets?cursor=bm90LWEtY3Vyc29y');

    expect(res.status).toBe(400);
    expect(await json(res)).toEqual({
      error: 'The queue cursor is not one this API issued',
      code: 'CURSOR_INVALID',
    });
  });
});

describe('GET /tickets/:id (R13)', () => {
  it('answers the whole thread, internal notes and events included, for the staff id', async () => {
    const h = harness();

    const res = await get(h.app, `/tickets/${TICKET}`);

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual(
      thread as unknown as Record<string, unknown>,
    );
    expect(h.repo.findThreadForStaff).toHaveBeenCalledWith(STAFF, TICKET);
  });

  it('is 404 NOT_FOUND on no row (a revoke or a missing ticket), with no warn: a read is not a write', async () => {
    const h = harness();
    h.repo.findThreadForStaff.mockImplementationOnce(() =>
      Promise.resolve(null),
    );

    const res = await get(h.app, `/tickets/${TICKET}`);

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
    expect(h.warns).toEqual([]);
  });

  it('is 404 for an id that is not a uuid, without a repository call', async () => {
    const h = harness();

    const res = await get(h.app, '/tickets/not-a-uuid');

    expect(res.status).toBe(404);
    expect(h.repo.findThreadForStaff).not.toHaveBeenCalled();
  });
});

describe('POST /tickets/:id/messages (R13, R14)', () => {
  const path = `/tickets/${TICKET}/messages`;

  it('a public reply is 201 { message, status: pending } and emails the OWNER with the message key', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({
      message: staffReply('public', 'We are on it').message,
      status: 'pending',
    });
    expect(h.repo.addStaffMessage).toHaveBeenCalledWith(STAFF, TICKET, {
      body: 'We are on it',
      visibility: 'public',
    });
    expect(h.outbox.sent).toHaveLength(1);
    expect(h.outbox.sent[0]).toMatchObject({
      to: OWNER_EMAIL,
      subject: 'Re: The chart is blank',
      idempotencyKey: `support:message:${MESSAGE}`,
    });
    expect(h.outbox.sent[0]!.to).not.toContain(STAFF);
    expect(h.outbox.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: STAFF,
        data: {
          emailId: 'resend-1',
          idempotencyKey: `support:message:${MESSAGE}`,
          ok: true,
        },
      },
    ]);
  });

  it('a public reply writes the OWNER’s support_reply notification with the owner’s pg id and Firebase uid, never the staff member’s (A2, R3)', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(h.notifications.create).toHaveBeenCalledTimes(1);
    expect(h.notifications.create).toHaveBeenCalledWith(
      OWNER,
      'support_reply',
      { ticketId: TICKET },
      OWNER_FIREBASE_UID,
    );
    const [pgUserId, , , firebaseUid] = h.notifications.create.mock.calls[0]!;
    // The request's own ids are the STAFF member's; neither may reach the row.
    expect(pgUserId).not.toBe(STAFF);
    expect(pgUserId).not.toBe(PG_USER);
    expect(firebaseUid).not.toBe(FIREBASE_UID);
    expect(h.errors).toEqual([]);
  });

  it('an owner row without a Firebase uid still gets the notification, with no SSE uid', async () => {
    const h = harness();
    h.repo.addStaffMessage.mockImplementationOnce(async () => {
      const result = staffReply('public', 'We are on it');
      return {
        ...result,
        ticket: { ...result.ticket, ownerFirebaseUid: null },
      };
    });

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(h.notifications.create).toHaveBeenCalledWith(
      OWNER,
      'support_reply',
      { ticketId: TICKET },
      undefined,
    );
  });

  it('a throwing notification create is still a 201, logged with the ids and the correlation id, and the email still goes (A2, R3)', async () => {
    const h = harness();
    h.notifications.create.mockImplementationOnce(() =>
      Promise.reject(new Error('notifications is read-only')),
    );

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(h.errors).toEqual([
      {
        message: SUPPORT_REPLY_NOTIFICATION_FAILED,
        meta: {
          ticketId: TICKET,
          messageId: MESSAGE,
          staffUserId: STAFF,
          correlationId: CORRELATION,
          error: 'notifications is read-only',
        },
      },
    ]);
    expect(h.outbox.sent).toHaveLength(1);
  });

  it('an internal note is 201 with the status unchanged, emails nobody, notifies nobody, records nothing', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', path, {
      body: 'D3 resize race again',
      visibility: 'internal',
    });

    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({
      message: staffReply('internal', 'D3 resize race again').message,
      status: 'open',
    });
    expect(h.outbox.sent).toEqual([]);
    expect(h.outbox.events).toEqual([]);
    expect(h.notifications.create).not.toHaveBeenCalled();
  });

  it('a throwing sendEmail is still a 201 with an ok: false event (R14)', async () => {
    const outbox: Outbox = { sent: [], events: [] };
    const h = harness({
      notifyDeps: () =>
        fakeNotifyDeps(outbox, {
          sendEmail: () => Promise.reject(new Error('Email is not configured')),
        }),
    });

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(outbox.events).toEqual([
      {
        ticketId: TICKET,
        actorUserId: STAFF,
        data: {
          emailId: null,
          idempotencyKey: `support:message:${MESSAGE}`,
          ok: false,
          error: 'Email is not configured',
        },
      },
    ]);
  });

  it('a NOT_FOUND thrown by the repository (staff revoked between its statements) is 404, not 500 (code review F1)', async () => {
    const h = harness();
    h.repo.addStaffMessage.mockImplementationOnce(() =>
      Promise.reject(
        new SupportRepositoryError('NOT_FOUND', 'Ticket not found', TICKET),
      ),
    );

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(404);
    // The envelope may carry the ticketId the repository named; the code is
    // what the client keys on.
    expect(await json(res)).toMatchObject({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
    // Nothing was committed, so no notify deps were ever built for an email.
    expect(h.notifyFactoryCalls).toBe(0);
  });

  it('a zero-row write is 404 NOT_FOUND, logs staff_write_zero_rows with the staff id and the correlation id, and emails nobody', async () => {
    const h = harness();
    h.repo.addStaffMessage.mockImplementationOnce(() => Promise.resolve(null));

    const res = await send(h.app, 'POST', path, {
      body: 'We are on it',
      visibility: 'public',
    });

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
    expect(h.warns).toEqual([
      {
        message: STAFF_WRITE_ZERO_ROWS,
        meta: {
          staffUserId: STAFF,
          ticketId: TICKET,
          method: 'POST',
          path,
          correlationId: CORRELATION,
        },
      },
    ]);
    expect(h.notifyFactoryCalls).toBe(0);
  });

  it('a missing audience, an unknown audience, an empty body or an extra field is 400 Invalid input before any call', async () => {
    const h = harness();

    for (const body of [
      { body: 'x' },
      { body: 'x', visibility: 'secret' },
      { body: '   ', visibility: 'public' },
      { body: 'x', visibility: 'public', status: 'solved' },
    ]) {
      const res = await send(h.app, 'POST', path, body);
      expect(res.status).toBe(400);
      expect((await json(res)).error).toBe('Invalid input');
    }
    expect(h.repo.addStaffMessage).not.toHaveBeenCalled();
  });

  it('is 404 for an id that is not a uuid, without a repository call', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', '/tickets/nope/messages', {
      body: 'x',
      visibility: 'public',
    });

    expect(res.status).toBe(404);
    expect(h.repo.addStaffMessage).not.toHaveBeenCalled();
  });

  it('an unexpected repository failure is the catch-all 500, not a refusal', async () => {
    const h = harness();
    h.repo.addStaffMessage.mockImplementationOnce(() =>
      Promise.reject(new Error('connection reset')),
    );

    const res = await send(h.app, 'POST', path, {
      body: 'x',
      visibility: 'public',
    });

    expect(res.status).toBe(500);
    expect(h.outbox.sent).toEqual([]);
  });
});

describe('PATCH /tickets/:id (R13)', () => {
  const path = `/tickets/${TICKET}`;

  it('each field reaches the repository as given and the edited ticket comes back as { ticket }', async () => {
    const h = harness();

    for (const patch of [
      { status: 'solved' },
      { category: 'account' },
      { subject: 'Blank chart on the budgets page' },
      { status: 'closed', category: 'question', subject: 'All three' },
    ]) {
      const res = await send(h.app, 'PATCH', path, patch);
      expect(res.status).toBe(200);
      expect(await json(res)).toEqual({ ticket: { ...staffTicket, ...patch } });
    }
    expect(h.repo.patchTicket.mock.calls).toEqual([
      [STAFF, TICKET, { status: 'solved' }],
      [STAFF, TICKET, { category: 'account' }],
      [STAFF, TICKET, { subject: 'Blank chart on the budgets page' }],
      [
        STAFF,
        TICKET,
        { status: 'closed', category: 'question', subject: 'All three' },
      ],
    ]);
  });

  it('an empty patch, an unknown status, a blank subject or a field staff may not set is 400 Invalid input', async () => {
    const h = harness();

    for (const body of [
      {},
      { status: 'archived' },
      { subject: '   ' },
      { providedName: 'Mallory' },
    ]) {
      const res = await send(h.app, 'PATCH', path, body);
      expect(res.status).toBe(400);
      expect((await json(res)).error).toBe('Invalid input');
    }
    expect(h.repo.patchTicket).not.toHaveBeenCalled();
  });

  it('a zero-row write is 404 NOT_FOUND with the staff_write_zero_rows warn', async () => {
    const h = harness();
    h.repo.patchTicket.mockImplementationOnce(() => Promise.resolve(null));

    const res = await send(h.app, 'PATCH', path, { status: 'solved' });

    expect(res.status).toBe(404);
    expect((await json(res)).code).toBe('NOT_FOUND');
    expect(h.warns).toHaveLength(1);
    expect(h.warns[0]).toMatchObject({
      message: STAFF_WRITE_ZERO_ROWS,
      meta: { staffUserId: STAFF, ticketId: TICKET, method: 'PATCH' },
    });
  });

  it('is 404 for an id that is not a uuid, without a repository call', async () => {
    const h = harness();

    const res = await send(h.app, 'PATCH', '/tickets/nope', {
      status: 'solved',
    });

    expect(res.status).toBe(404);
    expect(h.repo.patchTicket).not.toHaveBeenCalled();
  });
});

describe('GET /users/:userId/tickets and GET /stats (R13)', () => {
  it('a user’s history is { tickets } for the staff id and that user', async () => {
    const h = harness();

    const res = await get(h.app, `/users/${OWNER}/tickets`);

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ tickets: [queueRow] });
    expect(h.repo.listUserTickets).toHaveBeenCalledWith(STAFF, OWNER);
  });

  it('a user id that is not a uuid is 404 NOT_FOUND without a repository call', async () => {
    const h = harness();

    const res = await get(h.app, '/users/not-a-uuid/tickets');

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'User not found',
      code: 'NOT_FOUND',
    });
    expect(h.repo.listUserTickets).not.toHaveBeenCalled();
  });

  it('stats answers the counts for the staff id', async () => {
    const h = harness();

    const res = await get(h.app, '/stats');

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual(
      stats as unknown as Record<string, unknown>,
    );
    expect(h.repo.stats).toHaveBeenCalledWith(STAFF);
  });
});

describe('GET /tickets/:id/attachments/:aid (R13, S7)', () => {
  const path = `/tickets/${TICKET}/attachments/${ATT}`;

  it('streams the bytes with the row’s mime and private caching, for the staff id', async () => {
    const h = harness();

    const res = await get(h.app, path);

    expect(res.status).toBe(200);
    expect(res.headers.get('Content-Type')).toBe('image/png');
    expect(res.headers.get('Content-Length')).toBe('9');
    expect(res.headers.get('Cache-Control')).toBe(
      'private, max-age=86400, immutable',
    );
    expect(Buffer.from(await res.arrayBuffer()).toString()).toBe('png-bytes');
    expect(h.repo.findAttachmentForStaff).toHaveBeenCalledWith(
      STAFF,
      TICKET,
      ATT,
    );
  });

  it('is 404 NOT_FOUND on no row, without touching storage', async () => {
    let loads = 0;
    const h = harness({
      loadAttachment: async () => {
        loads++;
        return Buffer.alloc(0);
      },
    });
    h.repo.findAttachmentForStaff.mockImplementationOnce(() =>
      Promise.resolve(null),
    );

    const res = await get(h.app, path);

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Attachment not found',
      code: 'NOT_FOUND',
    });
    expect(loads).toBe(0);
  });

  it('is 404 for a malformed ticket or attachment id, without a repository call', async () => {
    const h = harness();

    expect((await get(h.app, `/tickets/nope/attachments/${ATT}`)).status).toBe(
      404,
    );
    expect(
      (await get(h.app, `/tickets/${TICKET}/attachments/nope`)).status,
    ).toBe(404);
    expect(h.repo.findAttachmentForStaff).not.toHaveBeenCalled();
  });

  it('is 502 STORAGE_UNAVAILABLE with the fixed message when the object cannot be read: the path stays in the server log', async () => {
    const driverError = new Error(
      `ENOENT: no such file or directory, open '/srv/storage/support/${OWNER}/${ATT}.png'`,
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
      const res = await get(h.app, path);

      expect(res.status).toBe(502);
      const body = await json(res);
      expect(body).toEqual({
        error: STORAGE_FAULT_MESSAGES.read,
        code: 'STORAGE_UNAVAILABLE',
      });
      expect(JSON.stringify(body)).not.toContain('support/');
      expect(JSON.stringify(body)).not.toContain('ENOENT');
      expect(logged).toHaveBeenCalledTimes(1);
      expect(logged.mock.calls[0]![1]).toMatchObject({
        path,
        method: 'GET',
        correlationId: CORRELATION,
        cause: driverError,
      });
    } finally {
      logged.mockRestore();
    }
  });
});

// ---------------------------------------------------------------------------
// The four macro routes (support desk C, slice A.2; R2, R3)
// ---------------------------------------------------------------------------

describe('GET /macros (C, R2)', () => {
  it('answers { macros } for the staff id, from the macro store', async () => {
    const h = harness();

    const res = await get(h.app, '/macros');

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ macros: [macro] });
    expect(h.macros.list).toHaveBeenCalledWith(STAFF);
    // The ticket store is a different collaborator and is never touched.
    expect(h.repo.queue).not.toHaveBeenCalled();
  });

  it('an empty library is { macros: [] }, not a 404', async () => {
    const h = harness();
    h.macros.list.mockImplementationOnce(() => Promise.resolve([]));

    const res = await get(h.app, '/macros');

    expect(res.status).toBe(200);
    expect(await json(res)).toEqual({ macros: [] });
  });
});

describe('POST /macros (C, R2)', () => {
  it('is 201 { macro } and hands the store the staff id with the validated body', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', '/macros', {
      category: 'payment',
      title: 'Refund policy',
      body: 'Here is how refunds work.',
    });

    expect(res.status).toBe(201);
    expect(await json(res)).toEqual({
      macro: {
        ...macro,
        category: 'payment',
        title: 'Refund policy',
        body: 'Here is how refunds work.',
      },
    });
    expect(h.macros.create).toHaveBeenCalledWith(STAFF, {
      category: 'payment',
      title: 'Refund policy',
      body: 'Here is how refunds work.',
    });
  });

  it('an omitted category reaches the store as an absent key (a global macro, S4)', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', '/macros', {
      title: 'Global',
      body: 'Hello',
    });

    expect(res.status).toBe(201);
    expect(h.macros.create).toHaveBeenCalledWith(STAFF, {
      title: 'Global',
      body: 'Hello',
    });
    expect((await json(res)).macro).toMatchObject({ category: null });
  });

  it('an over-long title or body, an empty field, an unknown category or an extra key is 400 Invalid input before any call', async () => {
    const h = harness();

    for (const body of [
      { title: 'x'.repeat(MACRO_TITLE_MAX + 1), body: 'ok' },
      { title: 'ok', body: 'x'.repeat(5001) },
      { title: '   ', body: 'ok' },
      { title: 'ok', body: '   ' },
      { title: 'ok', body: 'ok', category: 'spam' },
      { title: 'ok', body: 'ok', createdBy: STAFF },
      { body: 'ok' },
    ]) {
      const res = await send(h.app, 'POST', '/macros', body);
      expect(res.status).toBe(400);
      expect((await json(res)).error).toBe('Invalid input');
    }
    expect(h.macros.create).not.toHaveBeenCalled();
  });

  it('the boundary values are accepted (80 and 5000 are inside the CHECKs)', async () => {
    const h = harness();

    const res = await send(h.app, 'POST', '/macros', {
      title: 'x'.repeat(MACRO_TITLE_MAX),
      body: 'y'.repeat(5000),
    });

    expect(res.status).toBe(201);
    expect(h.macros.create).toHaveBeenCalledTimes(1);
  });

  it('a write that lands no row is 404 with the zero-row warn carrying a null macro id', async () => {
    const h = harness();
    h.macros.create.mockImplementationOnce(() => Promise.resolve(null));

    const res = await send(h.app, 'POST', '/macros', {
      title: 'ok',
      body: 'ok',
    });

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Macro not found',
      code: 'NOT_FOUND',
    });
    expect(h.warns).toEqual([
      {
        message: STAFF_WRITE_ZERO_ROWS,
        meta: {
          staffUserId: STAFF,
          macroId: null,
          method: 'POST',
          path: '/macros',
          correlationId: CORRELATION,
        },
      },
    ]);
  });
});

describe('PATCH /macros/:id (C, R2, S4)', () => {
  const path = `/macros/${MACRO_ID}`;

  it('sends only the fields the caller changed, with the staff id and the macro id', async () => {
    const h = harness();

    const res = await send(h.app, 'PATCH', path, { title: 'Renamed' });

    expect(res.status).toBe(200);
    expect((await json(res)).macro).toMatchObject({ title: 'Renamed' });
    expect(h.macros.patch).toHaveBeenCalledWith(STAFF, MACRO_ID, {
      title: 'Renamed',
    });
  });

  it('an explicit null category reaches the store as null (the edit that makes a macro global)', async () => {
    const h = harness();

    const res = await send(h.app, 'PATCH', path, { category: null });

    expect(res.status).toBe(200);
    expect(h.macros.patch).toHaveBeenCalledWith(STAFF, MACRO_ID, {
      category: null,
    });
    expect((await json(res)).macro).toMatchObject({ category: null });
  });

  it('an empty patch, an over-long field or an extra key is 400 Invalid input before any call', async () => {
    const h = harness();

    for (const body of [
      {},
      { title: 'x'.repeat(MACRO_TITLE_MAX + 1) },
      { body: 'x'.repeat(5001) },
      { title: 'ok', updatedBy: STAFF },
    ]) {
      const res = await send(h.app, 'PATCH', path, body);
      expect(res.status).toBe(400);
      expect((await json(res)).error).toBe('Invalid input');
    }
    expect(h.macros.patch).not.toHaveBeenCalled();
  });

  it('is 404 for an id that is not a uuid, without a store call', async () => {
    const h = harness();

    const res = await send(h.app, 'PATCH', '/macros/not-a-uuid', {
      title: 'ok',
    });

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Macro not found',
      code: 'NOT_FOUND',
    });
    expect(h.macros.patch).not.toHaveBeenCalled();
  });

  it('an unknown id (or a revoke) is 404 with the zero-row warn naming the macro', async () => {
    const h = harness();
    h.macros.patch.mockImplementationOnce(() => Promise.resolve(null));

    const res = await send(h.app, 'PATCH', path, { title: 'ok' });

    expect(res.status).toBe(404);
    expect(h.warns).toHaveLength(1);
    expect(h.warns[0]).toEqual({
      message: STAFF_WRITE_ZERO_ROWS,
      meta: {
        staffUserId: STAFF,
        macroId: MACRO_ID,
        method: 'PATCH',
        path,
        correlationId: CORRELATION,
      },
    });
  });
});

describe('DELETE /macros/:id (C, R2)', () => {
  const path = `/macros/${MACRO_ID}`;

  it('is 204 with no body when the row went, for the staff id', async () => {
    const h = harness();

    const res = await del(h.app, path);

    expect(res.status).toBe(204);
    expect(await res.text()).toBe('');
    expect(h.macros.remove).toHaveBeenCalledWith(STAFF, MACRO_ID);
  });

  it('is 404 for an id that is not a uuid, without a store call', async () => {
    const h = harness();

    const res = await del(h.app, '/macros/not-a-uuid');

    expect(res.status).toBe(404);
    expect(await json(res)).toEqual({
      error: 'Macro not found',
      code: 'NOT_FOUND',
    });
    expect(h.macros.remove).not.toHaveBeenCalled();
  });

  it('an unknown id (or a revoke) is 404 with the zero-row warn naming the macro', async () => {
    const h = harness();
    h.macros.remove.mockImplementationOnce(() => Promise.resolve(false));

    const res = await del(h.app, path);

    expect(res.status).toBe(404);
    expect(h.warns[0]).toEqual({
      message: STAFF_WRITE_ZERO_ROWS,
      meta: {
        staffUserId: STAFF,
        macroId: MACRO_ID,
        method: 'DELETE',
        path,
        correlationId: CORRELATION,
      },
    });
  });
});
