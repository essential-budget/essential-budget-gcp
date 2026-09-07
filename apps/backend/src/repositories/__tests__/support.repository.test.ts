/**
 * Unit coverage for the support repository (support tickets A1, slice B.2;
 * spec §6, §7; milestone R6 to R8, R11 to R13).
 *
 * What a stub CAN prove is which statements the repository issues, in what
 * order, and what each binds, which for this store is the whole security
 * argument: every user statement carries the ownership predicate on the
 * caller's PostgreSQL id, the user-side thread read filters `visibility =
 * 'public'` in SQL, the reply decision is ONE statement whose WHERE has no
 * status filter, the attachment bind requires `user_id` and `ticket_id IS
 * NULL` and refuses a short row count, and every staff statement embeds
 * `EXISTS (SELECT 1 FROM users staff WHERE staff.id = ... AND
 * staff.is_staff)` and binds the staff id. Removing any of those from the
 * source turns a test below red.
 *
 * What a stub CANNOT prove is anything Postgres decides: that user B really
 * gets zero rows for A's ticket, that a revoked staff member's write really
 * affects nothing, that the CASE reopens and the closed refusal rolls back.
 * Those run against a real database in
 * `integration-tests/support-repository.test.ts`; nothing here claims them.
 *
 * The `sql` tag is a recording double passed as `transactionClient`, so
 * `executeInTransaction` runs the callback inline (the frontend-error
 * repository test's shape); nothing is `mock.module`d.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import type { SupportContext } from '@my-eb-app/shared/schemas/support';
import { STAFF_QUEUE_PAGE_SIZE } from '@my-eb-app/admin-shared';
import {
  createSupportRepository,
  decodeQueueCursor,
  deriveSubject,
  encodeQueueCursor,
  SupportRepositoryError,
} from '../support.repository';

const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const STAFF = '33333333-3333-4333-8333-333333333333';
const TICKET = '44444444-4444-4444-8444-444444444444';
const MESSAGE = '55555555-5555-4555-8555-555555555555';
const ATT_1 = '66666666-6666-4666-8666-666666666666';
const ATT_2 = '77777777-7777-4777-8777-777777777777';
const EVENT = '88888888-8888-4888-8888-888888888888';
const AT = new Date('2026-09-05T10:00:00.123Z');

const STAFF_PREDICATE =
  'EXISTS (SELECT 1 FROM users staff WHERE staff.id = $::uuid AND staff.is_staff)';

const context: SupportContext = {
  appVersion: '1.9.1187',
  platform: 'web',
  route: '/budgets',
  userAgent: 'Mozilla/5.0',
  locale: 'en-US',
  timezone: 'America/Toronto',
  isPremium: true,
  tier: 'premium',
  accountAgeDays: 12,
  lastLoginAt: null,
  plaidLinked: false,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: 1,
  receiptCount: 0,
  recentErrors: [],
  _degraded: [],
};

function ticketRow(overrides: Record<string, unknown> = {}) {
  return {
    id: TICKET,
    user_id: USER_A,
    category: 'bug',
    status: 'open',
    subject: 'The chart is blank',
    provided_name: 'Casey',
    context,
    source: 'modal',
    created_at: AT,
    updated_at: AT,
    first_response_at: null,
    solved_at: null,
    closed_at: null,
    ...overrides,
  };
}

function messageRow(overrides: Record<string, unknown> = {}) {
  return {
    id: MESSAGE,
    ticket_id: TICKET,
    author_user_id: USER_A,
    author_role: 'user',
    visibility: 'public',
    body: 'The chart is blank',
    created_at: AT,
    ...overrides,
  };
}

function attachmentRow(id: string, overrides: Record<string, unknown> = {}) {
  return {
    id,
    user_id: USER_A,
    ticket_id: TICKET,
    message_id: MESSAGE,
    gcs_path: `support/${USER_A}/${id}.png`,
    mime: 'image/png',
    size_bytes: 1234,
    created_at: AT,
    ...overrides,
  };
}

function eventRow(kind: string, data: unknown = null) {
  return {
    id: EVENT,
    ticket_id: TICKET,
    actor_user_id: STAFF,
    kind,
    data,
    created_at: AT,
  };
}

function queueRecord(id: string, overrides: Record<string, unknown> = {}) {
  const { context: _omitted, ...ticket } = ticketRow({ id });
  return {
    ...ticket,
    user_email: 'a@example.com',
    is_premium: true,
    last_message_at: AT,
    created_at_cursor: '2026-09-05T10:00:00.123456Z',
    ...overrides,
  };
}

interface Captured {
  text: string;
  values: unknown[];
}

type Responder = (text: string, values: unknown[]) => unknown[];

/**
 * A recording `sql` tag: the text has `$` where each interpolation was, so
 * an assertion can name the predicate and its binding position. Unmatched
 * statements answer an empty row list.
 */
function stubbedRepo(respond: Responder = () => []) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const text = collapse(strings.join('$'));
    statements.push({ text, values });
    const rows = respond(text, values) as unknown[] & { count: number };
    rows.count = rows.length;
    return Promise.resolve(rows);
  };
  fn.json = (value: unknown) => ({ json: value });
  return {
    statements,
    repo: createSupportRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
    }),
  };
}

