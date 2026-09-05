import { z } from 'zod';
import { SupportContextSchema } from './context.schema';
import {
  SupportAttachmentMimeSchema,
  SupportAuthorRoleSchema,
  SupportCategorySchema,
  SupportPlatformSchema,
  SupportSourceSchema,
  TicketStatusSchema,
} from './enums';

/**
 * The user side of the support ticket wire contract (`/api/support`).
 *
 * Wire names are camelCase (`providedName`, `createdAt`), not the repo's
 * abbreviated budget-tracker convention: the feature has no existing
 * abbreviated contract to match, and the A2 modal and the staff desk both
 * read these names. The backend repository maps `snake_case` rows to them.
 *
 * Request bodies are strict objects: a field the user may not set (a
 * message's audience, a ticket's status or context) fails to parse instead
 * of being stripped, so a client can never appear to have set it.
 *
 * Design: docs/core-platform/features/support-tickets/README.md.
 */

/** Maximum length of a message body (the opening message included). */
export const SUPPORT_MESSAGE_MAX = 5000;

/** Maximum length of the name a user provides. */
export const SUPPORT_PROVIDED_NAME_MAX = 80;

/** Maximum number of attachments per message. */
export const SUPPORT_ATTACHMENTS_MAX = 3;

/** The derived subject is the opening message's first characters. */
export const SUPPORT_SUBJECT_MAX = 120;

/** Maximum length of `route` and of `appVersion` respectively. */
export const SUPPORT_ROUTE_MAX = 2000;
export const SUPPORT_APP_VERSION_MAX = 50;

/** Maximum length of the client-supplied `locale` and `timezone`. */
export const SUPPORT_LOCALE_MAX = 64;

/**
 * Base64 cap for an upload (the receipts upload shape). The global body
 * limit is 2 MB and base64 inflates by 4/3, so the decoded object is at
 * most `SUPPORT_ATTACHMENT_BYTES_MAX`, which the database CHECK repeats.
 */
export const SUPPORT_ATTACHMENT_BASE64_MAX = 1_900_000;
export const SUPPORT_ATTACHMENT_BYTES_MAX = 1_500_000;

const messageBody = z.string().trim().min(1).max(SUPPORT_MESSAGE_MAX);

const attachmentIds = z.array(z.uuid()).max(SUPPORT_ATTACHMENTS_MAX);

/** `POST /api/support/tickets` body. */
export const CreateTicketSchema = z.strictObject({
  category: SupportCategorySchema,
  message: messageBody,
  providedName: z.string().trim().max(SUPPORT_PROVIDED_NAME_MAX).optional(),
  route: z.string().max(SUPPORT_ROUTE_MAX).optional(),
  appVersion: z.string().max(SUPPORT_APP_VERSION_MAX),
  platform: SupportPlatformSchema,
  locale: z.string().max(SUPPORT_LOCALE_MAX).optional(),
  timezone: z.string().max(SUPPORT_LOCALE_MAX).optional(),
  attachmentIds: attachmentIds.optional(),
});

export type CreateTicket = z.infer<typeof CreateTicketSchema>;

/** `POST /api/support/tickets/:id/messages` body. */
export const CreateMessageSchema = z.strictObject({
  body: messageBody,
  attachmentIds: attachmentIds.optional(),
});

export type CreateMessage = z.infer<typeof CreateMessageSchema>;

/** `POST /api/support/attachments` body (the receipts upload shape). */
export const UploadAttachmentSchema = z.strictObject({
  imageBase64: z.string().min(100).max(SUPPORT_ATTACHMENT_BASE64_MAX),
  mimeType: SupportAttachmentMimeSchema,
});

export type UploadAttachment = z.infer<typeof UploadAttachmentSchema>;

/** `POST /api/support/attachments` response: the id only, never a path. */
export const UploadAttachmentResponseSchema = z.strictObject({
  attachmentId: z.uuid(),
  mime: SupportAttachmentMimeSchema,
  sizeBytes: z.number().int().positive().max(SUPPORT_ATTACHMENT_BYTES_MAX),
});

export type UploadAttachmentResponse = z.infer<
  typeof UploadAttachmentResponseSchema
>;

/** One ticket as its owner sees it. Timestamps are ISO 8601 strings. */
export const SupportTicketSchema = z.object({
  id: z.uuid(),
  category: SupportCategorySchema,
  status: TicketStatusSchema,
  subject: z.string().max(SUPPORT_SUBJECT_MAX),
  providedName: z.string().max(SUPPORT_PROVIDED_NAME_MAX).nullable(),
  source: SupportSourceSchema,
  context: SupportContextSchema,
  createdAt: z.string(),
  updatedAt: z.string(),
  firstResponseAt: z.string().nullable(),
  solvedAt: z.string().nullable(),
  closedAt: z.string().nullable(),
});

export type SupportTicket = z.infer<typeof SupportTicketSchema>;

/**
 * One message as its ticket's owner sees it. Staff-only notes are filtered
 * out in SQL before a row reaches this shape, so it carries no audience
 * field at all.
 */
export const SupportMessageSchema = z.object({
  id: z.uuid(),
  ticketId: z.uuid(),
  authorRole: SupportAuthorRoleSchema,
  body: z.string().max(SUPPORT_MESSAGE_MAX),
  createdAt: z.string(),
});

export type SupportMessage = z.infer<typeof SupportMessageSchema>;

/** One attachment as its owner sees it: an id to stream by, never a path. */
export const SupportAttachmentSchema = z.object({
  id: z.uuid(),
  ticketId: z.uuid().nullable(),
  messageId: z.uuid().nullable(),
  mime: SupportAttachmentMimeSchema,
  sizeBytes: z.number().int().positive().max(SUPPORT_ATTACHMENT_BYTES_MAX),
  createdAt: z.string(),
});

export type SupportAttachment = z.infer<typeof SupportAttachmentSchema>;

/** `GET /api/support/tickets/:id` response and the `POST /tickets` 201 body. */
export const TicketWithThreadSchema = z.object({
  ticket: SupportTicketSchema,
  messages: z.array(SupportMessageSchema),
  attachments: z.array(SupportAttachmentSchema),
});

export type TicketWithThread = z.infer<typeof TicketWithThreadSchema>;

/**
 * `POST /api/support/tickets/:id/messages` 201 body: the reply, the
 * attachments it bound, and the ticket's status after it (`open` again when
 * the reply reopened a pending or solved ticket).
 */
export const CreateMessageResponseSchema = z.object({
  message: SupportMessageSchema,
  attachments: z.array(SupportAttachmentSchema),
  status: TicketStatusSchema,
});

export type CreateMessageResponse = z.infer<typeof CreateMessageResponseSchema>;

/** `GET /api/support/tickets` response: the caller's tickets, newest first. */
export const TicketListSchema = z.object({
  tickets: z.array(SupportTicketSchema),
});

export type TicketList = z.infer<typeof TicketListSchema>;

/** `GET /api/support/profile` response (parent plan D47: the latest name given). */
export const SupportProfileSchema = z.object({
  providedName: z.string().max(SUPPORT_PROVIDED_NAME_MAX).nullable(),
});

export type SupportProfile = z.infer<typeof SupportProfileSchema>;
