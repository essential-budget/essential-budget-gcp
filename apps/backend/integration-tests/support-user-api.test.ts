/**
 * `/api/support` against the running backend (support tickets A1, slice
 * C.1; spec §7, §9, §10; milestone R6 to R11, R14, R15). The unit test
 * proves the wiring with fakes; this file proves the chain end to end, the
 * part no fake can claim: the real `requireAuth`, the real Redis counter,
 * the real Postgres predicates, the real filesystem storage driver, and the
 * real notify service running after the commit.
 *
 *   - PERSONA A / B on every route: B is 404 on A's ticket, message and
 *     attachment ids; A's create naming B's staged attachment is 400 with
 *     nothing written.
 *   - TRANSITIONS (D43) through the API: a reply on `open` stays open, on
 *     `pending` and `solved` reopens, on `closed` is 409 `TICKET_CLOSED`
 *     with nothing written.
 *   - A STAFF INTERNAL NOTE (written through the repository as staff) never
 *     appears in A's thread; a public staff reply does.
 *   - THE CAPSULE is in the 201 body, keyed exactly as the schema, with no
 *     stack.
 *   - ATTACHMENTS: sniffed (PNG bytes labelled JPEG are 400), bound on
 *     create, streamed back with the row's mime, no path in any response.
 *   - THE LIMIT: the 11th create in a day is 429 with `Retry-After`.
 *   - THE EMAILS: the cluster has `SUPPORT_TEAM_EMAIL` and no Resend key, so
 *     every team email is attempted after the commit, fails, and is recorded
 *     as an `email_sent` event with `ok: false` and the spec's key while the
 *     request still answers 201 (R14).
 *   - THE BETA GATE (support modal A2, R2, S8): a signed-in user without the
 *     `support` flag is `403 Feature not available` on the router (the row
 *     `requireAuth` created is refused by `requireBetaFeature`); with the
 *     flag, 200. The fixture grants the flag to its personas the way the
 *     operator SQL does.
 *
 * Runs under `bun run test:integration` (the distributed runner exports
 * `SUPPORT_TEAM_EMAIL` and `RECEIPT_STORAGE_DIR` to the backend instances;
 * `NODE_ENV=test` keeps bun from loading `.env.local`). The staff persona
 * is a plain `users` row flagged with `fn_set_staff` on the test connection
 * (the `support-repository` shape); it never calls the API here.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import type {
  CreateMessageResponse,
  SupportProfile,
  TicketList,
  TicketWithThread,
  UploadAttachmentResponse,
} from '@my-eb-app/shared/schemas/support';
import {
  SUPPORT_CONTEXT_FIELDS,
  SupportContextSchema,
} from '@my-eb-app/shared/schemas/support';
import { sql } from '../src/db/config';
import { createSupportRepository } from '../src/repositories/support.repository';
import { RATE_LIMITS } from '../src/utils/rate-limiter';
import {
  cleanupTestUsers,
  createTestUser,
  type TestUser,
} from './utils/test-auth';
import { apiRequest, db, redis, TEST_BASE_URL } from './utils/test-helpers';

const RUN = randomUUID().slice(0, 8);
/** The gate's refusal, rendered by the app's `onError` (A2 ground truth §2). */
const FEATURE_NOT_AVAILABLE = {
  error: 'Feature not available',
  code: 'AUTH_ERROR',
  message: 'Feature not available',
};

let userA: TestUser;
let userB: TestUser;
let userC: TestUser;
let pgUserA: string;
let pgUserB: string;
let pgUserC: string;
let staffId: string;
const STAFF_EMAIL = `support-api-staff-${RUN}@example.com`;

const repo = createSupportRepository();

/** The refusal envelope's fields, all optional so a success body types too. */
interface ErrorBody {
  error?: string;
  code?: string;
  message?: string;
  ticketId?: string;
  details?: unknown;
}

