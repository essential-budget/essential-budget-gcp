import { describe, expect, it } from 'vitest';
import {
  SUPPORT_ATTACHMENT_MIMES,
  SUPPORT_CATEGORIES,
  SUPPORT_CATEGORY_LABELS,
  SupportAttachmentMimeSchema,
  SupportAuthorRoleSchema,
  SupportCategorySchema,
  SupportPlatformSchema,
  SupportSourceSchema,
  TICKET_STATUSES,
  TicketStatusSchema,
} from './enums';
import {
  SUPPORT_CONTEXT_FIELDS,
  SUPPORT_CONTEXT_RECENT_ERRORS_MAX,
  SupportContextSchema,
  SupportRecentErrorSchema,
} from './context.schema';
import {
  CreateMessageResponseSchema,
  CreateMessageSchema,
  CreateTicketSchema,
  SUPPORT_APP_VERSION_MAX,
  SUPPORT_ATTACHMENT_BASE64_MAX,
  SUPPORT_ATTACHMENT_BYTES_MAX,
  SUPPORT_ATTACHMENTS_MAX,
  SUPPORT_LOCALE_MAX,
  SUPPORT_MESSAGE_MAX,
  SUPPORT_PROVIDED_NAME_MAX,
  SUPPORT_ROUTE_MAX,
  SUPPORT_SUBJECT_MAX,
  SupportAttachmentSchema,
  SupportMessageSchema,
  SupportProfileSchema,
  SupportTicketSchema,
  TicketListSchema,
  TicketWithThreadSchema,
  UploadAttachmentResponseSchema,
  UploadAttachmentSchema,
} from './ticket.schema';
// The source barrels, NOT the package entry: `@my-eb-app/shared/schemas`
// resolves to `dist` and would compare two different module instances.
import { CreateTicketSchema as barrelCreateTicketSchema } from './index';
import { SupportContextSchema as rootBarrelSupportContextSchema } from '../index';

const UUID_A = '6f4e819e-3590-49cd-a773-a25a1fe36ea3';
const UUID_B = '0b2f4c7a-1d3e-4f5a-8b9c-0d1e2f3a4b5c';
const UUID_C = 'a1b2c3d4-e5f6-4a7b-8c9d-0e1f2a3b4c5d';
const UUID_D = 'd4c3b2a1-f6e5-4b7a-9c8d-1f0e2d3c4b5a';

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
  plaidLinked: true,
  lastPlaidSyncAt: '2026-09-04T09:00:00.000Z',
  lastPlaidSyncStatus: 'active',
  budgetCount: 2,
  receiptCount: 14,
  recentErrors: [
    {
      errorName: 'TypeError',
      errorMessage: 'Cannot read properties of undefined',
      url: 'https://app.example.test/budgets',
      createdAt: '2026-09-05T08:00:00.000Z',
    },
  ],
  _degraded: [],
};

const ticket = {
  id: UUID_A,
  category: 'bug',
  status: 'open',
  subject: 'The chart is blank after I add a flow',
  providedName: 'Casey',
  source: 'modal',
  context,
  createdAt: '2026-09-05T08:10:00.000Z',
  updatedAt: '2026-09-05T08:10:00.000Z',
  firstResponseAt: null,
  solvedAt: null,
  closedAt: null,
};

const message = {
  id: UUID_B,
  ticketId: UUID_A,
  authorRole: 'user',
  body: 'The chart is blank after I add a flow. Screenshot attached.',
  createdAt: '2026-09-05T08:10:00.000Z',
};

const attachment = {
  id: UUID_C,
  ticketId: UUID_A,
  messageId: UUID_B,
  mime: 'image/png',
  sizeBytes: 48_213,
  createdAt: '2026-09-05T08:09:00.000Z',
};

const createTicket = {
  category: 'bug',
  message: 'The chart is blank after I add a flow.',
  providedName: 'Casey',
  route: '/budgets',
  appVersion: '1.9.1187',
  platform: 'web',
  attachmentIds: [UUID_C],
};

