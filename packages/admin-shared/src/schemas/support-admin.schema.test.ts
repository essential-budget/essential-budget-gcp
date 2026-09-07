import { describe, expect, it } from 'vitest';
import {
  SUPPORT_MESSAGE_MAX,
  SupportCategorySchema,
} from '@my-eb-app/shared/schemas/support';
import {
  CreateMacroSchema,
  MACRO_TITLE_MAX,
  MacroListSchema,
  MacroResponseSchema,
  MacroSchema,
  MessageVisibilitySchema,
  PatchMacroSchema,
  PatchTicketResponseSchema,
  PatchTicketSchema,
  QueuePageSchema,
  QueueQuerySchema,
  QueueRowSchema,
  STAFF_QUEUE_CURSOR_MAX,
  STAFF_QUEUE_PAGE_SIZE,
  StaffAttachmentSchema,
  StaffMessageResponseSchema,
  StaffMessageSchema,
  StaffStatsSchema,
  StaffThreadMessageSchema,
  StaffThreadSchema,
  StaffTicketSchema,
  StaffUserTicketsSchema,
  TicketEventKindSchema,
  TicketEventSchema,
} from './support-admin.schema';
// The source barrel, not the package entry (dist would be a second instance).
import { StaffMessageSchema as barrelStaffMessageSchema } from '../index';

const UUID_A = '6f4e819e-3590-49cd-a773-a25a1fe36ea3';
const UUID_B = '0b2f4c7a-1d3e-4f5a-8b9c-0d1e2f3a4b5c';
const UUID_C = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const UUID_USER = 'd4c3b2a1-f6e5-4b7a-9c8d-1f0e2d3c4b5a';
const UUID_STAFF = '9e8d7c6b-5a4f-4e3d-8c2b-1a0f9e8d7c6b';

const context = {
  appVersion: '1.9.1187',
  platform: 'web',
  route: '/budgets',
  userAgent: 'Mozilla/5.0',
  locale: 'en-US',
  timezone: 'America/Toronto',
  isPremium: true,
  tier: 'premium',
  accountAgeDays: 120,
  lastLoginAt: '2026-09-04T10:00:00.000Z',
  plaidLinked: false,
  lastPlaidSyncAt: null,
  lastPlaidSyncStatus: null,
  budgetCount: 2,
  receiptCount: 14,
  recentErrors: [],
  _degraded: [],
};

const ticketBase = {
  id: UUID_A,
  category: 'bug',
  status: 'pending',
  subject: 'The chart is blank after I add a flow',
  providedName: 'Casey',
  source: 'modal',
  createdAt: '2026-09-05T08:10:00.000Z',
  updatedAt: '2026-09-05T09:00:00.000Z',
  firstResponseAt: '2026-09-05T09:00:00.000Z',
  solvedAt: null,
  closedAt: null,
};

const queueRow = {
  ...ticketBase,
  userId: UUID_USER,
  userEmail: 'casey@example.com',
  isPremium: true,
  lastMessageAt: '2026-09-05T09:00:00.000Z',
};

const staffTicket = {
  ...ticketBase,
  context,
  userId: UUID_USER,
  userEmail: 'casey@example.com',
};

const publicMessage = {
  id: UUID_B,
  ticketId: UUID_A,
  authorRole: 'staff',
  body: 'Thanks, we are looking into it.',
  createdAt: '2026-09-05T09:00:00.000Z',
  visibility: 'public',
  authorUserId: UUID_STAFF,
};

const internalNote = {
  ...publicMessage,
  id: UUID_C,
  visibility: 'internal',
  body: 'Looks like the D3 resize race again.',
};

const event = {
  id: UUID_C,
  ticketId: UUID_A,
  actorUserId: UUID_STAFF,
  kind: 'status_changed',
  data: { from: 'open', to: 'pending' },
  createdAt: '2026-09-05T09:00:00.000Z',
};

const attachment = {
  id: UUID_C,
  ticketId: UUID_A,
  messageId: UUID_B,
  mime: 'image/png',
  sizeBytes: 48_213,
  createdAt: '2026-09-05T08:09:00.000Z',
  userId: UUID_USER,
};

describe('MessageVisibilitySchema and TicketEventKindSchema', () => {
  it('visibility is public or internal', () => {
    expect(MessageVisibilitySchema.options).toEqual(['public', 'internal']);
    expect(MessageVisibilitySchema.safeParse('private').success).toBe(false);
  });

  it('event kinds are the seven of migration 148, in order', () => {
    expect(TicketEventKindSchema.options).toEqual([
      'created',
      'status_changed',
      'category_changed',
      'subject_changed',
      'viewed_by_staff',
      'message_added',
      'email_sent',
    ]);
    expect(TicketEventKindSchema.safeParse('deleted').success).toBe(false);
  });
});