/** Real-looking headers followed by padding, long enough for the 100-char base64 floor. */
function withHeader(header: number[], length = 160): Buffer {
  const bytes = Buffer.alloc(length, 0x41);
  Buffer.from(header).copy(bytes);
  return bytes;
}
const PNG = withHeader([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPEG = withHeader([0xff, 0xd8, 0xff, 0xe0]);

function createBody(message: string, extra: Record<string, unknown> = {}) {
  return {
    category: 'bug',
    message,
    appVersion: '1.9.1187',
    platform: 'web',
    route: '/budgets',
    ...extra,
  };
}

function createTicket(user: TestUser | undefined, body: unknown) {
  return apiRequest<TicketWithThread & ErrorBody>({
    method: 'POST',
    path: '/api/support/tickets',
    user,
    body,
    headers: { 'User-Agent': `support-api-test/${RUN}` },
    testName: 'support-create',
  });
}

function listTickets(user: TestUser | undefined) {
  return apiRequest<TicketList & ErrorBody>({
    method: 'GET',
    path: '/api/support/tickets',
    user,
    testName: 'support-list',
  });
}

function readTicket(user: TestUser | undefined, ticketId: string) {
  return apiRequest<TicketWithThread & ErrorBody>({
    method: 'GET',
    path: `/api/support/tickets/${ticketId}`,
    user,
    testName: 'support-read',
  });
}

function reply(user: TestUser | undefined, ticketId: string, body: unknown) {
  return apiRequest<CreateMessageResponse & ErrorBody>({
    method: 'POST',
    path: `/api/support/tickets/${ticketId}/messages`,
    user,
    body,
    testName: 'support-reply',
  });
}

function upload(user: TestUser | undefined, bytes: Buffer, mimeType: string) {
  return apiRequest<UploadAttachmentResponse & ErrorBody>({
    method: 'POST',
    path: '/api/support/attachments',
    user,
    body: { imageBase64: bytes.toString('base64'), mimeType },
    testName: 'support-upload',
  });
}

function profile(user: TestUser | undefined) {
  return apiRequest<SupportProfile & ErrorBody>({
    method: 'GET',
    path: '/api/support/profile',
    user,
    testName: 'support-profile',
  });
}

async function pgUserIdFor(user: TestUser): Promise<string> {
  const [row] = await sql<Array<{ id: string }>>`
    SELECT id FROM users WHERE firebase_uid = ${user.uid}
  `;
  if (!row) throw new Error(`no users row for ${user.uid}`);
  return row.id;
}

async function ticketCount(pgUserId: string): Promise<number> {
  const [row] = await sql<Array<{ count: number }>>`
    SELECT count(*)::int AS count FROM support_tickets WHERE user_id = ${pgUserId}::uuid
  `;
  return row!.count;
}

async function messageCount(
  ticketId: string,
  pgUserId: string,
): Promise<number> {
  const [row] = await sql<Array<{ count: number }>>`
    SELECT count(*)::int AS count
    FROM support_messages m
    WHERE m.ticket_id = ${ticketId}::uuid
      AND EXISTS (
        SELECT 1 FROM support_tickets t
        WHERE t.id = m.ticket_id AND t.user_id = ${pgUserId}::uuid
      )
  `;
  return row!.count;
}

async function events(
  ticketId: string,
  pgUserId: string,
): Promise<Array<{ kind: string; data: Record<string, unknown> | null }>> {
  return sql<Array<{ kind: string; data: Record<string, unknown> | null }>>`
    SELECT e.kind, e.data
    FROM support_ticket_events e
    JOIN support_tickets t ON t.id = e.ticket_id
    WHERE e.ticket_id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
    ORDER BY e.created_at, e.id
  `;
}

async function setStatus(
  ticketId: string,
  pgUserId: string,
  status: string,
): Promise<void> {
  await sql`
    UPDATE support_tickets SET status = ${status}
    WHERE id = ${ticketId}::uuid AND user_id = ${pgUserId}::uuid
  `;
}

beforeAll(async () => {
  userA = await createTestUser({ displayName: `Support A ${RUN}` });
  userB = await createTestUser({ displayName: `Support B ${RUN}` });
  userC = await createTestUser({ displayName: `Support C ${RUN}` });
  // The first authenticated request creates the users row (requireAuth),
  // and the beta gate then refuses it: a new account has no `support` flag
  // (A2, R2). The profile read is the cheapest route for that.
  for (const user of [userA, userB, userC]) {
    const gated = await profile(user);
    expect(gated.status).toBe(403);
    expect(gated.data as ErrorBody).toEqual(FEATURE_NOT_AVAILABLE);
  }
  pgUserA = await pgUserIdFor(userA);
  pgUserB = await pgUserIdFor(userB);
  pgUserC = await pgUserIdFor(userC);
  // The fixture grants the flag (S8); the profile must be empty for a new
  // account.
  for (const [user, pgUserId] of [
    [userA, pgUserA],
    [userB, pgUserB],
    [userC, pgUserC],
  ] as const) {
    await db.setBetaFeatureByPgUserId(pgUserId, 'support', true);
    const res = await profile(user);
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ providedName: null });
  }
  await redis.clearRateLimits(`support:*:${pgUserA}`);
  await redis.clearRateLimits(`support:*:${pgUserB}`);
  await redis.clearRateLimits(`support:*:${pgUserC}`);

  staffId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${staffId}, ${`firebase_${staffId}`}, ${STAFF_EMAIL})
  `;
  await sql`SELECT * FROM fn_set_staff(${STAFF_EMAIL}, true, 'c1-test', 'staff persona')`;
});

afterAll(async () => {
  const ids = [pgUserA, pgUserB, pgUserC, staffId].filter(Boolean);
  await sql`DELETE FROM users WHERE id = ANY(${ids}::uuid[])`;
  await sql`DELETE FROM staff_audit_log WHERE target_email = ${STAFF_EMAIL}`;
  await sql`
    DELETE FROM pending_storage_deletions
    WHERE object_path LIKE ANY(${ids.map((id) => `support/${id}/%`)})
  `;
  await cleanupTestUsers([userA, userB, userC]);
  await redis.close();
});

describe('authentication', () => {
  test('every route is 401 without a token', async () => {
    const id = randomUUID();
    const responses = await Promise.all([
      createTicket(undefined, createBody('x')),
      listTickets(undefined),
      readTicket(undefined, id),
      reply(undefined, id, { body: 'x' }),
      upload(undefined, PNG, 'image/png'),
      apiRequest({
        method: 'GET',
        path: `/api/support/tickets/${id}/attachments/${id}`,
        testName: 'support-stream',
      }),
      profile(undefined),
    ]);
    expect(responses.map((r) => r.status)).toEqual([
      401, 401, 401, 401, 401, 401, 401,
    ]);
  });

  test('GET /tickets is 403 Feature not available without the support flag and 200 with it (A2, R2, S8)', async () => {
    await db.setBetaFeatureByPgUserId(pgUserB, 'support', false);
    try {
      const gated = await listTickets(userB);
      expect(gated.status).toBe(403);
      expect(gated.data as ErrorBody).toEqual(FEATURE_NOT_AVAILABLE);
      // The gate answers on every route, not only the list.
      const gatedCreate = await createTicket(userB, createBody(`gated ${RUN}`));
      expect(gatedCreate.status).toBe(403);
      expect(gatedCreate.data as ErrorBody).toEqual(FEATURE_NOT_AVAILABLE);
      expect(await ticketCount(pgUserB)).toBe(0);
    } finally {
      await db.setBetaFeatureByPgUserId(pgUserB, 'support', true);
    }

    const open = await listTickets(userB);
    expect(open.status).toBe(200);
    expect(open.data).toEqual({ tickets: [] });
  });
});

describe('create, list, read (R6, R7, R9, R11, R14)', () => {
  let ticketId: string;
  let attachmentId: string;

  test('A stages a PNG: 201 with the id, the sniffed mime and the size, and no path', async () => {
    const res = await upload(userA, PNG, 'image/png');

    expect(res.status).toBe(201);
    expect(res.data).toEqual({
      attachmentId: expect.any(String),
      mime: 'image/png',
      sizeBytes: PNG.length,
    });
    expect(JSON.stringify(res.data)).not.toContain('support/');
    attachmentId = res.data.attachmentId;
  });

  test('A creates a ticket with the attachment: 201 { ticket, messages, attachments } and the rows behind it', async () => {
    const res = await createTicket(
      userA,
      createBody(`  The   chart is blank ${RUN}  `, {
        providedName: 'Casey',
        attachmentIds: [attachmentId],
      }),
    );

    expect(res.status).toBe(201);
    ticketId = res.data.ticket.id;
    expect(res.data.ticket).toMatchObject({
      category: 'bug',
      status: 'open',
      subject: `The chart is blank ${RUN}`,
      providedName: 'Casey',
      source: 'modal',
      firstResponseAt: null,
    });
    expect(res.data.messages).toHaveLength(1);
    expect(res.data.messages[0]).toMatchObject({
      ticketId,
      authorRole: 'user',
      body: `The   chart is blank ${RUN}`,
    });
    expect(res.data.attachments).toEqual([
      expect.objectContaining({
        id: attachmentId,
        ticketId,
        messageId: res.data.messages[0]!.id,
        mime: 'image/png',
      }),
    ]);
    expect(JSON.stringify(res.data)).not.toContain('support/');

    expect(await ticketCount(pgUserA)).toBe(1);
    expect(await messageCount(ticketId, pgUserA)).toBe(1);
    const [bound] = await sql<Array<{ ticket_id: string | null }>>`
      SELECT ticket_id FROM support_attachments
      WHERE id = ${attachmentId}::uuid AND user_id = ${pgUserA}::uuid
    `;
    expect(bound?.ticket_id).toBe(ticketId);
  });

  test('the capsule in the 201 body is keyed exactly as the schema, from the request, with no stack', async () => {
    const res = await readTicket(userA, ticketId);
    const { context } = res.data.ticket;

    expect(SupportContextSchema.safeParse(context).success).toBe(true);
    expect(Object.keys(context).sort()).toEqual(
      [...SUPPORT_CONTEXT_FIELDS, '_degraded'].sort(),
    );
    expect(context.appVersion).toBe('1.9.1187');
    expect(context.platform).toBe('web');
    expect(context.route).toBe('/budgets');
    expect(context.userAgent).toBe(`support-api-test/${RUN}`);
    expect(context.isPremium).toBe(false);
    expect(context.accountAgeDays).toBe(0);
    expect(context.plaidLinked).toBe(false);
    expect(context.budgetCount).toBe(0);
    expect(context.receiptCount).toBe(0);
    expect(context.recentErrors).toEqual([]);
    expect(context._degraded).toEqual([]);
    expect(JSON.stringify(context)).not.toMatch(/stack/i);
  });

  test('the team email ran after the commit: an email_sent event with the created key, ok: false (no Resend here), and the request was still 201', async () => {
    const kinds = await events(ticketId, pgUserA);

    expect(kinds.map((e) => e.kind)).toEqual(['created', 'email_sent']);
    expect(kinds[1]!.data).toMatchObject({
      idempotencyKey: `support:ticket:${ticketId}:created`,
      ok: false,
      emailId: null,
    });
    expect(typeof kinds[1]!.data!.error).toBe('string');
  });

  test('GET /tickets: A lists it, B lists nothing', async () => {
    const a = await listTickets(userA);
    expect(a.status).toBe(200);
    expect(a.data.tickets.map((t) => t.id)).toEqual([ticketId]);

    const b = await listTickets(userB);
    expect(b.status).toBe(200);
    expect(b.data.tickets).toEqual([]);
  });

  test('GET /tickets/:id: B is 404 NOT_FOUND on A’s ticket; a malformed id is 404 too', async () => {
    const b = await readTicket(userB, ticketId);
    expect(b.status).toBe(404);
    expect(b.data as ErrorBody).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });

    const malformed = await readTicket(userA, 'not-a-uuid');
    expect(malformed.status).toBe(404);
    expect(malformed.data.code).toBe('NOT_FOUND');
  });

  test('a staff internal note never reaches A’s thread; a public staff reply does', async () => {
    const note = await repo.addStaffMessage(staffId, ticketId, {
      body: `internal ${RUN}`,
      visibility: 'internal',
    });
    expect(note).not.toBeNull();
    const publicReply = await repo.addStaffMessage(staffId, ticketId, {
      body: `public ${RUN}`,
      visibility: 'public',
    });
    expect(publicReply).not.toBeNull();

    const res = await readTicket(userA, ticketId);
    expect(res.status).toBe(200);
    const bodies = res.data.messages.map((m) => m.body);
    expect(bodies).toEqual([`The   chart is blank ${RUN}`, `public ${RUN}`]);
    expect(JSON.stringify(res.data)).not.toContain(`internal ${RUN}`);
    expect(JSON.stringify(res.data)).not.toContain('visibility');
    expect(res.data.ticket.status).toBe('pending');
    expect(res.data.ticket.firstResponseAt).not.toBeNull();
  });

  test('GET the attachment: A streams the bytes with the row’s mime; B is 404', async () => {
    const path = `/api/support/tickets/${ticketId}/attachments/${attachmentId}`;
    const url = `${TEST_BASE_URL}${path}`;

    const a = await fetch(url, {
      headers: { Authorization: `Bearer ${userA.token}` },
    });
    expect(a.status).toBe(200);
    expect(a.headers.get('content-type')).toBe('image/png');
    expect(a.headers.get('cache-control')).toBe(
      'private, max-age=86400, immutable',
    );
    expect(Buffer.from(await a.arrayBuffer()).equals(PNG)).toBe(true);

    const b = await apiRequest<ErrorBody>({
      method: 'GET',
      path,
      user: userB,
      testName: 'support-stream-b',
    });
    expect(b.status).toBe(404);
    expect(b.data.code).toBe('NOT_FOUND');
  });

  test('a create naming B’s staged attachment is 400 ATTACHMENT_INVALID and writes nothing for A', async () => {
    const staged = await upload(userB, PNG, 'image/png');
    expect(staged.status).toBe(201);
    const before = await ticketCount(pgUserA);

    const res = await createTicket(
      userA,
      createBody(`steal ${RUN}`, { attachmentIds: [staged.data.attachmentId] }),
    );

    expect(res.status).toBe(400);
    expect(res.data.code).toBe('ATTACHMENT_INVALID');
    expect(await ticketCount(pgUserA)).toBe(before);
    const [row] = await sql<
      Array<{ ticket_id: string | null; user_id: string }>
    >`
      SELECT ticket_id, user_id FROM support_attachments
      WHERE id = ${staged.data.attachmentId}::uuid
    `;
    expect(row).toEqual({ ticket_id: null, user_id: pgUserB });
  });

  test('PNG bytes labelled image/jpeg are 400 ATTACHMENT_REJECTED with no row; a real JPEG is accepted', async () => {
    const rejected = await upload(userA, PNG, 'image/jpeg');
    expect(rejected.status).toBe(400);
    expect(rejected.data.code).toBe('ATTACHMENT_REJECTED');

    const accepted = await upload(userA, JPEG, 'image/jpeg');
    expect(accepted.status).toBe(201);
    expect(accepted.data.mime).toBe('image/jpeg');

    const [row] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_attachments
      WHERE user_id = ${pgUserA}::uuid AND ticket_id IS NULL
    `;
    expect(row!.count).toBe(1);
  });

  test('a body the user may not set (status) is 400 Invalid input before any write', async () => {
    const before = await ticketCount(pgUserA);
    const res = await createTicket(
      userA,
      createBody(`sneaky ${RUN}`, { status: 'solved' }),
    );

    expect(res.status).toBe(400);
    expect(res.data.error).toBe('Invalid input');
    expect(await ticketCount(pgUserA)).toBe(before);
  });
});