const startsWith = (prefix: string) => (text: string) =>
  text.startsWith(prefix);

/** The responder for a full user-side write: ticket, message, binds, events. */
function userWriteResponder(
  bound: string[] = [ATT_1, ATT_2],
  decision: { status: string; previous_status: string } = {
    status: 'open',
    previous_status: 'open',
  },
): Responder {
  return (text) => {
    if (startsWith('INSERT INTO support_tickets')(text)) return [ticketRow()];
    if (startsWith('INSERT INTO support_messages')(text)) return [messageRow()];
    if (startsWith('UPDATE support_attachments')(text)) {
      return bound.map((id) => attachmentRow(id));
    }
    if (startsWith('WITH prev AS')(text)) {
      return [
        {
          ...decision,
          category: 'bug',
          subject: 'The chart is blank',
          provided_name: 'Casey',
        },
      ];
    }
    return [];
  };
}

describe('deriveSubject (representation decision 4)', () => {
  it('trims, collapses whitespace and keeps the first 120 characters', () => {
    expect(deriveSubject('  The   chart\n\tis blank  ')).toBe(
      'The chart is blank',
    );
    const long = 'x'.repeat(200);
    expect(deriveSubject(long)).toHaveLength(120);
    expect(deriveSubject(`  ${'ab '.repeat(60)}`)).toHaveLength(120);
  });

  it('never exceeds 120 UTF-16 units and never splits a surrogate pair (code review F2)', () => {
    const emoji = deriveSubject('😀'.repeat(120));
    expect(emoji.length).toBeLessThanOrEqual(120);
    expect(emoji).toBe('😀'.repeat(60));
    const mixed = deriveSubject(`${'a'.repeat(119)}😀${'b'.repeat(10)}`);
    expect(mixed.length).toBeLessThanOrEqual(120);
    expect(mixed).toBe('a'.repeat(119));
  });
});

describe('queue cursor (representation decision 3)', () => {
  it('round-trips the microsecond timestamp and the id through base64url', () => {
    const cursor = { createdAt: '2026-09-05T10:00:00.123456Z', id: TICKET };
    const encoded = encodeQueueCursor(cursor);
    expect(encoded).toMatch(/^[A-Za-z0-9_-]+$/);
    expect(Buffer.from(encoded, 'base64url').toString('utf8')).toBe(
      `2026-09-05T10:00:00.123456Z|${TICKET}`,
    );
    expect(decodeQueueCursor(encoded)).toEqual(cursor);
  });

  it('refuses anything it did not produce', () => {
    const b64 = (s: string) => Buffer.from(s).toString('base64url');
    expect(decodeQueueCursor(b64('no separator'))).toBeNull();
    expect(
      decodeQueueCursor(b64('2026-09-05T10:00:00.123456Z|nope')),
    ).toBeNull();
    // Millisecond precision is not the statement's ordering key.
    expect(
      decodeQueueCursor(b64(`2026-09-05T10:00:00.123Z|${TICKET}`)),
    ).toBeNull();
    // Well-formed but not a date.
    expect(
      decodeQueueCursor(b64(`2026-13-45T10:00:00.123456Z|${TICKET}`)),
    ).toBeNull();
    expect(decodeQueueCursor(b64(`|${TICKET}`))).toBeNull();
  });
});