describe('support enums', () => {
  it('SupportCategorySchema is the closed set of six (D42) in the migration order', () => {
    expect(SupportCategorySchema.options).toEqual([
      'bug',
      'account',
      'payment',
      'feature_request',
      'question',
      'feedback',
    ]);
    expect(SupportCategorySchema.options).toEqual([...SUPPORT_CATEGORIES]);
    expect(SupportCategorySchema.safeParse('other').success).toBe(false);
  });

  it('SUPPORT_CATEGORY_LABELS names every category once, in the enum order, with the S3 words (parity)', () => {
    // A label map missing a category, or carrying one the enum lacks, is
    // the wrong implementation R1 names; the order is the radio list's.
    expect(Object.keys(SUPPORT_CATEGORY_LABELS)).toEqual([
      ...SupportCategorySchema.options,
    ]);
    expect(SUPPORT_CATEGORY_LABELS).toEqual({
      bug: 'Something is broken',
      account: 'My account',
      payment: 'Billing or payment',
      feature_request: 'Feature request',
      question: 'A question',
      feedback: 'General feedback',
    });
    for (const category of SupportCategorySchema.options) {
      expect(SUPPORT_CATEGORY_LABELS[category].trim().length).toBeGreaterThan(
        0,
      );
    }
  });

  it('TicketStatusSchema is open, pending, solved, closed (D43)', () => {
    expect(TicketStatusSchema.options).toEqual([
      'open',
      'pending',
      'solved',
      'closed',
    ]);
    expect(TicketStatusSchema.options).toEqual([...TICKET_STATUSES]);
    expect(TicketStatusSchema.safeParse('resolved').success).toBe(false);
  });

  it('SupportPlatformSchema is web, ios, android', () => {
    expect(SupportPlatformSchema.options).toEqual(['web', 'ios', 'android']);
    expect(SupportPlatformSchema.safeParse('desktop').success).toBe(false);
  });

  it('SupportSourceSchema is modal or email; author role is user or staff', () => {
    expect(SupportSourceSchema.options).toEqual(['modal', 'email']);
    expect(SupportAuthorRoleSchema.options).toEqual(['user', 'staff']);
    expect(SupportAuthorRoleSchema.safeParse('admin').success).toBe(false);
  });

  it('SupportAttachmentMimeSchema is the four image types the sniffer knows', () => {
    expect(SupportAttachmentMimeSchema.options).toEqual([
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
    ]);
    expect(SupportAttachmentMimeSchema.options).toEqual([
      ...SUPPORT_ATTACHMENT_MIMES,
    ]);
    expect(SupportAttachmentMimeSchema.safeParse('image/gif').success).toBe(
      false,
    );
    expect(
      SupportAttachmentMimeSchema.safeParse('application/pdf').success,
    ).toBe(false);
  });
});

describe('SupportContextSchema (the capsule allowlist)', () => {
  it('parses a full capsule unchanged', () => {
    const result = SupportContextSchema.safeParse(context);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(context);
    }
  });

  it('accepts every field as null with the failed names in _degraded', () => {
    const degraded = Object.fromEntries(
      SUPPORT_CONTEXT_FIELDS.map((field) => [field, null]),
    );
    const result = SupportContextSchema.safeParse({
      ...degraded,
      _degraded: [...SUPPORT_CONTEXT_FIELDS],
    });
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data._degraded).toEqual([...SUPPORT_CONTEXT_FIELDS]);
      expect(result.data.isPremium).toBeNull();
      expect(result.data.recentErrors).toBeNull();
    }
  });

  it('lists exactly the spec §5 fields, in order, with _degraded kept apart', () => {
    expect(SUPPORT_CONTEXT_FIELDS).toEqual([
      'appVersion',
      'platform',
      'route',
      'userAgent',
      'locale',
      'timezone',
      'isPremium',
      'tier',
      'accountAgeDays',
      'lastLoginAt',
      'plaidLinked',
      'lastPlaidSyncAt',
      'lastPlaidSyncStatus',
      'budgetCount',
      'receiptCount',
      'recentErrors',
    ]);
    expect(Object.keys(SupportContextSchema.shape)).toEqual([
      ...SUPPORT_CONTEXT_FIELDS,
      '_degraded',
    ]);
  });

  it('refuses an unknown key (the allowlist is strict, never stripped)', () => {
    const result = SupportContextSchema.safeParse({
      ...context,
      firebaseUid: 'abc',
    });
    expect(result.success).toBe(false);
    if (!result.success) {
      expect(result.error.issues[0]?.code).toBe('unrecognized_keys');
    }
  });

  it('refuses a recent error that carries a stack', () => {
    const result = SupportRecentErrorSchema.safeParse({
      ...context.recentErrors[0],
      errorStack: 'TypeError: x\n    at y',
    });
    expect(result.success).toBe(false);
  });

  it('refuses more than 10 recent errors and requires _degraded', () => {
    expect(SUPPORT_CONTEXT_RECENT_ERRORS_MAX).toBe(10);
    const tooMany = SupportContextSchema.safeParse({
      ...context,
      recentErrors: Array.from({ length: 11 }, () => context.recentErrors[0]),
    });
    expect(tooMany.success).toBe(false);
    const atCap = SupportContextSchema.safeParse({
      ...context,
      recentErrors: Array.from({ length: 10 }, () => context.recentErrors[0]),
    });
    expect(atCap.success).toBe(true);

    const { _degraded: _omitted, ...withoutDegraded } = context;
    expect(SupportContextSchema.safeParse(withoutDegraded).success).toBe(false);
  });

  it('refuses a negative count, a fractional account age and an unknown platform', () => {
    expect(
      SupportContextSchema.safeParse({ ...context, budgetCount: -1 }).success,
    ).toBe(false);
    expect(
      SupportContextSchema.safeParse({ ...context, accountAgeDays: 1.5 })
        .success,
    ).toBe(false);
    expect(
      SupportContextSchema.safeParse({ ...context, platform: 'desktop' })
        .success,
    ).toBe(false);
  });
});