describe('StaffMessageSchema (POST /tickets/:id/messages body)', () => {
  it('parses a public reply and an internal note', () => {
    for (const visibility of ['public', 'internal'] as const) {
      const result = StaffMessageSchema.safeParse({
        body: 'On it.',
        visibility,
      });
      expect(result.success).toBe(true);
      if (result.success) {
        expect(result.data.visibility).toBe(visibility);
      }
    }
  });

  it('requires the audience; refuses an unknown one, a blank or 5001-character body and an unknown key', () => {
    expect(StaffMessageSchema.safeParse({ body: 'On it.' }).success).toBe(
      false,
    );
    expect(
      StaffMessageSchema.safeParse({ body: 'On it.', visibility: 'secret' })
        .success,
    ).toBe(false);
    expect(
      StaffMessageSchema.safeParse({ body: '  ', visibility: 'public' })
        .success,
    ).toBe(false);
    expect(
      StaffMessageSchema.safeParse({
        body: 'm'.repeat(5001),
        visibility: 'public',
      }).success,
    ).toBe(false);
    expect(
      StaffMessageSchema.safeParse({
        body: 'm'.repeat(5000),
        visibility: 'public',
      }).success,
    ).toBe(true);
    const extra = StaffMessageSchema.safeParse({
      body: 'x',
      visibility: 'public',
      authorRole: 'user',
    });
    expect(extra.success).toBe(false);
    if (!extra.success) {
      expect(extra.error.issues[0]?.code).toBe('unrecognized_keys');
    }
  });

  it('trims the body', () => {
    const result = StaffMessageSchema.safeParse({
      body: '  done  ',
      visibility: 'public',
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.body).toBe('done');
    }
  });
});

describe('PatchTicketSchema (PATCH /tickets/:id body)', () => {
  it('parses each field alone and all three together', () => {
    expect(PatchTicketSchema.safeParse({ status: 'solved' }).success).toBe(
      true,
    );
    expect(PatchTicketSchema.safeParse({ category: 'account' }).success).toBe(
      true,
    );
    expect(
      PatchTicketSchema.safeParse({ subject: 'Blank chart' }).success,
    ).toBe(true);
    const all = PatchTicketSchema.safeParse({
      status: 'closed',
      category: 'question',
      subject: '  Blank chart  ',
    });
    expect(all.success).toBe(true);
    if (all.success) {
      expect(all.data).toEqual({
        status: 'closed',
        category: 'question',
        subject: 'Blank chart',
      });
    }
  });

  it('refuses an empty patch, an unknown status or category, a blank or 121-character subject and an unknown key', () => {
    const empty = PatchTicketSchema.safeParse({});
    expect(empty.success).toBe(false);
    if (!empty.success) {
      expect(empty.error.issues[0]?.message).toBe(
        'At least one of status, category or subject is required',
      );
    }
    expect(PatchTicketSchema.safeParse({ status: 'archived' }).success).toBe(
      false,
    );
    expect(PatchTicketSchema.safeParse({ category: 'other' }).success).toBe(
      false,
    );
    expect(PatchTicketSchema.safeParse({ subject: '   ' }).success).toBe(false);
    expect(
      PatchTicketSchema.safeParse({ subject: 's'.repeat(121) }).success,
    ).toBe(false);
    expect(
      PatchTicketSchema.safeParse({ subject: 's'.repeat(120) }).success,
    ).toBe(true);
    expect(
      PatchTicketSchema.safeParse({ status: 'solved', solvedAt: 'now' })
        .success,
    ).toBe(false);
  });
});

describe('QueueQuerySchema (GET /tickets query)', () => {
  it('parses an empty query and every filter', () => {
    expect(QueueQuerySchema.safeParse({}).success).toBe(true);
    const full = QueueQuerySchema.safeParse({
      status: 'open',
      category: 'bug',
      cursor: 'MjAyNi0wOS0wNVQwODoxMDowMC4wMDBafDZmNGU4MTll',
    });
    expect(full.success).toBe(true);
  });

  it('refuses an unknown status, a cursor that is not base64url or is too long, and an unknown key', () => {
    expect(STAFF_QUEUE_CURSOR_MAX).toBe(128);
    expect(QueueQuerySchema.safeParse({ status: 'all' }).success).toBe(false);
    expect(
      QueueQuerySchema.safeParse({ cursor: '2026-09-05T08:10:00Z|abc' })
        .success,
    ).toBe(false);
    expect(
      QueueQuerySchema.safeParse({ cursor: 'a'.repeat(129) }).success,
    ).toBe(false);
    expect(
      QueueQuerySchema.safeParse({ cursor: 'a'.repeat(128) }).success,
    ).toBe(true);
    expect(QueueQuerySchema.safeParse({ userId: UUID_USER }).success).toBe(
      false,
    );
  });
});