describe('createTicket (R7)', () => {
  it('writes ticket, opening message, binds and the created event in that order, each scoped to the caller', async () => {
    const { repo, statements } = stubbedRepo(userWriteResponder());

    const result = await repo.createTicket(USER_A, {
      category: 'bug',
      message: '  The   chart\nis blank  ',
      providedName: 'Casey',
      context,
      attachmentIds: [ATT_1, ATT_2],
    });

    expect(
      statements.map((s) => s.text.split(' ').slice(0, 3).join(' ')),
    ).toEqual([
      'INSERT INTO support_tickets',
      'INSERT INTO support_messages',
      'UPDATE support_attachments a',
      'INSERT INTO support_ticket_events',
    ]);

    const [insertTicket, insertMessage, bind, event] = statements;
    expect(insertTicket!.values.slice(0, 4)).toEqual([
      USER_A,
      'bug',
      'The chart is blank',
      'Casey',
    ]);
    expect(insertTicket!.values[4]).toEqual({ json: context });
    expect(insertTicket!.text).toContain('::jsonb');

    // The opening message is inserted under the ownership predicate too.
    expect(insertMessage!.text).toContain(
      "SELECT $::uuid, $::uuid, 'user', 'public', $::text WHERE EXISTS ( SELECT 1 FROM support_tickets t WHERE t.id = $::uuid AND t.user_id = $::uuid )",
    );
    expect(insertMessage!.values).toEqual([
      TICKET,
      USER_A,
      '  The   chart\nis blank  ',
      TICKET,
      USER_A,
    ]);

    // The bind: only the caller's, only still-staged rows (the R7 must-fail).
    expect(bind!.text).toContain(
      'WHERE a.id = ANY($::uuid[]) AND a.user_id = $::uuid AND a.ticket_id IS NULL',
    );
    expect(bind!.values).toEqual([TICKET, MESSAGE, [ATT_1, ATT_2], USER_A]);

    expect(event!.text).toContain(
      '$::uuid, $::uuid, $::text, $::jsonb WHERE EXISTS',
    );
    expect(event!.text).toContain('t.user_id = $::uuid');
    expect(event!.values).toEqual([
      TICKET,
      USER_A,
      'created',
      null,
      TICKET,
      USER_A,
    ]);

    expect(result.ticket).toEqual({
      id: TICKET,
      category: 'bug',
      status: 'open',
      subject: 'The chart is blank',
      providedName: 'Casey',
      source: 'modal',
      context,
      createdAt: AT.toISOString(),
      updatedAt: AT.toISOString(),
      firstResponseAt: null,
      solvedAt: null,
      closedAt: null,
    });
    expect(result.messages).toEqual([
      {
        id: MESSAGE,
        ticketId: TICKET,
        authorRole: 'user',
        body: 'The chart is blank',
        createdAt: AT.toISOString(),
      },
    ]);
    expect(result.attachments.map((a) => a.id)).toEqual([ATT_1, ATT_2]);
    // Never the path.
    for (const attachment of result.attachments) {
      expect(Object.keys(attachment)).not.toContain('gcsPath');
      expect(JSON.stringify(attachment)).not.toContain('support/');
    }
  });

  it('skips the bind statement when there are no attachment ids', async () => {
    const { repo, statements } = stubbedRepo(userWriteResponder([]));

    const result = await repo.createTicket(USER_A, {
      category: 'question',
      message: 'How do I share a budget?',
      providedName: null,
      context,
      attachmentIds: [],
    });

    expect(
      statements.some((s) => s.text.startsWith('UPDATE support_attachments')),
    ).toBe(false);
    expect(statements).toHaveLength(3);
    expect(result.attachments).toEqual([]);
  });

  it('throws ATTACHMENT_INVALID when the bind wrote fewer rows than ids, before the event', async () => {
    // Two ids asked, one row bound: a foreign, already-bound or repeated id.
    const { repo, statements } = stubbedRepo(userWriteResponder([ATT_1]));

    await expect(
      repo.createTicket(USER_A, {
        category: 'bug',
        message: 'x',
        providedName: null,
        context,
        attachmentIds: [ATT_1, ATT_2],
      }),
    ).rejects.toMatchObject({
      name: 'SupportRepositoryError',
      code: 'ATTACHMENT_INVALID',
    });
    expect(
      statements.some((s) =>
        s.text.startsWith('INSERT INTO support_ticket_events'),
      ),
    ).toBe(false);
  });
});

describe('listOwn and findOwnWithThread (R6, R11)', () => {
  it('lists only the caller’s tickets, newest first', async () => {
    const { repo, statements } = stubbedRepo(() => [ticketRow()]);

    const tickets = await repo.listOwn(USER_A);

    expect(statements[0]!.text).toContain(
      'FROM support_tickets t WHERE t.user_id = $::uuid ORDER BY t.created_at DESC, t.id DESC',
    );
    expect(statements[0]!.values).toEqual([USER_A]);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.id).toBe(TICKET);
  });

  it('answers null for a ticket that is not the caller’s, reading nothing else', async () => {
    const { repo, statements } = stubbedRepo(() => []);

    expect(await repo.findOwnWithThread(USER_B, TICKET)).toBeNull();

    expect(statements).toHaveLength(1);
    expect(statements[0]!.text).toContain(
      'WHERE t.id = $::uuid AND t.user_id = $::uuid',
    );
    expect(statements[0]!.values).toEqual([TICKET, USER_B]);
  });

  it('filters staff notes in SQL and returns a message shape with no audience', async () => {
    const { repo, statements } = stubbedRepo((text) => {
      if (text.startsWith('SELECT t.id')) return [ticketRow()];
      if (text.includes('FROM support_messages m')) return [messageRow()];
      if (text.includes('FROM support_attachments a'))
        return [attachmentRow(ATT_1)];
      return [];
    });

    const thread = await repo.findOwnWithThread(USER_A, TICKET);

    const messages = statements.find((s) =>
      s.text.includes('FROM support_messages m'),
    )!;
    expect(messages.text).toContain("AND m.visibility = 'public'");
    expect(messages.text).toContain(
      'EXISTS ( SELECT 1 FROM support_tickets t WHERE t.id = m.ticket_id AND t.user_id = $::uuid )',
    );
    expect(messages.values).toEqual([TICKET, USER_A]);
    const attachments = statements.find((s) =>
      s.text.includes('FROM support_attachments a'),
    )!;
    expect(attachments.text).toContain(
      'WHERE a.ticket_id = $::uuid AND a.user_id = $::uuid',
    );
    expect(attachments.values).toEqual([TICKET, USER_A]);

    expect(thread!.messages[0]).toEqual({
      id: MESSAGE,
      ticketId: TICKET,
      authorRole: 'user',
      body: 'The chart is blank',
      createdAt: AT.toISOString(),
    });
    expect(Object.keys(thread!.messages[0]!)).not.toContain('visibility');
    expect(Object.keys(thread!.messages[0]!)).not.toContain('authorUserId');
    expect(thread!.attachments[0]).toEqual({
      id: ATT_1,
      ticketId: TICKET,
      messageId: MESSAGE,
      mime: 'image/png',
      sizeBytes: 1234,
      createdAt: AT.toISOString(),
    });
  });
});

