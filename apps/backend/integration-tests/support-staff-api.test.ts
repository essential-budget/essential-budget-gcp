/**
 * `/api/admin/support` against the running backend (support tickets A1,
 * slice C.2; spec §6, §7, §8; milestone R12, R13, R14, S4, S5). The unit
 * test proves the wiring with fakes; this file proves the chain end to end,
 * the part no fake can claim: the real `requireAdminKey`, the real
 * `requireAuth`, the real `requireStaff` reading `users.is_staff`, the real
 * Postgres predicates with the staff EXISTS in every statement, the real
 * filesystem storage driver, and the real notify service after the commit.
 *
 *   - THE CHAIN on every route: neither token nor key → `ADMIN_KEY_REQUIRED`
 *     (which also pins the mount order: a stranger's wildcard `requireAuth`
 *     would have answered `AUTH_REQUIRED` first); a staff token without the
 *     key → `ADMIN_KEY_REQUIRED`; the key without a token → `AUTH_REQUIRED`;
 *     the key with a non-staff token → `NOT_STAFF`; the key with the staff
 *     token → 200.
 *   - THE THREAD as staff see it: internal notes with their audience, the
 *     owner's email, attachments with their owner, events, and the
 *     `viewed_by_staff` event the read writes.
 *   - BOTH VISIBILITIES: a public reply moves `open` to `pending`, stamps
 *     `first_response_at`, reaches the user's thread, and is emailed to the
 *     owner after the commit (recorded as an `email_sent` event with the
 *     message key, `ok: false` because the cluster has no Resend key, the
 *     request 201 regardless); an internal note changes no status, never
 *     reaches the user's thread, and records no email. The recipient itself
 *     (the owner's address, never the staff member's) is asserted on the
 *     injected `sendEmail` in the unit tests; here the event proves the
 *     attempt was made for the public reply and not for the note. A public
 *     reply also writes ONE `notifications` row of type `support_reply` for
 *     the OWNER with `{ ticketId }` (support modal A2, R3), none for the
 *     staff member; an internal note writes none.
 *   - EACH PATCH FIELD writes its `{from, to}` event; `solved`/`closed`
 *     stamp their timestamps; an unchanged value writes nothing.
 *   - THE QUEUE pages by 50 with no gap and no overlap, filters by status and
 *     category, and refuses a cursor it did not issue.
 *   - THE STREAM answers the bytes with the row's mime; no response carries
 *     the object path.
 *   - THE REVOKE: after `fn_set_staff(email, false, ...)` the very next
 *     request is `NOT_STAFF` (the DB-direct suite proves the in-flight
 *     zero-row write behind the middleware).
 *
 * Runs under `bun run test:integration` (the distributed runner exports
 * `ADMIN_API_KEY` as the dev placeholder to the backend instances and to
 * this process; `NODE_ENV=test` keeps bun from loading `.env.local`).
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import type {
  SupportContext,
  TicketWithThread,
  UploadAttachmentResponse,
} from '@my-eb-app/shared/schemas/support';
import type {
  PatchTicketResponse,
  QueuePage,
  StaffMessageResponse,
  StaffStats,
  StaffThread,
  StaffUserTickets,
} from '@my-eb-app/admin-shared';
import {
  PatchTicketResponseSchema,
  QueuePageSchema,
  STAFF_QUEUE_PAGE_SIZE,
  StaffMessageResponseSchema,
  StaffStatsSchema,
  StaffThreadSchema,
} from '@my-eb-app/admin-shared';
import { sql } from '../src/db/config';
import { createSupportRepository } from '../src/repositories/support.repository';
import {
  cleanupTestUsers,
  createTestUser,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, db, redis, TEST_BASE_URL } from './utils/test-helpers';

const RUN = randomUUID().slice(0, 8);
const BASE = '/api/admin/support';

/**
 * The dev placeholder the distributed runner exports to the backend
 * instances and to this process (`apps/backend/.env.local` carries the same
 * value for a hand-started server). Not a secret.
 */