describe('queue and thread response shapes', () => {
  it('QueueRowSchema is the ticket without its capsule plus owner, isPremium and lastMessageAt', () => {
    const result = QueueRowSchema.safeParse(queueRow);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(queueRow);
    }
    expect(Object.keys(QueueRowSchema.shape)).not.toContain('context');
    expect(
      QueueRowSchema.safeParse({
        ...queueRow,
        isPremium: null,
        lastMessageAt: null,
      }).success,
    ).toBe(true);
    const { userEmail: _omitted, ...withoutEmail } = queueRow;
    expect(QueueRowSchema.safeParse(withoutEmail).success).toBe(false);
  });

  it('QueuePageSchema holds at most the page size and a nullable cursor', () => {
    expect(STAFF_QUEUE_PAGE_SIZE).toBe(50);
    expect(
      QueuePageSchema.safeParse({ rows: [queueRow], nextCursor: null }).success,
    ).toBe(true);
    expect(
      QueuePageSchema.safeParse({
        rows: Array.from({ length: 50 }, () => queueRow),
        nextCursor: 'MjAyNi',
      }).success,
    ).toBe(true);
    expect(
      QueuePageSchema.safeParse({
        rows: Array.from({ length: 51 }, () => queueRow),
        nextCursor: 'MjAyNi',
      }).success,
    ).toBe(false);
    expect(QueuePageSchema.safeParse({ rows: [queueRow] }).success).toBe(false);
  });

  it('StaffThreadMessageSchema carries the audience and author id; a message without them is refused', () => {
    expect(StaffThreadMessageSchema.safeParse(publicMessage).success).toBe(
      true,
    );
    expect(StaffThreadMessageSchema.safeParse(internalNote).success).toBe(true);
    expect(
      StaffThreadMessageSchema.safeParse({
        ...publicMessage,
        authorUserId: null,
      }).success,
    ).toBe(true);
    const { visibility: _omitted, ...withoutAudience } = publicMessage;
    expect(StaffThreadMessageSchema.safeParse(withoutAudience).success).toBe(
      false,
    );
  });

  it('TicketEventSchema parses each kind with the spec §4 data shapes and a null actor', () => {
    expect(TicketEventSchema.safeParse(event).success).toBe(true);
    expect(
      TicketEventSchema.safeParse({
        ...event,
        kind: 'message_added',
        data: { messageId: UUID_B },
      }).success,
    ).toBe(true);
    expect(
      TicketEventSchema.safeParse({
        ...event,
        kind: 'email_sent',
        data: {
          emailId: 'em_1',
          idempotencyKey: `support:message:${UUID_B}`,
          ok: false,
          error: 'Email is not configured',
        },
      }).success,
    ).toBe(true);
    expect(
      TicketEventSchema.safeParse({
        ...event,
        kind: 'created',
        actorUserId: null,
        data: null,
      }).success,
    ).toBe(true);
    expect(
      TicketEventSchema.safeParse({ ...event, kind: 'reopened' }).success,
    ).toBe(false);
  });

  it('StaffAttachmentSchema adds the owner and still carries no path', () => {
    expect(StaffAttachmentSchema.safeParse(attachment).success).toBe(true);
    expect(Object.keys(StaffAttachmentSchema.shape)).not.toContain('gcsPath');
    const { userId: _omitted, ...withoutOwner } = attachment;
    expect(StaffAttachmentSchema.safeParse(withoutOwner).success).toBe(false);
  });

  it('StaffTicketSchema and StaffThreadSchema carry the owner, the capsule, both message audiences, attachments and events', () => {
    expect(StaffTicketSchema.safeParse(staffTicket).success).toBe(true);
    const thread = StaffThreadSchema.safeParse({
      ticket: staffTicket,
      messages: [publicMessage, internalNote],
      attachments: [attachment],
      events: [event],
    });
    expect(thread.success).toBe(true);
    if (thread.success) {
      expect(thread.data.messages.map((m) => m.visibility)).toEqual([
        'public',
        'internal',
      ]);
      expect(thread.data.ticket.context.isPremium).toBe(true);
    }
    expect(
      StaffThreadSchema.safeParse({
        ticket: staffTicket,
        messages: [publicMessage],
        attachments: [],
      }).success,
    ).toBe(false);
  });

  it('StaffUserTicketsSchema is a list of queue rows', () => {
    expect(
      StaffUserTicketsSchema.safeParse({ tickets: [queueRow] }).success,
    ).toBe(true);
    expect(
      StaffUserTicketsSchema.safeParse({ tickets: [publicMessage] }).success,
    ).toBe(false);
  });
});

