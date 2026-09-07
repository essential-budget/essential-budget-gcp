import { z } from 'zod';
import {
  SUPPORT_MESSAGE_MAX,
  SUPPORT_SUBJECT_MAX,
  SupportAttachmentSchema,
  SupportCategorySchema,
  SupportMessageSchema,
  SupportTicketSchema,
  TicketStatusSchema,
} from '@my-eb-app/shared/schemas/support';

/**
 * Staff-only shapes for `/api/admin/support` (spec §7, milestone S3).
 *
 * These extend the user-side shapes from `@my-eb-app/shared` with what a
 * user must never see or set: a message's audience (`internal` notes),
 * ticket events, the owner's email, per-ticket staff edits. Wire names are
 * camelCase like the user side; the backend repository maps rows to them.
 *
 * Design: docs/core-platform/features/support-tickets/README.md.
 */

/** Who may read a staff message: everyone on the ticket, or staff only. */
export const MessageVisibilitySchema = z.enum(['public', 'internal']);

export type MessageVisibility = z.infer<typeof MessageVisibilitySchema>;

/** Every kind of `support_ticket_events` row (migration 148 CHECK). */
export const TicketEventKindSchema = z.enum([
  'created',
  'status_changed',
  'category_changed',
  'subject_changed',
  'viewed_by_staff',
  'message_added',
  'email_sent',
]);

export type TicketEventKind = z.infer<typeof TicketEventKindSchema>;

/** The queue page size (representation decision 3). */
export const STAFF_QUEUE_PAGE_SIZE = 50;

/** Longest cursor accepted: base64url of `<ISO timestamp>|<uuid>`. */
export const STAFF_QUEUE_CURSOR_MAX = 128;

/** `POST /api/admin/support/tickets/:id/messages` body. */
export const StaffMessageSchema = z.strictObject({
  body: z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX),
  visibility: MessageVisibilitySchema,
});

export type StaffMessage = z.infer<typeof StaffMessageSchema>;

/**
 * `PATCH /api/admin/support/tickets/:id` body: at least one of the three
 * staff-editable fields; each present field writes its own event.
 */
export const PatchTicketSchema = z
  .strictObject({
    status: TicketStatusSchema.optional(),
    category: SupportCategorySchema.optional(),
    subject: z.string().trim().min(1).max(SUPPORT_SUBJECT_MAX).optional(),
  })
  .refine(
    (patch) =>
      patch.status !== undefined ||
      patch.category !== undefined ||
      patch.subject !== undefined,
    { message: 'At least one of status, category or subject is required' },
  );

export type PatchTicket = z.infer<typeof PatchTicketSchema>;

/** `GET /api/admin/support/tickets` query string. */
export const QueueQuerySchema = z.strictObject({
  status: TicketStatusSchema.optional(),
  category: SupportCategorySchema.optional(),
  cursor: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/, 'cursor must be base64url')
    .max(STAFF_QUEUE_CURSOR_MAX)
    .optional(),
});

export type QueueQuery = z.infer<typeof QueueQuerySchema>;

/**
 * One queue row: the ticket without its capsule, plus the owner's email,
 * the capsule's `isPremium` and the time of the last message.
 */
export const QueueRowSchema = SupportTicketSchema.omit({
  context: true,
}).extend({
  userId: z.uuid(),
  userEmail: z.string(),
  isPremium: z.boolean().nullable(),
  lastMessageAt: z.string().nullable(),
});

export type QueueRow = z.infer<typeof QueueRowSchema>;

/** A queue page; `nextCursor` is null on the last page. */
export const QueuePageSchema = z.object({
  rows: z.array(QueueRowSchema).max(STAFF_QUEUE_PAGE_SIZE),
  nextCursor: z.string().nullable(),
});

export type QueuePage = z.infer<typeof QueuePageSchema>;

/** A message as staff see it: the user shape plus its audience and author id. */
export const StaffThreadMessageSchema = SupportMessageSchema.extend({
  visibility: MessageVisibilitySchema,
  authorUserId: z.uuid().nullable(),
});

export type StaffThreadMessage = z.infer<typeof StaffThreadMessageSchema>;

/** One `support_ticket_events` row. `data` shapes are the spec §4 objects. */
export const TicketEventSchema = z.object({
  id: z.uuid(),
  ticketId: z.uuid(),
  actorUserId: z.uuid().nullable(),
  kind: TicketEventKindSchema,
  data: z.record(z.string(), z.unknown()).nullable(),
  createdAt: z.string(),
});

export type TicketEvent = z.infer<typeof TicketEventSchema>;

/** An attachment as staff see it: the user shape plus its owner. Still no path. */
export const StaffAttachmentSchema = SupportAttachmentSchema.extend({
  userId: z.uuid(),
});

export type StaffAttachment = z.infer<typeof StaffAttachmentSchema>;