describe('CreateTicketSchema (POST /tickets body)', () => {
  it('parses the full body and a minimal one', () => {
    const full = CreateTicketSchema.safeParse(createTicket);
    expect(full.success).toBe(true);
    if (full.success) {
      expect(full.data).toEqual(createTicket);
    }
    const minimal = CreateTicketSchema.safeParse({
      category: 'question',
      message: 'How do I share a budget?',
      appVersion: '1.9.1187',
      platform: 'ios',
    });
    expect(minimal.success).toBe(true);
    if (minimal.success) {
      expect(minimal.data.providedName).toBeUndefined();
      expect(minimal.data.attachmentIds).toBeUndefined();
    }
  });

  it('exposes the caps the modal enforces before sending', () => {
    expect(SUPPORT_MESSAGE_MAX).toBe(5000);
    expect(SUPPORT_PROVIDED_NAME_MAX).toBe(80);
    expect(SUPPORT_ATTACHMENTS_MAX).toBe(3);
    expect(SUPPORT_SUBJECT_MAX).toBe(120);
    expect(SUPPORT_ROUTE_MAX).toBe(2000);
    expect(SUPPORT_APP_VERSION_MAX).toBe(50);
    expect(SUPPORT_LOCALE_MAX).toBe(64);
  });

  it('accepts a 5000-character message and refuses 5001', () => {
    expect(
      CreateTicketSchema.safeParse({
        ...createTicket,
        message: 'm'.repeat(5000),
      }).success,
    ).toBe(true);
    const over = CreateTicketSchema.safeParse({
      ...createTicket,
      message: 'm'.repeat(5001),
    });
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(over.error.issues[0]?.path).toEqual(['message']);
    }
  });

  it('trims the message and refuses one that is blank after trimming', () => {
    const padded = CreateTicketSchema.safeParse({
      ...createTicket,
      message: '  help  ',
    });
    expect(padded.success).toBe(true);
    if (padded.success) {
      expect(padded.data.message).toBe('help');
    }
    expect(
      CreateTicketSchema.safeParse({ ...createTicket, message: '   ' }).success,
    ).toBe(false);
  });

  it('accepts an 80-character name and refuses 81', () => {
    expect(
      CreateTicketSchema.safeParse({
        ...createTicket,
        providedName: 'n'.repeat(80),
      }).success,
    ).toBe(true);
    const over = CreateTicketSchema.safeParse({
      ...createTicket,
      providedName: 'n'.repeat(81),
    });
    expect(over.success).toBe(false);
    if (!over.success) {
      expect(over.error.issues[0]?.path).toEqual(['providedName']);
    }
  });

  it('accepts three attachment ids and refuses four or a non-uuid', () => {
    expect(
      CreateTicketSchema.safeParse({
        ...createTicket,
        attachmentIds: [UUID_A, UUID_B, UUID_C],
      }).success,
    ).toBe(true);
    const four = CreateTicketSchema.safeParse({
      ...createTicket,
      attachmentIds: [UUID_A, UUID_B, UUID_C, UUID_D],
    });
    expect(four.success).toBe(false);
    if (!four.success) {
      expect(four.error.issues[0]?.path).toEqual(['attachmentIds']);
    }
    expect(
      CreateTicketSchema.safeParse({
        ...createTicket,
        attachmentIds: ['support/abc/1.png'],
      }).success,
    ).toBe(false);
  });

  it('refuses an unknown category and a missing platform or version', () => {
    expect(
      CreateTicketSchema.safeParse({ ...createTicket, category: 'other' })
        .success,
    ).toBe(false);
    for (const required of [
      'category',
      'message',
      'appVersion',
      'platform',
    ] as const) {
      const { [required]: _omitted, ...rest } = createTicket;
      expect(CreateTicketSchema.safeParse(rest).success).toBe(false);
    }
  });

  it('refuses the server-owned fields (status, context, subject) and any unknown key', () => {
    for (const forbidden of [
      { status: 'solved' },
      { context: { isPremium: true } },
      { subject: 'my subject' },
      { userId: UUID_D },
    ]) {
      const result = CreateTicketSchema.safeParse({
        ...createTicket,
        ...forbidden,
      });
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.error.issues[0]?.code).toBe('unrecognized_keys');
      }
    }
  });

  it('caps route, appVersion, locale and timezone', () => {
    const tooLong = (field: string, length: number) =>
      CreateTicketSchema.safeParse({
        ...createTicket,
        [field]: 'x'.repeat(length),
      }).success;
    expect(tooLong('route', 2000)).toBe(true);
    expect(tooLong('route', 2001)).toBe(false);
    expect(tooLong('appVersion', 50)).toBe(true);
    expect(tooLong('appVersion', 51)).toBe(false);
    expect(tooLong('locale', 64)).toBe(true);
    expect(tooLong('locale', 65)).toBe(false);
    expect(tooLong('timezone', 64)).toBe(true);
    expect(tooLong('timezone', 65)).toBe(false);
  });
});