describe('addUserMessage (R8): one statement decides', () => {
  const decisionText = (text: string) => text.startsWith('WITH prev AS');

  it('the decision is one UPDATE ... CASE ... RETURNING with no status filter in its WHERE', async () => {
    const { repo, statements } = stubbedRepo(
      userWriteResponder([], { status: 'open', previous_status: 'pending' }),
    );

    await repo.addUserMessage(USER_A, TICKET, {
      body: 'still broken',
      attachmentIds: [],
    });

    const decision = statements[0]!;
    expect(decisionText(decision.text)).toBe(true);
    expect(decision.text).toContain(
      "UPDATE support_tickets t SET status = CASE WHEN t.status IN ('pending', 'solved') THEN 'open' ELSE t.status END, updated_at = now() FROM prev WHERE t.id = $::uuid AND t.user_id = $::uuid RETURNING t.status, prev.previous_status, t.category, t.subject, t.provided_name",
    );
    expect(decision.values).toEqual([TICKET, USER_A, TICKET, USER_A]);
  });

  it('answers null after exactly one statement when the ticket is not the caller’s', async () => {
    const { repo, statements } = stubbedRepo(() => []);

    expect(
      await repo.addUserMessage(USER_B, TICKET, {
        body: 'x',
        attachmentIds: [],
      }),
    ).toBeNull();

    expect(statements).toHaveLength(1);
  });

  it('throws TICKET_CLOSED with the ticket id after exactly one statement', async () => {
    const { repo, statements } = stubbedRepo(
      userWriteResponder([], { status: 'closed', previous_status: 'closed' }),
    );

    const error = await repo
      .addUserMessage(USER_A, TICKET, { body: 'x', attachmentIds: [] })
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(SupportRepositoryError);
    expect((error as SupportRepositoryError).code).toBe('TICKET_CLOSED');
    expect((error as SupportRepositoryError).ticketId).toBe(TICKET);
    expect(statements).toHaveLength(1);
  });

  it('reopens: writes the message, the binds, a status_changed and a message_added event', async () => {
    const { repo, statements } = stubbedRepo(
      userWriteResponder([ATT_1], {
        status: 'open',
        previous_status: 'solved',
      }),
    );

    const result = await repo.addUserMessage(USER_A, TICKET, {
      body: 'still broken',
      attachmentIds: [ATT_1],
    });

    expect(
      statements.map((s) => s.text.split(' ').slice(0, 3).join(' ')),
    ).toEqual([
      'WITH prev AS',
      'INSERT INTO support_messages',
      'UPDATE support_attachments a',
      'INSERT INTO support_ticket_events',
      'INSERT INTO support_ticket_events',
    ]);
    expect(statements[3]!.values[2]).toBe('status_changed');
    expect(statements[3]!.values[3]).toEqual({
      json: { from: 'solved', to: 'open' },
    });
    expect(statements[4]!.values[2]).toBe('message_added');
    expect(statements[4]!.values[3]).toEqual({ json: { messageId: MESSAGE } });
    expect(result).toEqual({
      message: {
        id: MESSAGE,
        ticketId: TICKET,
        authorRole: 'user',
        body: 'The chart is blank',
        createdAt: AT.toISOString(),
      },
      attachments: [
        {
          id: ATT_1,
          ticketId: TICKET,
          messageId: MESSAGE,
          mime: 'image/png',
          sizeBytes: 1234,
          createdAt: AT.toISOString(),
        },
      ],
      status: 'open',
      ticket: {
        id: TICKET,
        category: 'bug',
        subject: 'The chart is blank',
        providedName: 'Casey',
      },
    });
  });

  it('writes no status_changed event when the ticket was already open', async () => {
    const { repo, statements } = stubbedRepo(
      userWriteResponder([], { status: 'open', previous_status: 'open' }),
    );

    await repo.addUserMessage(USER_A, TICKET, { body: 'x', attachmentIds: [] });

    const kinds = statements
      .filter((s) => s.text.startsWith('INSERT INTO support_ticket_events'))
      .map((s) => s.values[2]);
    expect(kinds).toEqual(['message_added']);
  });
});

describe('latestProvidedName (D47)', () => {
  it('reads the newest non-null name of the caller’s own tickets', async () => {
    const { repo, statements } = stubbedRepo(() => [
      { provided_name: 'Casey' },
    ]);

    expect(await repo.latestProvidedName(USER_A)).toBe('Casey');

    expect(statements[0]!.text).toContain(
      'WHERE t.user_id = $::uuid AND t.provided_name IS NOT NULL ORDER BY t.created_at DESC, t.id DESC LIMIT 1',
    );
    expect(statements[0]!.values).toEqual([USER_A]);
  });

  it('is null when the caller never gave a name', async () => {
    const { repo } = stubbedRepo(() => []);
    expect(await repo.latestProvidedName(USER_B)).toBeNull();
  });
});