const ADMIN_KEY = process.env.ADMIN_API_KEY ?? 'local-dev-admin-key';
const KEYED = { 'X-Admin-Key': ADMIN_KEY };

let owner: TestUser;
let staff: TestUser;
let pgOwner: string;
let pgStaff: string;
let bulkUserId: string;
const BULK_EMAIL = `support-staff-api-bulk-${RUN}@example.com`;
const BULK_CATEGORY = 'feature_request';

const repo = createSupportRepository();

/** The refusal envelope's fields, all optional so a success body types too. */
interface ErrorBody {
  error?: string;
  code?: string;
  details?: unknown;
}

const PNG = (() => {
  const bytes = Buffer.alloc(160, 0x41);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(bytes);
  return bytes;
})();

const bulkContext: SupportContext = {
  appVersion: '1.9.1187',
  platform: 'web',
  route: '/budgets',
  userAgent: `support-staff-api-test/${RUN}`,
  locale: 'en-US',
  timezone: 'UTC',
  isPremium: true,
  tier: 'premium',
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

interface StaffRequest {
  method: 'GET' | 'POST' | 'PATCH';
  path: string;
  body?: unknown;
}

/** One request per staff route, with ids that need no fixture. */
function everyStaffRoute(id: string): StaffRequest[] {
  return [
    { method: 'GET', path: `${BASE}/tickets` },
    { method: 'GET', path: `${BASE}/tickets/${id}` },
    {
      method: 'POST',
      path: `${BASE}/tickets/${id}/messages`,
      body: { body: 'x', visibility: 'public' },
    },
    {
      method: 'PATCH',
      path: `${BASE}/tickets/${id}`,
      body: { status: 'open' },
    },
    { method: 'GET', path: `${BASE}/users/${id}/tickets` },
    { method: 'GET', path: `${BASE}/stats` },
    { method: 'GET', path: `${BASE}/tickets/${id}/attachments/${id}` },
  ];
}

function staffCall<T = unknown>(
  user: TestUser | undefined,
  request: StaffRequest,
  headers: Record<string, string> = KEYED,
) {
  return apiRequest<T & ErrorBody>({
    method: request.method,
    path: request.path,
    body: request.body,
    user,
    headers,
    testName: 'support-staff',
  });
}

const queue = (query = '') =>
  staffCall<QueuePage>(staff, {
    method: 'GET',
    path: `${BASE}/tickets${query}`,
  });
const readThread = (ticketId: string) =>
  staffCall<StaffThread>(staff, {
    method: 'GET',
    path: `${BASE}/tickets/${ticketId}`,
  });
const staffReply = (ticketId: string, body: unknown) =>
  staffCall<StaffMessageResponse>(staff, {
    method: 'POST',
    path: `${BASE}/tickets/${ticketId}/messages`,
    body,
  });
const patchTicket = (ticketId: string, body: unknown) =>
  staffCall<PatchTicketResponse>(staff, {
    method: 'PATCH',
    path: `${BASE}/tickets/${ticketId}`,
    body,
  });

/** The owner's own view, through the user API (what a note must never reach). */
function ownerThread(ticketId: string) {
  return apiRequest<TicketWithThread & ErrorBody>({
    method: 'GET',
    path: `/api/support/tickets/${ticketId}`,
    user: owner,
    testName: 'support-staff-owner-view',
  });
}

async function pgUserIdFor(user: TestUser): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>`
    SELECT id FROM users WHERE firebase_uid = ${user.uid}
  `;
  if (!row) throw new Error(`no users row for ${user.uid}`);
  return row.id;
}

/** Events on one of the owner's tickets (owner-scoped, as every user read). */
async function ownerEvents(ticketId: string): Promise<
  Array<{
    kind: string;
    actor: string | null;
    data: Record<string, unknown> | null;
  }>
