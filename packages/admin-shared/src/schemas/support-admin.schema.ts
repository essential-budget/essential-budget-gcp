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