describe('replies and the D43 transitions (R8, R14)', () => {
  let ticketId: string;

  beforeAll(async () => {
    const res = await createTicket(userA, createBody(`transitions ${RUN}`));
    expect(res.status).toBe(201);
    ticketId = res.data.ticket.id;
  });

  test('a reply on an open ticket: 201 { message, attachments, status: open }, the rows and the email event', async () => {
    const res = await reply(userA, ticketId, { body: `still broken ${RUN}` });

    expect(res.status).toBe(201);
    expect(res.data).toEqual({
      message: expect.objectContaining({
        ticketId,
        authorRole: 'user',
        body: `still broken ${RUN}`,
      }),
      attachments: [],
      status: 'open',
    });
    expect(await messageCount(ticketId, pgUserA)).toBe(2);
    const kinds = (await events(ticketId, pgUserA)).map((e) => e.kind);
    expect(kinds).toEqual([
      'created',
      'email_sent',
      'message_added',
      'email_sent',
    ]);
    const last = (await events(ticketId, pgUserA)).at(-1)!;
    expect(last.data).toMatchObject({
      idempotencyKey: `support:message:${res.data.message.id}`,
      ok: false,
    });
  });

  test('a reply reopens a pending ticket and a solved ticket', async () => {
    await setStatus(ticketId, pgUserA, 'pending');
    const fromPending = await reply(userA, ticketId, { body: `again ${RUN}` });
    expect(fromPending.status).toBe(201);
    expect(fromPending.data.status).toBe('open');

    await setStatus(ticketId, pgUserA, 'solved');
    const fromSolved = await reply(userA, ticketId, {
      body: `not fixed ${RUN}`,
    });
    expect(fromSolved.status).toBe(201);
    expect(fromSolved.data.status).toBe('open');

    const read = await readTicket(userA, ticketId);
    expect(read.data.ticket.status).toBe('open');
    const statusChanges = (await events(ticketId, pgUserA))
      .filter((e) => e.kind === 'status_changed')
      .map((e) => e.data);
    expect(statusChanges).toEqual([
      { from: 'pending', to: 'open' },
      { from: 'solved', to: 'open' },
    ]);
  });

  test('a reply on a closed ticket is 409 TICKET_CLOSED { ticketId } with nothing written', async () => {
    await setStatus(ticketId, pgUserA, 'closed');
    const before = await messageCount(ticketId, pgUserA);
    const eventsBefore = (await events(ticketId, pgUserA)).length;

    const res = await reply(userA, ticketId, { body: `too late ${RUN}` });

    expect(res.status).toBe(409);
    expect(res.data as ErrorBody).toEqual({
      error: 'This ticket is closed; open a new one and reference it',
      code: 'TICKET_CLOSED',
      ticketId,
    });
    expect(await messageCount(ticketId, pgUserA)).toBe(before);
    expect((await events(ticketId, pgUserA)).length).toBe(eventsBefore);
    expect((await readTicket(userA, ticketId)).data.ticket.status).toBe(
      'closed',
    );
  });

  test('B is 404 NOT_FOUND replying on A’s ticket, with nothing written', async () => {
    await setStatus(ticketId, pgUserA, 'open');
    const before = await messageCount(ticketId, pgUserA);

    const res = await reply(userB, ticketId, { body: `intruder ${RUN}` });

    expect(res.status).toBe(404);
    expect(res.data as ErrorBody).toEqual({
      error: 'Ticket not found',
      code: 'NOT_FOUND',
    });
    expect(await messageCount(ticketId, pgUserA)).toBe(before);
  });

  test('a reply naming B’s staged attachment is 400 ATTACHMENT_INVALID with nothing written', async () => {
    const staged = await upload(userB, JPEG, 'image/jpeg');
    expect(staged.status).toBe(201);
    const before = await messageCount(ticketId, pgUserA);

    const res = await reply(userA, ticketId, {
      body: `with yours ${RUN}`,
      attachmentIds: [staged.data.attachmentId],
    });

    expect(res.status).toBe(400);
    expect(res.data.code).toBe('ATTACHMENT_INVALID');
    expect(await messageCount(ticketId, pgUserA)).toBe(before);
  });
});