> {
  return sql<
    Array<{
      kind: string;
      actor: string | null;
      data: Record<string, unknown> | null;
    }>
  >`
    SELECT e.kind, e.actor_user_id AS actor, e.data
    FROM support_ticket_events e
    JOIN support_tickets t ON t.id = e.ticket_id
    WHERE e.ticket_id = ${ticketId}::uuid AND t.user_id = ${pgOwner}::uuid
    ORDER BY e.created_at, e.id
  `;
}

/** The `support_reply` rows a user holds, oldest first (A2, R3). */
async function supportReplyNotifications(
  pgUserId: string,
): Promise<Array<{ data: Record<string, unknown> }>> {
  return sql<Array<{ data: Record<string, unknown> }>>`
    SELECT data
    FROM notifications
    WHERE user_id = ${pgUserId}::uuid AND type = 'support_reply'
    ORDER BY created_at, id
  `;
}

async function ownerTicketRow(ticketId: string) {
  const [row] = await sql<
    Array<{
      status: string;
      first_response_at: Date | null;
      solved_at: Date | null;
      closed_at: Date | null;
    }>
  >`
    SELECT status, first_response_at, solved_at, closed_at
    FROM support_tickets
    WHERE id = ${ticketId}::uuid AND user_id = ${pgOwner}::uuid
  `;
  return row!;
}