describe('attachments (R10, S7)', () => {
  it('createStagedAttachment inserts the caller as owner with the given id and path, and returns no path', async () => {
    const { repo, statements } = stubbedRepo(() => [
      attachmentRow(ATT_1, { ticket_id: null, message_id: null }),
    ]);

    const staged = await repo.createStagedAttachment(USER_A, {
      id: ATT_1,
      gcsPath: `support/${USER_A}/${ATT_1}.png`,
      mime: 'image/png',
      sizeBytes: 1234,
    });

    expect(statements[0]!.text).toContain(
      'INSERT INTO support_attachments (id, user_id, gcs_path, mime, size_bytes) VALUES ($::uuid, $::uuid, $, $, $)',
    );
    expect(statements[0]!.values).toEqual([
      ATT_1,
      USER_A,
      `support/${USER_A}/${ATT_1}.png`,
      'image/png',
      1234,
    ]);
    expect(staged).toEqual({
      id: ATT_1,
      ticketId: null,
      messageId: null,
      mime: 'image/png',
      sizeBytes: 1234,
      createdAt: AT.toISOString(),
    });
  });

  it('deleteStagedAttachment removes only the caller’s still-staged row', async () => {
    const gone = stubbedRepo(() => [{}]);
    expect(await gone.repo.deleteStagedAttachment(USER_A, ATT_1)).toBe(true);
    expect(gone.statements[0]!.text).toContain(
      'DELETE FROM support_attachments a WHERE a.id = $::uuid AND a.user_id = $::uuid AND a.ticket_id IS NULL',
    );
    expect(gone.statements[0]!.values).toEqual([ATT_1, USER_A]);

    const kept = stubbedRepo(() => []);
    expect(await kept.repo.deleteStagedAttachment(USER_B, ATT_1)).toBe(false);
  });

  it('findOwnAttachment scopes on the attachment, its ticket and the caller, and returns the path beside the row', async () => {
    const { repo, statements } = stubbedRepo(() => [attachmentRow(ATT_1)]);

    const found = await repo.findOwnAttachment(USER_A, TICKET, ATT_1);

    expect(statements[0]!.text).toContain(
      'WHERE a.id = $::uuid AND a.ticket_id = $::uuid AND a.user_id = $::uuid',
    );
    expect(statements[0]!.values).toEqual([ATT_1, TICKET, USER_A]);
    expect(found).toEqual({
      attachment: {
        id: ATT_1,
        ticketId: TICKET,
        messageId: MESSAGE,
        mime: 'image/png',
        sizeBytes: 1234,
        createdAt: AT.toISOString(),
      },
      gcsPath: `support/${USER_A}/${ATT_1}.png`,
    });

    const miss = stubbedRepo(() => []);
    expect(await miss.repo.findOwnAttachment(USER_B, TICKET, ATT_1)).toBeNull();
  });
});