describe('CreateMessageSchema (POST /tickets/:id/messages body)', () => {
  it('parses a body with and without attachment ids', () => {
    expect(
      CreateMessageSchema.safeParse({ body: 'Still broken.' }).success,
    ).toBe(true);
    const withIds = CreateMessageSchema.safeParse({
      body: 'Still broken.',
      attachmentIds: [UUID_C],
    });
    expect(withIds.success).toBe(true);
    if (withIds.success) {
      expect(withIds.data.attachmentIds).toEqual([UUID_C]);
    }
  });

  it('refuses 5001 characters, a blank body and four attachment ids', () => {
    expect(
      CreateMessageSchema.safeParse({ body: 'm'.repeat(5001) }).success,
    ).toBe(false);
    expect(CreateMessageSchema.safeParse({ body: ' ' }).success).toBe(false);
    expect(
      CreateMessageSchema.safeParse({
        body: 'x',
        attachmentIds: [UUID_A, UUID_B, UUID_C, UUID_D],
      }).success,
    ).toBe(false);
  });

  it('refuses a user message that names its audience (a staff-only field) and any unknown key', () => {
    const withAudience = CreateMessageSchema.safeParse({
      body: 'x',
      visibility: 'public',
    });
    expect(withAudience.success).toBe(false);
    if (!withAudience.success) {
      expect(withAudience.error.issues[0]?.code).toBe('unrecognized_keys');
    }
    expect(
      CreateMessageSchema.safeParse({ body: 'x', authorRole: 'staff' }).success,
    ).toBe(false);
  });
});

describe('UploadAttachmentSchema and its response', () => {
  it('exposes the base64 and byte caps that match the 2 MB body limit and the CHECK', () => {
    expect(SUPPORT_ATTACHMENT_BASE64_MAX).toBe(1_900_000);
    expect(SUPPORT_ATTACHMENT_BYTES_MAX).toBe(1_500_000);
  });

  it('parses the receipts upload shape and refuses a short, oversized or unknown-type body', () => {
    const base64 = 'A'.repeat(100);
    expect(
      UploadAttachmentSchema.safeParse({
        imageBase64: base64,
        mimeType: 'image/png',
      }).success,
    ).toBe(true);
    expect(
      UploadAttachmentSchema.safeParse({
        imageBase64: 'A'.repeat(99),
        mimeType: 'image/png',
      }).success,
    ).toBe(false);
    expect(
      UploadAttachmentSchema.safeParse({
        imageBase64: 'A'.repeat(1_900_001),
        mimeType: 'image/png',
      }).success,
    ).toBe(false);
    expect(
      UploadAttachmentSchema.safeParse({
        imageBase64: base64,
        mimeType: 'image/gif',
      }).success,
    ).toBe(false);
    expect(
      UploadAttachmentSchema.safeParse({
        imageBase64: base64,
        mimeType: 'image/png',
        gcsPath: 'support/x/y.png',
      }).success,
    ).toBe(false);
  });

  it('the response is id, mime and size only; a path or a zero size is refused', () => {
    const ok = UploadAttachmentResponseSchema.safeParse({
      attachmentId: UUID_C,
      mime: 'image/webp',
      sizeBytes: 1_500_000,
    });
    expect(ok.success).toBe(true);
    expect(
      UploadAttachmentResponseSchema.safeParse({
        attachmentId: UUID_C,
        mime: 'image/webp',
        sizeBytes: 1_500_001,
      }).success,
    ).toBe(false);
    expect(
      UploadAttachmentResponseSchema.safeParse({
        attachmentId: UUID_C,
        mime: 'image/webp',
        sizeBytes: 0,
      }).success,
    ).toBe(false);
    expect(
      UploadAttachmentResponseSchema.safeParse({
        attachmentId: UUID_C,
        mime: 'image/webp',
        sizeBytes: 10,
        gcsPath: 'support/x/y.webp',
      }).success,
    ).toBe(false);
  });
});