beforeAll(async () => {
  owner = await createTestUser({ displayName: `Support owner ${RUN}` });
  staff = await createTestUser({ displayName: `Support staff ${RUN}` });

  // The owner's row: the first authenticated request creates it, and the
  // user router's beta gate refuses it until the fixture grants the
  // `support` flag (A2, R2, S8).
  const ownerProfile = () =>
    apiRequest({
      method: 'GET',
      path: '/api/support/profile',
      user: owner,
      testName: 'support-staff-owner-profile',
    });
  expect((await ownerProfile()).status).toBe(403);
  pgOwner = await pgUserIdFor(owner);
  await db.setBetaFeatureByPgUserId(pgOwner, 'support', true);
  expect((await ownerProfile()).status).toBe(200);
  await redis.clearRateLimits(`support:*:${pgOwner}`);

  // The staff member's row: the first keyed, authenticated request creates
  // it through requireAuth, and requireStaff then refuses it (not flagged
  // yet). That refusal is the "key + non-staff token" case, so the suite
  // asserts it here rather than in a test that runs after the flag is set.
  const beforeFlag = await staffCall<StaffStats>(staff, {
    method: 'GET',
    path: `${BASE}/stats`,
  });
  expect(beforeFlag.status).toBe(403);
  expect(beforeFlag.data as ErrorBody).toEqual({
    error: 'Staff access required',
    code: 'NOT_STAFF',
  });
  pgStaff = await pgUserIdFor(staff);
  await sql`SELECT * FROM fn_set_staff(${staff.email}, true, 'c2-test', 'staff persona')`;

  // A user with more than one page of tickets, written DB-direct (the user
  // API caps creates at 10 a day) under a category of its own.
  bulkUserId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${bulkUserId}, ${`firebase_${bulkUserId}`}, ${BULK_EMAIL})
  `;
  for (let i = 0; i < STAFF_QUEUE_PAGE_SIZE + 2; i++) {
    await repo.createTicket(bulkUserId, {
      category: BULK_CATEGORY,
      message: `bulk ${i} ${RUN}`,
      providedName: null,
      context: bulkContext,
      attachmentIds: [],
    });
  }
});

afterAll(async () => {
  const ids = [pgOwner, pgStaff, bulkUserId].filter(Boolean);
  await sql`DELETE FROM users WHERE id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM staff_audit_log WHERE target_email = ${staff.email}`;
  await sql`
    DELETE FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${ids.map((id) => `support/${id}/%`)})
  `;
  await cleanupTestUsers([owner, staff]);
  await redis.close();
});

describe('the chain on every route (R12, S4, S5)', () => {
  const id = randomUUID();

  test('neither token nor key: 401 ADMIN_KEY_REQUIRED on every route (the key answers first, and it pins the mount order)', async () => {
    const responses = await Promise.all(
      everyStaffRoute(id).map((r) => staffCall(undefined, r, {})),
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data).toEqual({
        error: 'Unauthorized',
        code: 'ADMIN_KEY_REQUIRED',
      });
    }
  });

  test('the staff token without the key: 401 ADMIN_KEY_REQUIRED on every route', async () => {
    const responses = await Promise.all(
      everyStaffRoute(id).map((r) => staffCall(staff, r, {})),
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data.code).toBe('ADMIN_KEY_REQUIRED');
    }
  });

  test('a wrong key with the staff token is 401 ADMIN_KEY_REQUIRED too', async () => {
    const res = await staffCall(staff, everyStaffRoute(id)[0]!, {
      'X-Admin-Key': `${ADMIN_KEY}-wrong`,
    });
    expect(res.status).toBe(401);
    expect(res.data.code).toBe('ADMIN_KEY_REQUIRED');
  });

  test('the key without a token: 401 AUTH_REQUIRED on every route (the chain reached requireAuth)', async () => {
    const responses = await Promise.all(
      everyStaffRoute(id).map((r) => staffCall(undefined, r)),
    );
    for (const res of responses) {
      expect(res.status).toBe(401);
      expect(res.data.code).toBe('AUTH_REQUIRED');
    }
  });

  test('the key with a non-staff token: 403 NOT_STAFF on every route, nothing written', async () => {
    const responses = await Promise.all(
      everyStaffRoute(id).map((r) => staffCall(owner, r)),
    );
    for (const res of responses) {
      expect(res.status).toBe(403);
      expect(res.data).toEqual({
        error: 'Staff access required',
        code: 'NOT_STAFF',
      });
    }
    const [count] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_tickets WHERE user_id = ${pgOwner}::uuid
    `;
    expect(count!.count).toBe(0);
  });

  test('the key with the staff token: 200 on the queue and the stats', async () => {
    const q = await queue();
    expect(q.status).toBe(200);
    expect(QueuePageSchema.safeParse(q.data).success).toBe(true);

    const s = await staffCall<StaffStats>(staff, {
      method: 'GET',
      path: `${BASE}/stats`,
    });
    expect(s.status).toBe(200);
    expect(StaffStatsSchema.safeParse(s.data).success).toBe(true);
  });
});

