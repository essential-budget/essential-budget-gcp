import { z } from 'zod';

/**
 * Support ticket enums shared by the user API (`/api/support`), the A2
 * modal and the staff desk.
 *
 * Design: docs/core-platform/features/support-tickets/README.md. The
 * database CHECK constraints in migration 148 carry the same member lists;
 * the two are kept in step by the schema tests and the migration tests.
 */

/** The closed category set (parent plan D42). */
export const SUPPORT_CATEGORIES = [
  'bug',
  'account',
  'payment',
  'feature_request',
  'question',
  'feedback',
] as const;

export const SupportCategorySchema = z.enum(SUPPORT_CATEGORIES);

export type SupportCategory = z.infer<typeof SupportCategorySchema>;

/**
 * The status model (parent plan D43): `open` -> `pending` (staff replied)
 * -> `solved` -> `closed`. A user reply on `pending`/`solved` reopens the
 * ticket; a reply on `closed` is refused.
 */
export const TICKET_STATUSES = ['open', 'pending', 'solved', 'closed'] as const;

export const TicketStatusSchema = z.enum(TICKET_STATUSES);

export type TicketStatus = z.infer<typeof TicketStatusSchema>;

/** Where the client runs; shown to the user in the modal and stored in the capsule. */
export const SUPPORT_PLATFORMS = ['web', 'ios', 'android'] as const;

export const SupportPlatformSchema = z.enum(SUPPORT_PLATFORMS);

export type SupportPlatform = z.infer<typeof SupportPlatformSchema>;

/** Where a ticket came from. `email` is laid down for the later B step. */
export const SupportSourceSchema = z.enum(['modal', 'email']);

export type SupportSource = z.infer<typeof SupportSourceSchema>;

/** Who wrote a message. */
export const SupportAuthorRoleSchema = z.enum(['user', 'staff']);

export type SupportAuthorRole = z.infer<typeof SupportAuthorRoleSchema>;

/** The image types an attachment may be; the server sniffs the bytes. */
export const SUPPORT_ATTACHMENT_MIMES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/heic',
] as const;

export const SupportAttachmentMimeSchema = z.enum(SUPPORT_ATTACHMENT_MIMES);

export type SupportAttachmentMime = z.infer<typeof SupportAttachmentMimeSchema>;