describe('StaffMessageResponseSchema and PatchTicketResponseSchema (C.2 responses)', () => {
  it('a staff message response is the staff message shape plus the status after it', () => {
    expect(
      StaffMessageResponseSchema.safeParse({
        message: publicMessage,
        status: 'pending',
      }).success,
    ).toBe(true);
    expect(
      StaffMessageResponseSchema.safeParse({
        message: internalNote,
        status: 'open',
      }).success,
    ).toBe(true);
  });

  it('refuses a message without its audience, an unknown status and a missing status', () => {
    const { visibility: _omitted, ...noAudience } = publicMessage;
    expect(
      StaffMessageResponseSchema.safeParse({
        message: noAudience,
        status: 'pending',
      }).success,
    ).toBe(false);
    expect(
      StaffMessageResponseSchema.safeParse({
        message: publicMessage,
        status: 'archived',
      }).success,
    ).toBe(false);
    expect(
      StaffMessageResponseSchema.safeParse({ message: publicMessage }).success,
    ).toBe(false);
  });

  it('a patch response is the staff ticket (owner included) and nothing less', () => {
    expect(
      PatchTicketResponseSchema.safeParse({ ticket: staffTicket }).success,
    ).toBe(true);
    const { userEmail: _omitted, ...noOwner } = staffTicket;
    expect(
      PatchTicketResponseSchema.safeParse({ ticket: noOwner }).success,
    ).toBe(false);
    expect(PatchTicketResponseSchema.safeParse(staffTicket).success).toBe(
      false,
    );
  });
});

describe('StaffStatsSchema (GET /stats)', () => {
  const stats = {
    byStatus: { open: 3, pending: 1, solved: 0, closed: 12 },
    byCategory: {
      bug: 4,
      account: 2,
      payment: 1,
      feature_request: 3,
      question: 5,
      feedback: 1,
    },
  };

  it('parses a count for every status and category', () => {
    expect(StaffStatsSchema.safeParse(stats).success).toBe(true);
  });

  it('refuses a missing status, an unknown category and a negative or fractional count', () => {
    const { closed: _omitted, ...byStatus } = stats.byStatus;
    expect(StaffStatsSchema.safeParse({ ...stats, byStatus }).success).toBe(
      false,
    );
    expect(
      StaffStatsSchema.safeParse({
        ...stats,
        byCategory: { ...stats.byCategory, other: 1 },
      }).success,
    ).toBe(false);
    expect(
      StaffStatsSchema.safeParse({
        ...stats,
        byStatus: { ...stats.byStatus, open: -1 },
      }).success,
    ).toBe(false);
    expect(
      StaffStatsSchema.safeParse({
        ...stats,
        byStatus: { ...stats.byStatus, open: 1.5 },
      }).success,
    ).toBe(false);
  });
});

describe('index re-export', () => {
  it('exports the same StaffMessageSchema object', () => {
    expect(barrelStaffMessageSchema).toBe(StaffMessageSchema);
  });
});