describe('thread, replies, patches (R13, R14)', () => {
  let ticketId: string;
  let attachmentId: string;
  let publicMessageId: string;
  let noteId: string;

  beforeAll(async () => {
    const upload = await apiRequest<UploadAttachmentResponse>({
      method: 'POST',
      path: '/api/support/attachments',
      user: owner,
      body: { imageBase64: PNG.toString('base64'), mimeType: 'image/png' },
      testName: 'support-staff-upload',
    });
    expect(upload.status).toBe(201);
    attachmentId = upload.data.attachmentId;

    const created = await apiRequest<TicketWithThread>({
      method: 'POST',
      path: '/api/support/tickets',
      user: owner,
      body: {
        category: 'bug',
        message: `The chart is blank ${RUN}`,
        providedName: 'Casey',
        appVersion: '1.9.1187',
        platform: 'web',
        route: '/budgets',
        attachmentIds: [attachmentId],
      },
      testName: 'support-staff-create',
    });
    expect(created.status).toBe(201);
    ticketId = created.data.ticket.id;
  });

  test('GET /tickets/:id: the whole thread with the owner, the attachment’s owner and no path, and the read wrote viewed_by_staff', async () => {
    const res = await readThread(ticketId);

    expect(res.status).toBe(200);
    expect(StaffThreadSchema.safeParse(res.data).success).toBe(true);
    expect(res.data.ticket).toMatchObject({
      id: ticketId,
      userId: pgOwner,
      userEmail: owner.email,
      status: 'open',
      subject: `The chart is blank ${RUN}`,
    });
    expect(res.data.ticket.context.userAgent).toBeTruthy();
    expect(res.data.messages).toHaveLength(1);
    expect(res.data.messages[0]).toMatchObject({
      authorRole: 'user',
      visibility: 'public',
      authorUserId: pgOwner,
    });
    expect(res.data.attachments).toEqual([
      expect.objectContaining({ id: attachmentId, userId: pgOwner }),
    ]);
    expect(JSON.stringify(res.data)).not.toContain('support/');

    const kinds = (await ownerEvents(ticketId)).map((e) => e.kind);
    expect(kinds.slice(0, 2)).toEqual(['created', 'email_sent']);
    expect(kinds.at(-1)).toBe('viewed_by_staff');
    const viewed = (await ownerEvents(ticketId)).at(-1)!;
    expect(viewed.actor).toBe(pgStaff);
    // The response carries the events up to the moment of the read: the
    // event this read wrote is in it too (same transaction).
    expect(res.data.events.map((e) => e.kind).at(-1)).toBe('viewed_by_staff');
  });

  test('GET /tickets/:id: an unknown ticket and a malformed id are 404 NOT_FOUND', async () => {
    const unknown = await readThread(randomUUID());
    expect(unknown.status).toBe(404);
    expect(unknown.data as ErrorBody).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });

    const malformed = await readThread('not-a-uuid');
    expect(malformed.status).toBe(404);
    expect(malformed.data.code).toBe('NOT_FOUND');
  });

  test('a public reply: 201 { message, status: pending }, first_response_at stamped, both events, the owner email attempted after the commit', async () => {
    const res = await staffReply(ticketId, {
      body: `We are on it ${RUN}`,
      visibility: 'public',
    });

    expect(res.status).toBe(201);
    expect(StaffMessageResponseSchema.safeParse(res.data).success).toBe(true);
    expect(res.data.message).toMatchObject({
      ticketId,
      authorRole: 'staff',
      authorUserId: pgStaff,
      visibility: 'public',
      body: `We are on it ${RUN}`,
    });
    expect(res.data.status).toBe('pending');
    publicMessageId = res.data.message.id;

    const row = await ownerTicketRow(ticketId);
    expect(row.status).toBe('pending');
    expect(row.first_response_at).not.toBeNull();

    // The reply's two events are written in ONE transaction and share its
    // `created_at` (`now()` is the transaction's start), so their relative
    // order is by id; the email event is a later transaction and comes last.
    const events = await ownerEvents(ticketId);
    const tail = events.slice(-3);
    const inTransaction = tail
      .slice(0, 2)
      .sort((a, b) => a.kind.localeCompare(b.kind));
    expect(inTransaction.map((e) => [e.kind, e.actor, e.data])).toEqual([
      ['message_added', pgStaff, { messageId: publicMessageId }],
      ['status_changed', pgStaff, { from: 'open', to: 'pending' }],
    ]);
    expect(tail[2]!.kind).toBe('email_sent');
    expect(tail[2]!.actor).toBe(pgStaff);
    expect(tail[2]!.data).toMatchObject({
      idempotencyKey: `support:message:${publicMessageId}`,
      ok: false,
      emailId: null,
    });

    // A2, R3: the owner's in-app row, written after the commit, carrying
    // the ticket id; the staff member (whose token made the request) has none.
    expect(await supportReplyNotifications(pgOwner)).toEqual([
      { data: { ticketId } },
    ]);
    expect(await supportReplyNotifications(pgStaff)).toEqual([]);
  });

  test('the owner’s thread shows the public reply and pending', async () => {
    const res = await ownerThread(ticketId);

    expect(res.status).toBe(200);
    expect(res.data.ticket.status).toBe('pending');
    expect(res.data.ticket.firstResponseAt).not.toBeNull();
    expect(res.data.messages.map((m) => m.body)).toEqual([
      `The chart is blank ${RUN}`,
      `We are on it ${RUN}`,
    ]);
    expect(JSON.stringify(res.data)).not.toContain('visibility');
  });

  test('an internal note: 201 with the status unchanged, one message_added event, no email event, never in the owner’s thread', async () => {
    const before = (await ownerEvents(ticketId)).length;

    const res = await staffReply(ticketId, {
      body: `D3 resize race again ${RUN}`,
      visibility: 'internal',
    });

    expect(res.status).toBe(201);
    expect(res.data.message.visibility).toBe('internal');
    expect(res.data.status).toBe('pending');
    noteId = res.data.message.id;

    const events = await ownerEvents(ticketId);
    expect(events).toHaveLength(before + 1);
    expect(events.at(-1)).toMatchObject({
      kind: 'message_added',
      actor: pgStaff,
      data: { messageId: noteId },
    });
    expect(
      events.some(
        (e) =>
          e.kind === 'email_sent' &&
          e.data?.idempotencyKey === `support:message:${noteId}`,
      ),
    ).toBe(false);

    const ownerView = await ownerThread(ticketId);
    expect(JSON.stringify(ownerView.data)).not.toContain(
      `D3 resize race again ${RUN}`,
    );
    // No in-app notification for a note (A2, R3): still the one public row.
    expect(await supportReplyNotifications(pgOwner)).toHaveLength(1);

    const staffView = await readThread(ticketId);
    expect(staffView.data.messages.map((m) => m.visibility)).toEqual([
      'public',
      'public',
      'internal',
    ]);
  });

  test('a second public reply does not move first_response_at', async () => {
    const before = (await ownerTicketRow(ticketId)).first_response_at;
    const res = await staffReply(ticketId, {
      body: `Any update? ${RUN}`,
      visibility: 'public',
    });
    expect(res.status).toBe(201);
    expect((await ownerTicketRow(ticketId)).first_response_at).toEqual(before);
  });

  test('a body that fails the staff schema is 400 Invalid input with nothing written', async () => {
    const before = (await ownerEvents(ticketId)).length;
    for (const body of [
      { body: 'x' },
      { body: 'x', visibility: 'secret' },
      { body: 'x', visibility: 'public', status: 'solved' },
    ]) {
      const res = await staffReply(ticketId, body);
      expect(res.status).toBe(400);
      expect(res.data.error).toBe('Invalid input');
    }
    expect((await ownerEvents(ticketId)).length).toBe(before);
  });

  test('a reply on an unknown ticket is 404 NOT_FOUND (the zero-row write)', async () => {
    const res = await staffReply(randomUUID(), {
      body: 'x',
      visibility: 'public',
    });
    expect(res.status).toBe(404);
    expect(res.data as ErrorBody).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
  });

  test('PATCH subject and category: 200 { ticket } with one event per field', async () => {
    const res = await patchTicket(ticketId, {
      subject: `Blank chart on budgets ${RUN}`,
      category: 'account',
    });

    expect(res.status).toBe(200);
    expect(PatchTicketResponseSchema.safeParse(res.data).success).toBe(true);
    expect(res.data.ticket).toMatchObject({
      id: ticketId,
      subject: `Blank chart on budgets ${RUN}`,
      category: 'account',
      status: 'pending',
      userEmail: owner.email,
    });
    // One transaction, one `created_at`: compare the two events as a set.
    const tail = (await ownerEvents(ticketId))
      .slice(-2)
      .sort((a, b) => a.kind.localeCompare(b.kind));
    expect(tail.map((e) => [e.kind, e.data])).toEqual([
      ['category_changed', { from: 'bug', to: 'account' }],
      [
        'subject_changed',
        {
          from: `The chart is blank ${RUN}`,
          to: `Blank chart on budgets ${RUN}`,
        },
      ],
    ]);
  });

  test('PATCH status solved stamps solved_at; closed stamps closed_at; each writes its event', async () => {
    const solved = await patchTicket(ticketId, { status: 'solved' });
    expect(solved.status).toBe(200);
    expect(solved.data.ticket.status).toBe('solved');
    expect(solved.data.ticket.solvedAt).not.toBeNull();
    expect(solved.data.ticket.closedAt).toBeNull();

    const closed = await patchTicket(ticketId, { status: 'closed' });
    expect(closed.status).toBe(200);
    expect(closed.data.ticket.status).toBe('closed');
    expect(closed.data.ticket.closedAt).not.toBeNull();

    const row = await ownerTicketRow(ticketId);
    expect(row.status).toBe('closed');
    expect(row.solved_at).not.toBeNull();
    expect(row.closed_at).not.toBeNull();

    const tail = (await ownerEvents(ticketId)).slice(-2);
    expect(tail.map((e) => e.data)).toEqual([
      { from: 'pending', to: 'solved' },
      { from: 'solved', to: 'closed' },
    ]);
  });

  test('PATCH with an unchanged value is 200 and writes no event; an empty patch is 400', async () => {
    const before = (await ownerEvents(ticketId)).length;

    const same = await patchTicket(ticketId, { category: 'account' });
    expect(same.status).toBe(200);
    expect((await ownerEvents(ticketId)).length).toBe(before);

    const empty = await patchTicket(ticketId, {});
    expect(empty.status).toBe(400);
    expect(empty.data.error).toBe('Invalid input');
  });

  test('PATCH on an unknown ticket is 404 NOT_FOUND', async () => {
    const res = await patchTicket(randomUUID(), { status: 'open' });
    expect(res.status).toBe(404);
    expect(res.data.code).toBe('NOT_FOUND');
  });

  test('GET /users/:userId/tickets: the owner’s history; a malformed id is 404', async () => {
    const res = await staffCall<StaffUserTickets>(staff, {
      method: 'GET',
      path: `${BASE}/users/${pgOwner}/tickets`,
    });
    expect(res.status).toBe(200);
    expect(res.data.tickets.map((t) => t.id)).toEqual([ticketId]);
    expect(res.data.tickets[0]).toMatchObject({
      userId: pgOwner,
      userEmail: owner.email,
      isPremium: false,
    });
    expect(res.data.tickets[0]!.lastMessageAt).not.toBeNull();

    const malformed = await staffCall(staff, {
      method: 'GET',
      path: `${BASE}/users/not-a-uuid/tickets`,
    });
    expect(malformed.status).toBe(404);
    expect(malformed.data.code).toBe('NOT_FOUND');
  });

  test('GET /stats counts this suite’s tickets among the totals', async () => {
    const res = await staffCall<StaffStats>(staff, {
      method: 'GET',
      path: `${BASE}/stats`,
    });
    expect(res.status).toBe(200);
    expect(StaffStatsSchema.safeParse(res.data).success).toBe(true);
    expect(res.data.byStatus.closed).toBeGreaterThanOrEqual(1);
    expect(res.data.byCategory.account).toBeGreaterThanOrEqual(1);
    expect(res.data.byCategory[BULK_CATEGORY]).toBeGreaterThanOrEqual(
      STAFF_QUEUE_PAGE_SIZE + 2,
    );
  });

  test('GET the attachment: the bytes with the row’s mime; an unknown attachment is 404', async () => {
    const path = `${BASE}/tickets/${ticketId}/attachments/${attachmentId}`;
    const res = await fetch(`${TEST_BASE_URL}${path}`, {
      headers: { Authorization: `Bearer ${staff.token}`, ...KEYED },
    });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('image/png');
    expect(res.headers.get('cache-control')).toBe(
      'private, max-age=86400, immutable',
    );
    expect(Buffer.from(await res.arrayBuffer()).equals(PNG)).toBe(true);

    const unknown = await staffCall(staff, {
      method: 'GET',
      path: `${BASE}/tickets/${ticketId}/attachments/${randomUUID()}`,
    });
    expect(unknown.status).toBe(404);
    expect(unknown.data).toEqual({
      error: 'Attachment not found',
      code: 'NOT_FOUND',
    });
  });
});