describe('staff statements (R12, S5, decision 8)', () => {
  const staffResponder: Responder = (text) => {
    if (
      text.startsWith(
        'SELECT t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.source',
      )
    ) {
      return [queueRecord(TICKET)];
    }
    if (text.startsWith('SELECT t.id'))
      return [ticketRow({ user_email: 'a@example.com' })];
    if (text.includes('FROM support_messages m')) {
      return [
        messageRow(),
        messageRow({
          id: EVENT,
          author_role: 'staff',
          visibility: 'internal',
          author_user_id: STAFF,
        }),
      ];
    }
    if (text.includes('FROM support_attachments a'))
      return [attachmentRow(ATT_1)];
    if (text.includes('FROM support_ticket_events e'))
      return [eventRow('viewed_by_staff')];
    if (
      text.startsWith(
        'WITH prev AS ( SELECT t.status AS previous_status FROM support_tickets t WHERE t.id = $::uuid FOR UPDATE ) UPDATE',
      )
    ) {
      return [
        {
          id: TICKET,
          user_id: USER_A,
          owner_email: 'a@example.com',
          owner_firebase_uid: 'fb-owner-a',
          subject: 'The chart is blank',
          provided_name: 'Casey',
          category: 'bug',
          status: 'pending',
          previous_status: 'open',
        },
      ];
    }
    if (
      text.startsWith(
        'WITH prev AS ( SELECT t.status AS previous_status, t.category',
      )
    ) {
      return [
        ticketRow({
          user_email: 'a@example.com',
          status: 'solved',
          previous_status: 'open',
          previous_category: 'bug',
          previous_subject: 'The chart is blank',
          solved_at: AT,
        }),
      ];
    }
    if (text.startsWith('INSERT INTO support_messages')) {
      return [messageRow({ author_role: 'staff', author_user_id: STAFF })];
    }
    if (text.startsWith('SELECT t.status, t.category, count(*)')) {
      return [
        { status: 'open', category: 'bug', count: 2 },
        { status: 'pending', category: 'bug', count: 1 },
      ];
    }
    return [];
  };

  it('every staff statement embeds the is_staff EXISTS predicate and binds the staff id', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    await repo.queue(STAFF, {});
    await repo.listUserTickets(STAFF, USER_A);
    await repo.findThreadForStaff(STAFF, TICKET);
    await repo.addStaffMessage(STAFF, TICKET, {
      body: 'On it',
      visibility: 'public',
    });
    await repo.patchTicket(STAFF, TICKET, { status: 'solved' });
    await repo.stats(STAFF);
    await repo.findAttachmentForStaff(STAFF, TICKET, ATT_1);

    expect(statements.length).toBeGreaterThanOrEqual(14);
    for (const statement of statements) {
      expect(statement.text).toContain(STAFF_PREDICATE);
      expect(statement.values).toContain(STAFF);
    }
  });

  it('queue: first page binds null filters and a page-plus-one limit; no next cursor under a full page', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const page = await repo.queue(STAFF, { status: 'open', category: 'bug' });

    const [select] = statements;
    expect(select!.text).toContain(
      'ORDER BY t.created_at DESC, t.id DESC LIMIT $',
    );
    expect(select!.text).toContain(
      "(t.context->>'isPremium')::boolean AS is_premium",
    );
    expect(select!.text).toContain(
      '(t.created_at, t.id) < ($::timestamptz, $::uuid)',
    );
    expect(select!.values).toEqual([
      STAFF,
      'open',
      'open',
      'bug',
      'bug',
      null,
      null,
      null,
      null,
      null,
      STAFF_QUEUE_PAGE_SIZE + 1,
    ]);
    expect(page.nextCursor).toBeNull();
    expect(page.rows[0]).toEqual({
      id: TICKET,
      category: 'bug',
      status: 'open',
      subject: 'The chart is blank',
      providedName: 'Casey',
      source: 'modal',
      createdAt: AT.toISOString(),
      updatedAt: AT.toISOString(),
      firstResponseAt: null,
      solvedAt: null,
      closedAt: null,
      userId: USER_A,
      userEmail: 'a@example.com',
      isPremium: true,
      lastMessageAt: AT.toISOString(),
    });
    expect(Object.keys(page.rows[0]!)).not.toContain('context');
  });

  it('queue: a full page plus one yields a next cursor built from the last row’s microsecond timestamp', async () => {
    const ids = Array.from(
      { length: STAFF_QUEUE_PAGE_SIZE + 1 },
      (_, i) => `${String(i).padStart(8, '0')}-0000-4000-8000-000000000000`,
    );
    const { repo } = stubbedRepo(() =>
      ids.map((id, i) =>
        queueRecord(id, {
          created_at_cursor: `2026-09-05T10:00:00.${String(999999 - i).padStart(6, '0')}Z`,
        }),
      ),
    );

    const page = await repo.queue(STAFF, {});

    expect(page.rows).toHaveLength(STAFF_QUEUE_PAGE_SIZE);
    const last = ids[STAFF_QUEUE_PAGE_SIZE - 1]!;
    expect(page.rows[page.rows.length - 1]!.id).toBe(last);
    expect(decodeQueueCursor(page.nextCursor!)).toEqual({
      createdAt: `2026-09-05T10:00:00.${999999 - (STAFF_QUEUE_PAGE_SIZE - 1)}Z`,
      id: last,
    });
  });

  it('queue: a cursor is decoded and bound; an invalid one is CURSOR_INVALID before any statement', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);
    const cursor = encodeQueueCursor({
      createdAt: '2026-09-05T10:00:00.123456Z',
      id: TICKET,
    });

    await repo.queue(STAFF, { cursor });
    expect(statements[0]!.values.slice(7)).toEqual([
      '2026-09-05T10:00:00.123456Z',
      '2026-09-05T10:00:00.123456Z',
      TICKET,
      STAFF_QUEUE_PAGE_SIZE + 1,
    ]);

    const bad = stubbedRepo(staffResponder);
    await expect(
      bad.repo.queue(STAFF, { cursor: 'bm9wZQ' }),
    ).rejects.toMatchObject({
      code: 'CURSOR_INVALID',
    });
    expect(bad.statements).toHaveLength(0);
  });

  it('listUserTickets binds the user id and no limit', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const rows = await repo.listUserTickets(STAFF, USER_A);

    expect(statements[0]!.values).toEqual([
      STAFF,
      null,
      null,
      null,
      null,
      USER_A,
      USER_A,
      null,
      null,
      null,
      null,
    ]);
    expect(rows).toHaveLength(1);
  });

  it('findThreadForStaff writes viewed_by_staff, returns internal notes with their audience, and null on a miss without writing', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const thread = await repo.findThreadForStaff(STAFF, TICKET);

    const event = statements.find((s) =>
      s.text.startsWith('INSERT INTO support_ticket_events'),
    )!;
    // The guarded insert (code review F9): ticket, staff, the staff EXISTS,
    // then the NOT EXISTS on a recent identical event (ticket, staff).
    expect(event.text).toContain("e.kind = 'viewed_by_staff'");
    expect(event.text).toContain("now() - interval '1 hour'");
    expect(event.values).toEqual([TICKET, STAFF, STAFF, TICKET, STAFF]);
    expect(thread!.ticket).toMatchObject({
      id: TICKET,
      userId: USER_A,
      userEmail: 'a@example.com',
      context,
    });
    expect(thread!.messages.map((m) => m.visibility)).toEqual([
      'public',
      'internal',
    ]);
    expect(thread!.messages[1]!.authorUserId).toBe(STAFF);
    expect(thread!.attachments[0]).toMatchObject({ id: ATT_1, userId: USER_A });
    expect(Object.keys(thread!.attachments[0]!)).not.toContain('gcsPath');
    expect(thread!.events[0]).toEqual({
      id: EVENT,
      ticketId: TICKET,
      actorUserId: STAFF,
      kind: 'viewed_by_staff',
      data: null,
      createdAt: AT.toISOString(),
    });

    const miss = stubbedRepo(() => []);
    expect(await miss.repo.findThreadForStaff(STAFF, TICKET)).toBeNull();
    expect(miss.statements).toHaveLength(1);
  });

  it('addStaffMessage public: one UPDATE moves open to pending and stamps first_response_at, the owner’s email comes from the users join, and both events follow', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const result = await repo.addStaffMessage(STAFF, TICKET, {
      body: 'On it',
      visibility: 'public',
    });

    const [update, insert, added, changed] = statements;
    expect(update!.text).toContain(
      "SET status = CASE WHEN $::boolean AND t.status = 'open' THEN 'pending' ELSE t.status END, first_response_at = CASE WHEN $::boolean THEN COALESCE(t.first_response_at, now()) ELSE t.first_response_at END, updated_at = now() FROM prev, users u WHERE t.id = $::uuid AND u.id = t.user_id AND",
    );
    // The owner's email AND Firebase uid come from the users join (A2, R3):
    // the notification's SSE event routes on the owner's uid, never the
    // staff member's.
    expect(update!.text).toContain(
      'RETURNING t.id, t.user_id, u.email AS owner_email, u.firebase_uid AS owner_firebase_uid',
    );
    expect(update!.values).toEqual([TICKET, true, true, TICKET, STAFF]);
    expect(insert!.text).toContain(
      "SELECT $::uuid, $::uuid, 'staff', $::text, $::text WHERE",
    );
    expect(insert!.values).toEqual([TICKET, STAFF, 'public', 'On it', STAFF]);
    expect(added!.values).toEqual([
      TICKET,
      STAFF,
      'message_added',
      { json: { messageId: MESSAGE } },
      STAFF,
    ]);
    expect(changed!.values).toEqual([
      TICKET,
      STAFF,
      'status_changed',
      { json: { from: 'open', to: 'pending' } },
      STAFF,
    ]);
    expect(result).toEqual({
      message: {
        id: MESSAGE,
        ticketId: TICKET,
        authorRole: 'staff',
        body: 'The chart is blank',
        createdAt: AT.toISOString(),
        visibility: 'public',
        authorUserId: STAFF,
      },
      ticket: {
        id: TICKET,
        userId: USER_A,
        ownerEmail: 'a@example.com',
        ownerFirebaseUid: 'fb-owner-a',
        subject: 'The chart is blank',
        providedName: 'Casey',
        category: 'bug',
        status: 'pending',
        previousStatus: 'open',
      },
    });
  });

  it('addStaffMessage internal: binds false to the CASEs, writes message_added only, and null on a miss', async () => {
    const { repo, statements } = stubbedRepo((text, values) => {
      if (text.startsWith('WITH prev AS')) {
        return [
          {
            id: TICKET,
            user_id: USER_A,
            owner_email: 'a@example.com',
            owner_firebase_uid: null,
            subject: 's',
            provided_name: null,
            category: 'bug',
            status: 'open',
            previous_status: 'open',
          },
        ];
      }
      if (text.startsWith('INSERT INTO support_messages')) {
        return [messageRow({ visibility: values[2], author_role: 'staff' })];
      }
      return [];
    });

    const result = await repo.addStaffMessage(STAFF, TICKET, {
      body: 'note',
      visibility: 'internal',
    });

    expect(statements[0]!.values).toEqual([
      TICKET,
      false,
      false,
      TICKET,
      STAFF,
    ]);
    const kinds = statements
      .filter((s) => s.text.startsWith('INSERT INTO support_ticket_events'))
      .map((s) => s.values[2]);
    expect(kinds).toEqual(['message_added']);
    expect(result!.message.visibility).toBe('internal');
    expect(result!.ticket.status).toBe('open');
    // A row with no firebase_uid (a user mid-deletion) is carried as null,
    // so the caller skips the SSE routing rather than inventing a uid.
    expect(result!.ticket.ownerFirebaseUid).toBeNull();

    const miss = stubbedRepo(() => []);
    expect(
      await miss.repo.addStaffMessage(STAFF, TICKET, {
        body: 'x',
        visibility: 'internal',
      }),
    ).toBeNull();
    expect(miss.statements).toHaveLength(1);
  });

  it('patchTicket applies present fields with COALESCE, stamps solved_at/closed_at on the transition, and writes one event per changed field', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const ticket = await repo.patchTicket(STAFF, TICKET, {
      status: 'solved',
      category: 'bug',
    });

    const [update] = statements;
    expect(update!.text).toContain(
      'SET status = COALESCE($::text, t.status), category = COALESCE($::text, t.category), subject = COALESCE($::text, t.subject)',
    );
    expect(update!.text).toContain(
      "solved_at = CASE WHEN $::text = 'solved' AND t.status <> 'solved' THEN now() ELSE t.solved_at END",
    );
    expect(update!.text).toContain(
      "closed_at = CASE WHEN $::text = 'closed' AND t.status <> 'closed' THEN now() ELSE t.closed_at END",
    );
    expect(update!.values).toEqual([
      TICKET,
      'solved',
      'bug',
      null,
      'solved',
      'solved',
      TICKET,
      STAFF,
    ]);
    // status changed (open -> solved): one event; category present but unchanged: none.
    const events = statements.filter((s) =>
      s.text.startsWith('INSERT INTO support_ticket_events'),
    );
    expect(events.map((e) => [e.values[2], e.values[3]])).toEqual([
      ['status_changed', { json: { from: 'open', to: 'solved' } }],
    ]);
    expect(ticket).toMatchObject({
      id: TICKET,
      status: 'solved',
      solvedAt: AT.toISOString(),
      userEmail: 'a@example.com',
    });
  });

  it('patchTicket writes category and subject events when those change, and null on a miss', async () => {
    const { repo, statements } = stubbedRepo((text) => {
      if (text.startsWith('WITH prev AS')) {
        return [
          ticketRow({
            user_email: 'a@example.com',
            category: 'account',
            subject: 'Renamed',
            previous_status: 'open',
            previous_category: 'bug',
            previous_subject: 'The chart is blank',
          }),
        ];
      }
      return [];
    });

    await repo.patchTicket(STAFF, TICKET, {
      category: 'account',
      subject: 'Renamed',
    });

    const events = statements.filter((s) =>
      s.text.startsWith('INSERT INTO support_ticket_events'),
    );
    expect(events.map((e) => [e.values[2], e.values[3]])).toEqual([
      ['category_changed', { json: { from: 'bug', to: 'account' } }],
      [
        'subject_changed',
        { json: { from: 'The chart is blank', to: 'Renamed' } },
      ],
    ]);

    const miss = stubbedRepo(() => []);
    expect(
      await miss.repo.patchTicket(STAFF, TICKET, { status: 'closed' }),
    ).toBeNull();
    expect(miss.statements).toHaveLength(1);
  });

  it('stats folds the grouped counts into exhaustive records', async () => {
    const { repo } = stubbedRepo(staffResponder);

    expect(await repo.stats(STAFF)).toEqual({
      byStatus: { open: 2, pending: 1, solved: 0, closed: 0 },
      byCategory: {
        bug: 3,
        account: 0,
        payment: 0,
        feature_request: 0,
        question: 0,
        feedback: 0,
      },
    });
  });

  it('findAttachmentForStaff scopes on the attachment and its ticket and returns the path beside the row', async () => {
    const { repo, statements } = stubbedRepo(staffResponder);

    const found = await repo.findAttachmentForStaff(STAFF, TICKET, ATT_1);

    expect(statements[0]!.text).toContain(
      'WHERE a.id = $::uuid AND a.ticket_id = $::uuid AND EXISTS',
    );
    expect(statements[0]!.values).toEqual([ATT_1, TICKET, STAFF]);
    expect(found).toEqual({
      attachment: {
        id: ATT_1,
        ticketId: TICKET,
        messageId: MESSAGE,
        mime: 'image/png',
        sizeBytes: 1234,
        createdAt: AT.toISOString(),
        userId: USER_A,
      },
      gcsPath: `support/${USER_A}/${ATT_1}.png`,
    });

    const miss = stubbedRepo(() => []);
    expect(
      await miss.repo.findAttachmentForStaff(STAFF, TICKET, ATT_2),
    ).toBeNull();
  });
});

describe('recordEmailEvent (R14)', () => {
  it('inserts an email_sent event with the outcome as jsonb, actor optional', async () => {
    const { repo, statements } = stubbedRepo(() => []);
    const data = {
      emailId: 'em_1',
      idempotencyKey: `support:ticket:${TICKET}:created`,
      ok: true,
    };

    await repo.recordEmailEvent(TICKET, USER_A, data);
    await repo.recordEmailEvent(TICKET, null, {
      ...data,
      ok: false,
      error: 'down',
    });

    expect(statements[0]!.text).toContain(
      "INSERT INTO support_ticket_events (ticket_id, actor_user_id, kind, data) SELECT $::uuid, $::uuid, 'email_sent', $::jsonb WHERE EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = $::uuid)",
    );
    expect(statements[0]!.values).toEqual([
      TICKET,
      USER_A,
      { json: data },
      TICKET,
    ]);
    expect(statements[1]!.values[1]).toBeNull();
  });
});