describe('profile (R11, D47)', () => {
  test('answers the latest non-null name across the caller’s tickets', async () => {
    const first = await createTicket(
      userB,
      createBody(`first ${RUN}`, { providedName: 'Old Name' }),
    );
    expect(first.status).toBe(201);
    const second = await createTicket(
      userB,
      createBody(`second ${RUN}`, { providedName: 'New Name' }),
    );
    expect(second.status).toBe(201);
    const third = await createTicket(userB, createBody(`third ${RUN}`));
    expect(third.status).toBe(201);

    const res = await profile(userB);
    expect(res.status).toBe(200);
    expect(res.data).toEqual({ providedName: 'New Name' });
  });
});

describe('rate limit (R15)', () => {
  test('the 11th create in a day is 429 RATE_LIMITED with Retry-After, and writes nothing', async () => {
    const max = RATE_LIMITS.SUPPORT_TICKET_CREATE.maxRequests;
    expect(max).toBe(10);
    for (let i = 0; i < max; i++) {
      const res = await createTicket(userC, createBody(`fill ${i} ${RUN}`));
      expect(res.status).toBe(201);
    }
    expect(await ticketCount(pgUserC)).toBe(max);

    const res = await createTicket(userC, createBody(`eleventh ${RUN}`));

    expect(res.status).toBe(429);
    expect(res.data.code).toBe('RATE_LIMITED');
    const retryAfter = Number(res.headers.get('retry-after'));
    expect(retryAfter).toBeGreaterThan(0);
    expect(retryAfter).toBeLessThanOrEqual(
      RATE_LIMITS.SUPPORT_TICKET_CREATE.windowSeconds,
    );
    expect(await ticketCount(pgUserC)).toBe(max);

    // The counters are per scope: the ticket limit does not touch uploads.
    const stillUploads = await upload(userC, PNG, 'image/png');
    expect(stillUploads.status).toBe(201);
  });
});