describe('the queue (R13, decision 3)', () => {
  test('pages by 50 with no gap and no overlap, newest first, and the filter narrows it', async () => {
    const first = await queue(`?category=${BULK_CATEGORY}`);
    expect(first.status).toBe(200);
    expect(first.data.rows).toHaveLength(STAFF_QUEUE_PAGE_SIZE);
    expect(first.data.nextCursor).not.toBeNull();
    expect(first.data.rows.every((r) => r.category === BULK_CATEGORY)).toBe(
      true,
    );

    const second = await queue(
      `?category=${BULK_CATEGORY}&cursor=${first.data.nextCursor}`,
    );
    expect(second.status).toBe(200);
    expect(second.data.rows.length).toBeGreaterThanOrEqual(2);

    const firstIds = first.data.rows.map((r) => r.id);
    const secondIds = second.data.rows.map((r) => r.id);
    expect(firstIds.filter((id) => secondIds.includes(id))).toEqual([]);

    const bulkIds = await sql<Array<{ id: string }>>`
      SELECT id FROM support_tickets WHERE user_id = ${bulkUserId}::uuid
    `;
    const seen = new Set([...firstIds, ...secondIds]);
    expect(bulkIds.every((r) => seen.has(r.id))).toBe(true);

    const ordered = [...first.data.rows, ...second.data.rows].map(
      (r) => r.createdAt,
    );
    expect(ordered).toEqual([...ordered].sort().reverse());
  });

  test('filters by status too, and rows carry the owner’s email and isPremium from the capsule', async () => {
    const res = await queue(`?status=open&category=${BULK_CATEGORY}`);
    expect(res.status).toBe(200);
    expect(res.data.rows.length).toBeGreaterThan(0);
    expect(res.data.rows.every((r) => r.status === 'open')).toBe(true);
    const bulkRow = res.data.rows.find((r) => r.userId === bulkUserId);
    expect(bulkRow).toMatchObject({ userEmail: BULK_EMAIL, isPremium: true });
    expect(JSON.stringify(res.data)).not.toContain('"context"');
  });

  test('a cursor this API did not issue is 400 CURSOR_INVALID; one that is not base64url, or an unknown filter, is 400 Invalid input', async () => {
    const forged = Buffer.from(
      `2026-09-05T12:00:00.000Z|${randomUUID()}`,
    ).toString('base64url');
    const res = await queue(`?cursor=${forged}`);
    expect(res.status).toBe(400);
    expect(res.data as ErrorBody).toEqual({
      error: 'The queue cursor is not one this API issued',
      code: 'CURSOR_INVALID',
    });

    const notBase64url = await queue('?cursor=abc%2Bdef');
    expect(notBase64url.status).toBe(400);
    expect(notBase64url.data.error).toBe('Invalid input');

    const unknownFilter = await queue('?userId=abc');
    expect(unknownFilter.status).toBe(400);
    expect(unknownFilter.data.error).toBe('Invalid input');
  });
});

describe('the revoke (S5)', () => {
  test('after fn_set_staff(email, false, ...) the very next request is 403 NOT_STAFF', async () => {
    await sql`SELECT * FROM fn_set_staff(${staff.email}, false, 'c2-test', 'revoked')`;

    const res = await queue();
    expect(res.status).toBe(403);
    expect(res.data as ErrorBody).toEqual({
      error: 'Staff access required',
      code: 'NOT_STAFF',
    });
  });
});