describe('response shapes', () => {
  it('SupportTicketSchema parses a ticket with its capsule and nullable timestamps', () => {
    const result = SupportTicketSchema.safeParse(ticket);
    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(ticket);
    }
    expect(
      SupportTicketSchema.safeParse({ ...ticket, providedName: null }).success,
    ).toBe(true);
    expect(
      SupportTicketSchema.safeParse({ ...ticket, status: 'archived' }).success,
    ).toBe(false);
    expect(
      SupportTicketSchema.safeParse({ ...ticket, subject: 's'.repeat(121) })
        .success,
    ).toBe(false);
  });

  it('SupportMessageSchema carries no audience field and requires an author role', () => {
    const result = SupportMessageSchema.safeParse(message);
    expect(result.success).toBe(true);
    expect(Object.keys(SupportMessageSchema.shape)).toEqual([
      'id',
      'ticketId',
      'authorRole',
      'body',
      'createdAt',
    ]);
    const { authorRole: _omitted, ...rest } = message;
    expect(SupportMessageSchema.safeParse(rest).success).toBe(false);
  });

  it('SupportAttachmentSchema is id, ticket, message, mime, size, time; staged rows have null ticket and message', () => {
    expect(SupportAttachmentSchema.safeParse(attachment).success).toBe(true);
    expect(
      SupportAttachmentSchema.safeParse({
        ...attachment,
        ticketId: null,
        messageId: null,
      }).success,
    ).toBe(true);
    expect(Object.keys(SupportAttachmentSchema.shape)).not.toContain('gcsPath');
  });

  it('TicketWithThreadSchema and TicketListSchema wrap the three shapes', () => {
    expect(
      TicketWithThreadSchema.safeParse({
        ticket,
        messages: [message],
        attachments: [attachment],
      }).success,
    ).toBe(true);
    expect(
      TicketWithThreadSchema.safeParse({ ticket, messages: [message] }).success,
    ).toBe(false);
    expect(
      TicketListSchema.safeParse({ tickets: [ticket, ticket] }).success,
    ).toBe(true);
    expect(TicketListSchema.safeParse({ tickets: [message] }).success).toBe(
      false,
    );
  });

  it('CreateMessageResponseSchema is the reply, its attachments and the status after it', () => {
    expect(
      CreateMessageResponseSchema.safeParse({
        message,
        attachments: [attachment],
        status: 'open',
      }).success,
    ).toBe(true);
    expect(
      CreateMessageResponseSchema.safeParse({
        message,
        attachments: [],
        status: 'reopened',
      }).success,
    ).toBe(false);
    expect(
      CreateMessageResponseSchema.safeParse({ message, status: 'open' })
        .success,
    ).toBe(false);
  });

  it('SupportProfileSchema is { providedName } with null allowed', () => {
    expect(
      SupportProfileSchema.safeParse({ providedName: 'Casey' }).success,
    ).toBe(true);
    expect(SupportProfileSchema.safeParse({ providedName: null }).success).toBe(
      true,
    );
    expect(SupportProfileSchema.safeParse({}).success).toBe(false);
  });
});

describe('barrel re-exports', () => {
  it('schemas/support/index and schemas/index export the same objects', () => {
    expect(barrelCreateTicketSchema).toBe(CreateTicketSchema);
    expect(rootBarrelSupportContextSchema).toBe(SupportContextSchema);
  });
});