/** The ticket as staff see it: the user shape plus its owner. */
export const StaffTicketSchema = SupportTicketSchema.extend({
  userId: z.uuid(),
  userEmail: z.string(),
});

export type StaffTicket = z.infer<typeof StaffTicketSchema>;

/**
 * `GET /api/admin/support/tickets/:id` response: the whole thread, internal
 * notes included, the capsule (on the ticket), attachments and events.
 */
export const StaffThreadSchema = z.object({
  ticket: StaffTicketSchema,
  messages: z.array(StaffThreadMessageSchema),
  attachments: z.array(StaffAttachmentSchema),
  events: z.array(TicketEventSchema),
});

export type StaffThread = z.infer<typeof StaffThreadSchema>;

/**
 * `POST /api/admin/support/tickets/:id/messages` response: the message as
 * written (audience and author included) and the ticket's status after it
 * (`pending` once a public reply lands on an `open` ticket; unchanged by an
 * internal note).
 */
export const StaffMessageResponseSchema = z.object({
  message: StaffThreadMessageSchema,
  status: TicketStatusSchema,
});

export type StaffMessageResponse = z.infer<typeof StaffMessageResponseSchema>;

/** `PATCH /api/admin/support/tickets/:id` response: the ticket after the edit. */
export const PatchTicketResponseSchema = z.object({
  ticket: StaffTicketSchema,
});

export type PatchTicketResponse = z.infer<typeof PatchTicketResponseSchema>;

/** `GET /api/admin/support/users/:userId/tickets` response. */
export const StaffUserTicketsSchema = z.object({
  tickets: z.array(QueueRowSchema),
});

export type StaffUserTickets = z.infer<typeof StaffUserTicketsSchema>;

const count = z.number().int().nonnegative();

/** `GET /api/admin/support/stats` response: a count for every status and every category. */
export const StaffStatsSchema = z.object({
  byStatus: z.record(TicketStatusSchema, count),
  byCategory: z.record(SupportCategorySchema, count),
});

export type StaffStats = z.infer<typeof StaffStatsSchema>;

/**
 * Canned staff replies ("macros"), migration 149 and milestone C's R1, R2
 * and S4.
 *
 * A macro is a reusable reply body a staff member picks in the composer
 * instead of retyping the same answer. `category` is **nullable on purpose**
 * (S4): a macro with a category is offered for tickets of that category, a
 * macro with `null` is offered for every ticket. The desk lists every macro
 * once and filters client-side, so picking one costs no request (S6).
 *
 * The bounds are the migration's CHECK bounds: title 1..80, body
 * 1..`SUPPORT_MESSAGE_MAX` (a macro can never be longer than the message it
 * fills). Double validation - Zod refuses before SQL, the CHECK is the
 * backstop.
 */

/** The longest macro title, in characters (migration 149's CHECK). */
export const MACRO_TITLE_MAX = 80;

const macroTitle = z.string().trim().min(1).max(MACRO_TITLE_MAX);
const macroBody = z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX);
/** `null` is a global macro; a member is a category-scoped one (S4). */
const macroCategory = SupportCategorySchema.nullable();

/** One `support_macros` row as the staff API returns it. */
export const MacroSchema = z.object({
  id: z.uuid(),
  category: macroCategory,
  title: macroTitle,
  body: macroBody,
  createdAt: z.string(),
  updatedAt: z.string(),
});

export type Macro = z.infer<typeof MacroSchema>;

/**
 * `POST /api/admin/support/macros` body. `category` may be omitted or sent as
 * `null`; both mean a global macro. Strict, like every other staff request
 * body: `createdBy`, `updatedBy` and the timestamps are the server's alone.
 */
export const CreateMacroSchema = z.strictObject({
  category: macroCategory.optional(),
  title: macroTitle,
  body: macroBody,
});

export type CreateMacro = z.infer<typeof CreateMacroSchema>;

/**
 * `PATCH /api/admin/support/macros/:id` body: at least one of the three
 * editable fields, refusing `{}` the way `PatchTicketSchema` does, so an
 * empty submit never reaches SQL. `category: null` is a real edit (it makes
 * the macro global), which is why the check is `!== undefined`.
 */
export const PatchMacroSchema = z
  .strictObject({
    category: macroCategory.optional(),
    title: macroTitle.optional(),
    body: macroBody.optional(),
  })
  .refine(
    (patch) =>
      patch.category !== undefined ||
      patch.title !== undefined ||
      patch.body !== undefined,
    { message: 'At least one of category, title or body is required' },
  );

export type PatchMacro = z.infer<typeof PatchMacroSchema>;

/** `GET /api/admin/support/macros` response. */
export const MacroListSchema = z.object({
  macros: z.array(MacroSchema),
});

export type MacroList = z.infer<typeof MacroListSchema>;

/** `POST` and `PATCH /api/admin/support/macros[/:id]` response. */
export const MacroResponseSchema = z.object({
  macro: MacroSchema,
});

export type MacroResponse = z.infer<typeof MacroResponseSchema>;
