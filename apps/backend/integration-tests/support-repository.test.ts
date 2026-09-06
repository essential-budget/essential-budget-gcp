/**
 * The support repository against a real Postgres (support tickets A1, slice
 * B.2; spec §6, §7; milestone R4, R6 to R8, R11 to R13; migration 148).
 *
 * The unit test proves which statements are issued; this file proves what
 * Postgres does with them, the part no stub can claim:
 *
 *   - PERSONA A / B on every user method: B gets null or zero rows for A's
 *     ticket, message and attachment ids, and a create that names A's staged
 *     attachment writes nothing for B (the transaction rolls back).
 *   - TRANSITIONS (D43): a user reply reopens `pending` and `solved`, leaves
 *     `open` alone, and is refused on `closed` with nothing written; a public
 *     staff reply moves `open` to `pending` and stamps `first_response_at`
 *     once; staff `solved`/`closed` stamp their timestamps.
 *   - INTERNAL NOTES never reach the user-side read; the staff read sees them
 *     with their audience and writes `viewed_by_staff`.
 *   - THE STAFF ZERO-ROW WRITE: after `fn_set_staff(email, false, ...)` the
 *     same staff id reads nothing and writes nothing (S5), with no middleware
 *     in the way, because the predicate is in the SQL.
 *   - THE QUEUE pages by `(created_at, id)` with no gap and no overlap, and
 *     `stats` counts every ticket once.
 *
 * DB-direct (real Postgres; no HTTP, no emulator, no Redis: nothing here
 * publishes), the `support-account-deletion` shape: users inserted straight
 * into `users`, the staff flag set with `fn_set_staff` on the connecting
 * (owner-member) connection, everything else written through the
 * repository. Rows carry a per-run marker and are removed in `afterAll`.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_e2e \
 *     bun test --preload ./test-preload.ts integration-tests/support-repository.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import type { SupportContext } from '@my-eb-app/shared/schemas/support';
import { STAFF_QUEUE_PAGE_SIZE } from '@my-eb-app/admin-shared';
import { sql } from '../src/db/config';
import {
  createSupportRepository,
  SupportRepositoryError,
} from '../src/repositories/support.repository';

const RUN = randomUUID().slice(0, 8);
const EMAIL = (label: string) => `support-repo-${label}-${RUN}@example.com`;

const repo = createSupportRepository();

let userA: string;
let userB: string;
let staff: string;
const createdUserIds: string[] = [];

const context: SupportContext = {
  appVersion: '1.9.1187',
  platform: 'web',
  route: '/budgets',
  userAgent: 'integration-test',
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

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`firebase_${id}`}, ${EMAIL(label)})
  `;
  createdUserIds.push(id);
  return id;
}

async function stage(pgUserId: string) {
  const id = randomUUID();
  return repo.createStagedAttachment(pgUserId, {
    id,
    gcsPath: `support/${pgUserId}/${id}.png`,
    mime: 'image/png',
    sizeBytes: 10,
  });
}

async function ticketStatus(ticketId: string) {
  // row-security-ignore: test assertion as the owner
  const [row] = await sql<
    Array<{
      status: string;
      first_response_at: Date | null;
      solved_at: Date | null;
      closed_at: Date | null;
    }>
  >`
    SELECT status, first_response_at, solved_at, closed_at
    FROM support_tickets WHERE id = ${ticketId}
  `;
  return row!;
}

async function countRows(table: string, ticketId: string): Promise<number> {
  // sql-injection-ignore: table name from the test's own fixed list
  const [row] = await sql.unsafe<Array<{ count: number }>>(
    `SELECT count(*)::int AS count FROM ${table} WHERE ticket_id = $1`,
    [ticketId],
  );
  return row!.count;
}

async function eventKinds(ticketId: string): Promise<string[]> {
  // row-security-ignore: test assertion as the owner
  const rows = await sql<Array<{ kind: string }>>`
    SELECT kind FROM support_ticket_events
    WHERE ticket_id = ${ticketId}
    ORDER BY created_at, id
  `;
  return rows.map((r) => r.kind);
}

beforeAll(async () => {
  userA = await makeUser('a');
  userB = await makeUser('b');
  staff = await makeUser('staff');
  await sql`SELECT * FROM fn_set_staff(${EMAIL('staff')}, true, 'b2-test', 'staff persona')`;
});

afterAll(async () => {
  await sql`DELETE FROM users WHERE id = ANY(${createdUserIds}::uuid[])`;
  await sql`DELETE FROM staff_audit_log WHERE target_email LIKE ${'%' + RUN + '%'}`;
  await sql`DELETE FROM pending_storage_deletions WHERE object_path LIKE ${'support/%'}
    AND object_path LIKE ANY(${createdUserIds.map((id) => `support/${id}/%`)})`;
});

describe('create, list, read (R6, R7, R11): persona A vs B', () => {
  let ticketId: string;
  let attachmentId: string;

  test('A creates a ticket with a staged attachment: ticket, opening message, bound attachment, created event', async () => {
    const staged = await stage(userA);
    attachmentId = staged.id;

    const created = await repo.createTicket(userA, {
      category: 'bug',
      message: '  The   chart is blank\nafter I add a flow  ',
      providedName: 'Casey',
      context,
      attachmentIds: [attachmentId],
    });
    ticketId = created.ticket.id;

    expect(created.ticket.subject).toBe(
      'The chart is blank after I add a flow',
    );
    expect(created.ticket.status).toBe('open');
    expect(created.ticket.context).toEqual(context);
    expect(created.messages).toHaveLength(1);
    expect(created.messages[0]!.authorRole).toBe('user');
    expect(created.attachments.map((a) => a.id)).toEqual([attachmentId]);
    expect(created.attachments[0]!.ticketId).toBe(ticketId);
    expect(created.attachments[0]!.messageId).toBe(created.messages[0]!.id);
    expect(await eventKinds(ticketId)).toEqual(['created']);
  });

  test('B cannot bind A’s attachment: the create rolls back and B has no rows', async () => {
    const stagedForA = await stage(userA);

    const error = await repo
      .createTicket(userB, {
        category: 'bug',
        message: 'stealing an attachment',
        providedName: null,
        context,
        attachmentIds: [stagedForA.id],
      })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SupportRepositoryError);
    expect((error as SupportRepositoryError).code).toBe('ATTACHMENT_INVALID');
    expect(await repo.listOwn(userB)).toEqual([]);
    // A's staged row is untouched (still staged, still A's).
    // row-security-ignore: test assertion as the owner
    const [row] = await sql<
      Array<{ user_id: string; ticket_id: string | null }>
    >`
      SELECT user_id, ticket_id FROM support_attachments WHERE id = ${stagedForA.id}
    `;
    expect(row).toEqual({ user_id: userA, ticket_id: null });
    // Nothing of B's transaction survived: no message, no event for a ticket that does not exist.
    // row-security-ignore: test assertion as the owner
    const [{ count }] = await sql<Array<{ count: number }>>`
      SELECT count(*)::int AS count FROM support_messages m
      WHERE m.body = 'stealing an attachment'
    `;
    expect(count).toBe(0);
  });

  test('an already-bound or repeated attachment id is refused too', async () => {
    const bound = await repo
      .createTicket(userA, {
        category: 'bug',
        message: 'reusing a bound attachment',
        providedName: null,
        context,
        attachmentIds: [attachmentId],
      })
      .catch((e: unknown) => e);
    expect((bound as SupportRepositoryError).code).toBe('ATTACHMENT_INVALID');

    const fresh = await stage(userA);
    const repeated = await repo
      .createTicket(userA, {
        category: 'bug',
        message: 'repeating an id',
        providedName: null,
        context,
        attachmentIds: [fresh.id, fresh.id],
      })
      .catch((e: unknown) => e);
    expect((repeated as SupportRepositoryError).code).toBe(
      'ATTACHMENT_INVALID',
    );
  });

  test('listOwn: A sees the ticket, B sees nothing', async () => {
    const own = await repo.listOwn(userA);
    expect(own.map((t) => t.id)).toContain(ticketId);
    expect(await repo.listOwn(userB)).toEqual([]);
  });

  test('findOwnWithThread: A reads the thread, B gets null', async () => {
    const thread = await repo.findOwnWithThread(userA, ticketId);
    expect(thread!.ticket.id).toBe(ticketId);
    expect(thread!.messages).toHaveLength(1);
    expect(thread!.attachments.map((a) => a.id)).toEqual([attachmentId]);
    expect(await repo.findOwnWithThread(userB, ticketId)).toBeNull();
  });

  test('findOwnAttachment: A gets the row and its path, B gets null', async () => {
    const found = await repo.findOwnAttachment(userA, ticketId, attachmentId);
    expect(found!.gcsPath).toBe(`support/${userA}/${attachmentId}.png`);
    expect(found!.attachment.id).toBe(attachmentId);
    expect(
      await repo.findOwnAttachment(userB, ticketId, attachmentId),
    ).toBeNull();
  });

  test('deleteStagedAttachment removes only the caller’s staged row and the trigger enqueues its object', async () => {
    const staged = await stage(userA);
    expect(await repo.deleteStagedAttachment(userB, staged.id)).toBe(false);
    expect(await repo.deleteStagedAttachment(userA, staged.id)).toBe(true);
    // A bound one is not staged any more and cannot be deleted this way.
    expect(await repo.deleteStagedAttachment(userA, attachmentId)).toBe(false);
    // row-security-ignore: test assertion as the owner
    const [queued] = await sql<Array<{ object_path: string }>>`
      SELECT object_path FROM pending_storage_deletions
      WHERE object_path = ${`support/${userA}/${staged.id}.png`}
    `;
    expect(queued).toBeDefined();
  });

  test('latestProvidedName reads the newest name given, per caller', async () => {
    await repo.createTicket(userA, {
      category: 'question',
      message: 'second ticket, newer name',
      providedName: 'C. Newer',
      context,
      attachmentIds: [],
    });
    await repo.createTicket(userA, {
      category: 'question',
      message: 'third ticket, no name',
      providedName: null,
      context,
      attachmentIds: [],
    });
    expect(await repo.latestProvidedName(userA)).toBe('C. Newer');
    expect(await repo.latestProvidedName(userB)).toBeNull();
  });
});

describe('staff reads and writes, then the user reply transitions (R8, R12, R13)', () => {
  let ticketId: string;
  let messagesBefore: number;

  beforeAll(async () => {
    const created = await repo.createTicket(userA, {
      category: 'payment',
      message: 'I was charged twice',
      providedName: 'Casey',
      context,
      attachmentIds: [],
    });
    ticketId = created.ticket.id;
  });

  test('findThreadForStaff returns the thread with the owner and writes viewed_by_staff', async () => {
    const thread = await repo.findThreadForStaff(staff, ticketId);
    expect(thread!.ticket).toMatchObject({
      id: ticketId,
      userId: userA,
      userEmail: EMAIL('a'),
      context,
    });
    expect(thread!.messages).toHaveLength(1);
    expect(thread!.events.map((e) => e.kind)).toEqual([
      'created',
      'viewed_by_staff',
    ]);
    expect(thread!.events[1]!.actorUserId).toBe(staff);
  });

  test('an internal note is written with its audience and never reaches the user read', async () => {
    const result = await repo.addStaffMessage(staff, ticketId, {
      body: 'internal: check the Paddle log',
      visibility: 'internal',
    });
    expect(result!.message.visibility).toBe('internal');
    expect(result!.message.authorUserId).toBe(staff);
    expect(result!.ticket.status).toBe('open');
    expect(result!.ticket.previousStatus).toBe('open');
    expect((await ticketStatus(ticketId)).first_response_at).toBeNull();

    const userThread = await repo.findOwnWithThread(userA, ticketId);
    expect(userThread!.messages.map((m) => m.body)).toEqual([
      'I was charged twice',
    ]);
    const staffThread = await repo.findThreadForStaff(staff, ticketId);
    expect(staffThread!.messages.map((m) => m.visibility)).toEqual([
      'public',
      'internal',
    ]);
  });

  test('a public staff reply moves open to pending, stamps first_response_at once, carries the owner’s email, and writes both events', async () => {
    const result = await repo.addStaffMessage(staff, ticketId, {
      body: 'Refunded the duplicate charge.',
      visibility: 'public',
    });
    expect(result!.ticket).toMatchObject({
      id: ticketId,
      userId: userA,
      ownerEmail: EMAIL('a'),
      providedName: 'Casey',
      category: 'payment',
      status: 'pending',
      previousStatus: 'open',
    });
    expect(result!.ticket.ownerEmail).not.toBe(EMAIL('staff'));
    const after = await ticketStatus(ticketId);
    expect(after.status).toBe('pending');
    expect(after.first_response_at).not.toBeNull();

    const kinds = await eventKinds(ticketId);
    expect(kinds.filter((k) => k === 'message_added')).toHaveLength(2);
    expect(kinds).toContain('status_changed');

    // A second public reply on a pending ticket keeps the first response time.
    const again = await repo.addStaffMessage(staff, ticketId, {
      body: 'Anything else?',
      visibility: 'public',
    });
    expect(again!.ticket.status).toBe('pending');
    expect(again!.ticket.previousStatus).toBe('pending');
    expect((await ticketStatus(ticketId)).first_response_at).toEqual(
      after.first_response_at,
    );

    const userThread = await repo.findOwnWithThread(userA, ticketId);
    expect(userThread!.messages.map((m) => m.authorRole)).toEqual([
      'user',
      'staff',
      'staff',
    ]);
  });

  test('a user reply on pending reopens to open with a status_changed event; on open it stays open', async () => {
    const reopened = await repo.addUserMessage(userA, ticketId, {
      body: 'It happened again',
      attachmentIds: [],
    });
    expect(reopened!.status).toBe('open');
    expect((await ticketStatus(ticketId)).status).toBe('open');
    const kindsAfterReopen = await eventKinds(ticketId);
    expect(kindsAfterReopen.filter((k) => k === 'status_changed')).toHaveLength(
      2,
    );

    const stillOpen = await repo.addUserMessage(userA, ticketId, {
      body: 'and again',
      attachmentIds: [],
    });
    expect(stillOpen!.status).toBe('open');
    expect(
      (await eventKinds(ticketId)).filter((k) => k === 'status_changed'),
    ).toHaveLength(2);
  });

  test('B’s reply on A’s ticket is null and writes nothing', async () => {
    messagesBefore = await countRows('support_messages', ticketId);
    expect(
      await repo.addUserMessage(userB, ticketId, {
        body: 'not mine',
        attachmentIds: [],
      }),
    ).toBeNull();
    expect(await countRows('support_messages', ticketId)).toBe(messagesBefore);
  });

  test('patchTicket: solved stamps solved_at and a reply reopens; closed stamps closed_at and a reply is refused with nothing written', async () => {
    const solved = await repo.patchTicket(staff, ticketId, {
      status: 'solved',
    });
    expect(solved!.status).toBe('solved');
    expect(solved!.solvedAt).not.toBeNull();
    expect(solved!.userEmail).toBe(EMAIL('a'));

    const reopened = await repo.addUserMessage(userA, ticketId, {
      body: 'not solved for me',
      attachmentIds: [],
    });
    expect(reopened!.status).toBe('open');

    const closed = await repo.patchTicket(staff, ticketId, {
      status: 'closed',
      category: 'account',
      subject: 'Duplicate charge (closed)',
    });
    expect(closed!.status).toBe('closed');
    expect(closed!.closedAt).not.toBeNull();
    expect(closed!.category).toBe('account');
    expect(closed!.subject).toBe('Duplicate charge (closed)');
    const kinds = await eventKinds(ticketId);
    expect(kinds).toContain('category_changed');
    expect(kinds).toContain('subject_changed');

    const before = await countRows('support_messages', ticketId);
    const eventsBefore = (await eventKinds(ticketId)).length;
    const error = await repo
      .addUserMessage(userA, ticketId, {
        body: 'reopen please',
        attachmentIds: [],
      })
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(SupportRepositoryError);
    expect((error as SupportRepositoryError).code).toBe('TICKET_CLOSED');
    expect((error as SupportRepositoryError).ticketId).toBe(ticketId);
    expect(await countRows('support_messages', ticketId)).toBe(before);
    expect((await eventKinds(ticketId)).length).toBe(eventsBefore);
    expect((await ticketStatus(ticketId)).status).toBe('closed');
  });

  test('patchTicket with a value equal to the current one writes no event', async () => {
    const eventsBefore = (await eventKinds(ticketId)).length;
    const same = await repo.patchTicket(staff, ticketId, {
      category: 'account',
    });
    expect(same!.category).toBe('account');
    expect((await eventKinds(ticketId)).length).toBe(eventsBefore);
  });

  test('findAttachmentForStaff finds a bound attachment by ticket and id', async () => {
    const staged = await stage(userA);
    const created = await repo.createTicket(userA, {
      category: 'bug',
      message: 'with a picture',
      providedName: null,
      context,
      attachmentIds: [staged.id],
    });
    const found = await repo.findAttachmentForStaff(
      staff,
      created.ticket.id,
      staged.id,
    );
    expect(found!.gcsPath).toBe(`support/${userA}/${staged.id}.png`);
    expect(found!.attachment.userId).toBe(userA);
    // Wrong ticket for that attachment: null.
    expect(
      await repo.findAttachmentForStaff(staff, ticketId, staged.id),
    ).toBeNull();
  });

  test('recordEmailEvent writes the email_sent event', async () => {
    await repo.recordEmailEvent(ticketId, userA, {
      emailId: null,
      idempotencyKey: `support:ticket:${ticketId}:created`,
      ok: false,
      error: 'Email is not configured',
    });
    // row-security-ignore: test assertion as the owner
    const [row] = await sql<Array<{ data: Record<string, unknown> }>>`
      SELECT data FROM support_ticket_events
      WHERE ticket_id = ${ticketId} AND kind = 'email_sent'
    `;
    expect(row!.data).toEqual({
      emailId: null,
      idempotencyKey: `support:ticket:${ticketId}:created`,
      ok: false,
      error: 'Email is not configured',
    });
  });
});

describe('queue, history and stats (R13, decision 3)', () => {
  const queued: string[] = [];

  beforeAll(async () => {
    // Enough of B's tickets to need a second page, on top of A's earlier ones.
    for (let i = 0; i < STAFF_QUEUE_PAGE_SIZE + 3; i++) {
      const created = await repo.createTicket(userB, {
        category: i % 2 === 0 ? 'feedback' : 'feature_request',
        message: `queue filler ${i}`,
        providedName: null,
        context,
        attachmentIds: [],
      });
      queued.push(created.ticket.id);
    }
  });

  test('pages by (created_at, id) with no gap and no overlap', async () => {
    const first = await repo.queue(staff, {});
    expect(first.rows).toHaveLength(STAFF_QUEUE_PAGE_SIZE);
    expect(first.nextCursor).not.toBeNull();
    const second = await repo.queue(staff, { cursor: first.nextCursor! });
    expect(second.rows.length).toBeGreaterThan(0);

    const seen = [...first.rows, ...second.rows].map((r) => r.id);
    expect(new Set(seen).size).toBe(seen.length);
    for (const id of queued) expect(seen).toContain(id);

    // Newest first, and the cursor page continues strictly after the first.
    const times = [...first.rows, ...second.rows].map((r) => r.createdAt);
    for (let i = 1; i < times.length; i++) {
      expect(times[i]! <= times[i - 1]!).toBe(true);
    }
    expect(first.rows[0]!.userEmail).toBe(EMAIL('b'));
    expect(first.rows[0]!.isPremium).toBe(true);
    expect(first.rows[0]!.lastMessageAt).not.toBeNull();
    expect(Object.keys(first.rows[0]!)).not.toContain('context');
  });

  test('filters by status and category', async () => {
    const feedback = await repo.queue(staff, { category: 'feedback' });
    expect(feedback.rows.every((r) => r.category === 'feedback')).toBe(true);
    expect(feedback.rows.length).toBeGreaterThan(0);
    const closed = await repo.queue(staff, { status: 'closed' });
    expect(closed.rows.every((r) => r.status === 'closed')).toBe(true);
    expect(closed.rows.length).toBeGreaterThan(0);
  });

  test('listUserTickets is one user’s history; stats count every ticket once', async () => {
    const history = await repo.listUserTickets(staff, userB);
    expect(history.map((t) => t.id).sort()).toEqual([...queued].sort());

    const stats = await repo.stats(staff);
    const byStatus = Object.values(stats.byStatus).reduce((a, b) => a + b, 0);
    const byCategory = Object.values(stats.byCategory).reduce(
      (a, b) => a + b,
      0,
    );
    expect(byStatus).toBe(byCategory);
    expect(stats.byCategory.feedback).toBeGreaterThanOrEqual(
      Math.ceil((STAFF_QUEUE_PAGE_SIZE + 3) / 2),
    );
  });
});

describe('the staff zero-row write after fn_set_staff(false) (R4, S5)', () => {
  let ticketId: string;

  beforeAll(async () => {
    const created = await repo.createTicket(userA, {
      category: 'account',
      message: 'revoke test',
      providedName: null,
      context,
      attachmentIds: [],
    });
    ticketId = created.ticket.id;
    await sql`SELECT * FROM fn_set_staff(${EMAIL('staff')}, false, 'b2-test', 'revoked')`;
  });

  test('the same id, moments later, reads nothing and writes nothing', async () => {
    const messagesBefore = await countRows('support_messages', ticketId);
    const eventsBefore = (await eventKinds(ticketId)).length;

    expect(await repo.findThreadForStaff(staff, ticketId)).toBeNull();
    expect(
      await repo.addStaffMessage(staff, ticketId, {
        body: 'still here?',
        visibility: 'public',
      }),
    ).toBeNull();
    expect(
      await repo.patchTicket(staff, ticketId, { status: 'solved' }),
    ).toBeNull();
    expect(
      await repo.findAttachmentForStaff(staff, ticketId, randomUUID()),
    ).toBeNull();
    expect((await repo.queue(staff, {})).rows).toEqual([]);
    expect(await repo.listUserTickets(staff, userA)).toEqual([]);
    expect(await repo.stats(staff)).toEqual({
      byStatus: { open: 0, pending: 0, solved: 0, closed: 0 },
      byCategory: {
        bug: 0,
        account: 0,
        payment: 0,
        feature_request: 0,
        question: 0,
        feedback: 0,
      },
    });

    expect(await countRows('support_messages', ticketId)).toBe(messagesBefore);
    expect((await eventKinds(ticketId)).length).toBe(eventsBefore);
    expect((await ticketStatus(ticketId)).status).toBe('open');
    // And a user who was never staff gets the same nothing.
    expect(await repo.findThreadForStaff(userB, ticketId)).toBeNull();
  });
});