describe('the macro shapes (migration 149, R1, R2, S4)', () => {
  const macro = {
    id: UUID_A,
    category: 'payment',
    title: 'Refund policy',
    body: 'We refund within 30 days of purchase.',
    createdAt: '2026-09-06T08:00:00.000Z',
    updatedAt: '2026-09-06T08:00:00.000Z',
  };

  it('a macro round-trips, and a null category is a global macro (S4)', () => {
    const parsed = MacroSchema.safeParse(macro);
    expect(parsed.success).toBe(true);
    expect(parsed.data).toEqual(macro);

    const global = MacroSchema.safeParse({ ...macro, category: null });
    expect(global.success).toBe(true);
    expect(global.data?.category).toBeNull();
  });

  it('refuses an unknown category, a missing field and a non-uuid id', () => {
    expect(MacroSchema.safeParse({ ...macro, category: 'spam' }).success).toBe(
      false,
    );
    expect(MacroSchema.safeParse({ ...macro, id: 'macro-1' }).success).toBe(
      false,
    );
    const { updatedAt: _omitted, ...noUpdatedAt } = macro;
    expect(MacroSchema.safeParse(noUpdatedAt).success).toBe(false);
  });

  it('every SupportCategorySchema member is a valid macro category', () => {
    for (const category of SupportCategorySchema.options) {
      expect(MacroSchema.safeParse({ ...macro, category }).success).toBe(true);
    }
  });

  it('a create body accepts an omitted category and an explicit null', () => {
    expect(
      CreateMacroSchema.safeParse({ title: 'Hello', body: 'Hi there' }).success,
    ).toBe(true);
    const explicitNull = CreateMacroSchema.safeParse({
      category: null,
      title: 'Hello',
      body: 'Hi there',
    });
    expect(explicitNull.success).toBe(true);
    expect(explicitNull.data?.category).toBeNull();
  });

  it('a create body is strict and trims, and enforces the 80/5000 bounds', () => {
    const trimmed = CreateMacroSchema.safeParse({
      title: '  Refund policy  ',
      body: '  We refund.  ',
    });
    expect(trimmed.data).toEqual({
      title: 'Refund policy',
      body: 'We refund.',
    });

    expect(
      CreateMacroSchema.safeParse({
        title: 'a'.repeat(MACRO_TITLE_MAX),
        body: 'b'.repeat(SUPPORT_MESSAGE_MAX),
      }).success,
    ).toBe(true);
    expect(
      CreateMacroSchema.safeParse({
        title: 'a'.repeat(MACRO_TITLE_MAX + 1),
        body: 'ok',
      }).success,
    ).toBe(false);
    expect(
      CreateMacroSchema.safeParse({
        title: 'ok',
        body: 'b'.repeat(SUPPORT_MESSAGE_MAX + 1),
      }).success,
    ).toBe(false);
    expect(
      CreateMacroSchema.safeParse({ title: '   ', body: 'ok' }).success,
    ).toBe(false);
    expect(CreateMacroSchema.safeParse({ title: 'ok', body: '' }).success).toBe(
      false,
    );

    // Strict: the server owns authorship and the timestamps.
    expect(
      CreateMacroSchema.safeParse({
        title: 'ok',
        body: 'ok',
        createdBy: UUID_STAFF,
      }).success,
    ).toBe(false);
    expect(
      CreateMacroSchema.safeParse({ title: 'ok', body: 'ok', id: UUID_A })
        .success,
    ).toBe(false);
  });

  it('a patch takes one field at a time and refuses an empty object', () => {
    expect(PatchMacroSchema.safeParse({}).success).toBe(false);
    expect(PatchMacroSchema.safeParse({ title: 'New title' }).success).toBe(
      true,
    );
    expect(PatchMacroSchema.safeParse({ body: 'New body' }).success).toBe(true);
    expect(PatchMacroSchema.safeParse({ category: 'bug' }).success).toBe(true);
    // Making a macro global is a real edit, not an absent field.
    const toGlobal = PatchMacroSchema.safeParse({ category: null });
    expect(toGlobal.success).toBe(true);
    expect(toGlobal.data?.category).toBeNull();
    // An explicit undefined is still nothing to write.
    expect(PatchMacroSchema.safeParse({ category: undefined }).success).toBe(
      false,
    );
    // Strict and bounded here too.
    expect(PatchMacroSchema.safeParse({ updatedBy: UUID_STAFF }).success).toBe(
      false,
    );
    expect(
      PatchMacroSchema.safeParse({ title: 'a'.repeat(MACRO_TITLE_MAX + 1) })
        .success,
    ).toBe(false);
  });

  it('the list and single responses are envelopes, not bare payloads', () => {
    expect(MacroListSchema.safeParse({ macros: [] }).success).toBe(true);
    expect(MacroListSchema.safeParse({ macros: [macro] }).success).toBe(true);
    expect(MacroListSchema.safeParse([macro]).success).toBe(false);
    expect(
      MacroListSchema.safeParse({ macros: [{ ...macro, category: 'spam' }] })
        .success,
    ).toBe(false);

    expect(MacroResponseSchema.safeParse({ macro }).success).toBe(true);
    expect(MacroResponseSchema.safeParse(macro).success).toBe(false);
  });

  it('MACRO_TITLE_MAX is the migration 149 CHECK bound', () => {
    expect(MACRO_TITLE_MAX).toBe(80);
  });
});
