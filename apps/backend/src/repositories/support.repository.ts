import type {
  SupportAttachment,
  SupportAttachmentMime,
  SupportCategory,
  SupportContext,
  SupportMessage,
  SupportTicket,
  TicketStatus,
  TicketWithThread,
} from '@my-eb-app/shared/schemas/support';
import {
  SUPPORT_CATEGORIES,
  SUPPORT_SUBJECT_MAX,
  TICKET_STATUSES,
} from '@my-eb-app/shared/schemas/support';
import type {
  MessageVisibility,
  QueueQuery,
  QueuePage,
  QueueRow,
  StaffAttachment,
  StaffStats,
  StaffThread,
  StaffThreadMessage,
  StaffTicket,
  TicketEvent,
  TicketEventKind,
} from '@my-eb-app/admin-shared';
import { STAFF_QUEUE_PAGE_SIZE } from '@my-eb-app/admin-shared';
import { BaseRepository, type RepositoryOptions } from './base.repository';

/**
 * The support desk's store (support tickets A1, spec §4, §6, §7; milestone
 * R6 to R8, R11 to R13; docs/core-platform/features/support-tickets/README.md).
 *
 * TWO SIDES, ONE PREDICATE EACH, IN EVERY STATEMENT.
 *
 *   - User methods take `pgUserId` first and carry ownership in the SQL:
 *     `t.user_id = ${pgUserId}` on tickets, and on messages and attachments
 *     an `EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = ... AND
 *     t.user_id = ${pgUserId})` or the row's own `user_id`. Inserts are
 *     `INSERT ... SELECT ... WHERE EXISTS (...)` so a forged ticket id writes
 *     zero rows. Staff-only notes are filtered in SQL (`visibility =
 *     'public'`), never in TypeScript, and the user-side message shape has no
 *     audience field to leak them through. Zero rows is `null` here and a
 *     404 in the route: an ownership miss never confirms that a row exists.
 *   - Staff methods take `staffUserId` first (the id `requireStaff` set after
 *     reading `users.is_staff` for this request) and re-embed the check in
 *     the SQL: `EXISTS (SELECT 1 FROM users staff WHERE staff.id =
 *     ${staffUserId} AND staff.is_staff)`, reads included, so a revoke that
 *     lands between the middleware and the statement reads or writes zero
 *     rows (`fn_set_staff(email, false, ...)` takes effect mid-flight, S5).
 *     These statements have no `user_id` predicate by design and each
 *     carries a `row-security-ignore` comment naming the chain and the
 *     embedded predicate (slice plan decision 8); the SQL scanner lists the
 *     four tables as user-scoped and would flag them otherwise.
 *
 * Multi-row writes run in one `executeInTransaction`. `addUserMessage`'s
 * decision is ONE statement (R8): the `UPDATE ... SET status = CASE ...
 * RETURNING status` with no status filter, so zero rows is "not mine" and a
 * returned `closed` is the refusal, rolled back by the throw. Nothing here
 * publishes an SSE event: a ticket is the caller's own record and no client
 * displays it live in A1.
 *
 * Wire names are the spec's camelCase (`providedName`, `firstResponseAt`,
 * representation decision 1); the `to*` mappers below are the one place the
 * `snake_case` rows are translated. Timestamps go out as ISO 8601 strings.
 * `context` is stored as jsonb through `sql.json` and comes back parsed.
 */

interface TicketRow {
  id: string;
  user_id: string;
  category: SupportCategory;
  status: TicketStatus;
  subject: string;
  provided_name: string | null;
  context: SupportContext;
  source: 'modal' | 'email';
  created_at: Date;
  updated_at: Date;
  first_response_at: Date | null;
  solved_at: Date | null;
  closed_at: Date | null;
}

interface MessageRow {
  id: string;
  ticket_id: string;
  author_user_id: string | null;
  author_role: 'user' | 'staff';
  visibility: MessageVisibility;
  body: string;
  created_at: Date;
}

interface AttachmentRow {
  id: string;
  user_id: string;
  ticket_id: string | null;
  message_id: string | null;
  gcs_path: string;
  mime: SupportAttachmentMime;
  size_bytes: number;
  created_at: Date;
}

interface EventRow {
  id: string;
  ticket_id: string;
  actor_user_id: string | null;
  kind: TicketEventKind;
  data: Record<string, unknown> | null;
  created_at: Date;
}

/** A queue row as selected: the ticket minus its capsule, plus the joins. */
interface QueueRowRecord extends Omit<TicketRow, 'context'> {
  user_email: string;
  is_premium: boolean | null;
  last_message_at: Date | null;
  /** Microsecond-precision UTC timestamp, the cursor's ordering key. */
  created_at_cursor: string;
}

/** What `addUserMessage`'s one decision statement returns. */
interface UserReplyDecisionRow {
  status: TicketStatus;
  previous_status: TicketStatus;
  category: SupportCategory;
  subject: string;
  provided_name: string | null;
}

/** What `addStaffMessage`'s ticket UPDATE returns. */
interface StaffReplyTicketRow {
  id: string;
  user_id: string;
  owner_email: string;
  owner_firebase_uid: string | null;
  subject: string;
  provided_name: string | null;
  category: SupportCategory;
  status: TicketStatus;
  previous_status: TicketStatus;
}

/** What `patchTicket`'s UPDATE returns: the row after, the three fields before. */
interface PatchedTicketRow extends TicketRow {
  user_email: string;
  previous_status: TicketStatus;
  previous_category: SupportCategory;
  previous_subject: string;
}

interface StatsRow {
  status: TicketStatus;
  category: SupportCategory;
  count: number;
}

const iso = (d: Date | null): string | null => (d ? d.toISOString() : null);

function toTicket(row: TicketRow): SupportTicket {
  return {
    id: row.id,
    category: row.category,
    status: row.status,
    subject: row.subject,
    providedName: row.provided_name,
    source: row.source,
    context: row.context,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    firstResponseAt: iso(row.first_response_at),
    solvedAt: iso(row.solved_at),
    closedAt: iso(row.closed_at),
  };
}

function toStaffTicket(row: TicketRow & { user_email: string }): StaffTicket {
  return { ...toTicket(row), userId: row.user_id, userEmail: row.user_email };
}

/** The user-side shape: no audience, no author id (spec §6). */
function toUserMessage(row: MessageRow): SupportMessage {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    authorRole: row.author_role,
    body: row.body,
    createdAt: row.created_at.toISOString(),
  };
}

function toStaffMessage(row: MessageRow): StaffThreadMessage {
  return {
    ...toUserMessage(row),
    visibility: row.visibility,
    authorUserId: row.author_user_id,
  };
}

/** Never the path: the object streams through the API by attachment id. */
function toAttachment(row: AttachmentRow): SupportAttachment {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    messageId: row.message_id,
    mime: row.mime,
    sizeBytes: row.size_bytes,
    createdAt: row.created_at.toISOString(),
  };
}

function toStaffAttachment(row: AttachmentRow): StaffAttachment {
  return { ...toAttachment(row), userId: row.user_id };
}

function toEvent(row: EventRow): TicketEvent {
  return {
    id: row.id,
    ticketId: row.ticket_id,
    actorUserId: row.actor_user_id,
    kind: row.kind,
    data: row.data,
    createdAt: row.created_at.toISOString(),
  };
}

function toQueueRow(row: QueueRowRecord): QueueRow {
  return {
    id: row.id,
    category: row.category,
    status: row.status,
    subject: row.subject,
    providedName: row.provided_name,
    source: row.source,
    createdAt: row.created_at.toISOString(),
    updatedAt: row.updated_at.toISOString(),
    firstResponseAt: iso(row.first_response_at),
    solvedAt: iso(row.solved_at),
    closedAt: iso(row.closed_at),
    userId: row.user_id,
    userEmail: row.user_email,
    isPremium: row.is_premium,
    lastMessageAt: iso(row.last_message_at),
  };
}

/**
 * The subject the server derives from the opening message (representation
 * decision 4): trimmed, runs of whitespace collapsed to one space, the first
 * `SUPPORT_SUBJECT_MAX` characters. Staff may edit it afterwards.
 */
export function deriveSubject(message: string): string {
  // Cut by code point so a surrogate pair at the boundary is kept whole
  // (branch review B6), then shortened until the UTF-16 length is within the
  // schema's `.max`, which counts units (code review F2): a subject of 120
  // emoji would otherwise be 240 units and fail the wire contract.
  const points = Array.from(message.trim().replace(/\s+/g, ' ')).slice(
    0,
    SUPPORT_SUBJECT_MAX,
  );
  while (points.join('').length > SUPPORT_SUBJECT_MAX) points.pop();
  return points.join('');
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CURSOR_TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** The queue cursor's decoded form: the last row's ordering key. */
export interface QueueCursor {
  /** ISO 8601 UTC with microseconds, as the queue statement emits it. */
  createdAt: string;
  id: string;
}

/**
 * The queue cursor (representation decision 3): base64url of
 * `${created_at}|${id}` of the page's last row. `created_at` is the
 * microsecond-precision ISO string the statement selects beside the row
 * (`created_at_cursor`), NOT the millisecond `Date` the driver hands back:
 * Postgres keeps six fractional digits, and a cursor truncated to three
 * would skip every ticket created inside the same millisecond as the last
 * row but before it in the order (`(created_at, id) < (cursor)` excludes
 * them).
 */
export function encodeQueueCursor(cursor: QueueCursor): string {
  return Buffer.from(`${cursor.createdAt}|${cursor.id}`, 'utf8').toString(
    'base64url',
  );
}

/** Null for anything that is not a cursor this module produced. */
export function decodeQueueCursor(encoded: string): QueueCursor | null {
  const decoded = Buffer.from(encoded, 'base64url').toString('utf8');
  const separator = decoded.indexOf('|');
  if (separator < 0) return null;
  const createdAt = decoded.slice(0, separator);
  const id = decoded.slice(separator + 1);
  if (!UUID_RE.test(id) || !CURSOR_TIMESTAMP_RE.test(createdAt)) return null;
  if (Number.isNaN(new Date(createdAt).getTime())) return null;
  return { createdAt, id };
}

export type SupportRepositoryErrorCode =
  | 'ATTACHMENT_INVALID'
  | 'NOT_FOUND'
  | 'TICKET_CLOSED'
  | 'CURSOR_INVALID';

/**
 * A domain refusal the route maps to its status (slice plan decision 6):
 * `ATTACHMENT_INVALID` 400 (an attachment id that is not the caller's, is
 * already bound, or is repeated: the bind wrote fewer rows than ids),
 * `TICKET_CLOSED` 409 with `ticketId`, `CURSOR_INVALID` 400. Thrown inside
 * the transaction, so the rows written before it are rolled back.
 */
export class SupportRepositoryError extends Error {
  constructor(
    readonly code: SupportRepositoryErrorCode,
    message: string,
    readonly ticketId?: string,
  ) {
    super(message);
    this.name = 'SupportRepositoryError';
  }
}

export interface CreateTicketInput {
  category: SupportCategory;
  message: string;
  providedName: string | null;
  context: SupportContext;
  attachmentIds: string[];
}

export interface AddUserMessageInput {
  body: string;
  attachmentIds: string[];
}

export interface UserMessageResult {
  message: SupportMessage;
  attachments: SupportAttachment[];
  /** The ticket's status after the reply (`open` again if it was pending or solved). */
  status: TicketStatus;
  /** The ticket fields the team email reads, from the same decision statement. */
  ticket: {
    id: string;
    category: SupportCategory;
    subject: string;
    providedName: string | null;
  };
}

export interface StagedAttachmentInput {
  id: string;
  gcsPath: string;
  mime: SupportAttachmentMime;
  sizeBytes: number;
}

export interface StaffMessageInput {
  body: string;
  visibility: MessageVisibility;
}

/** What a staff message changed, and what the notify service needs afterwards. */
export interface StaffMessageResult {
  message: StaffThreadMessage;
  ticket: {
    id: string;
    userId: string;
    /** The ticket owner's `users.email`: the ONLY address a public reply is sent to. */
    ownerEmail: string;
    /**
     * The ticket owner's `users.firebase_uid`, for the SSE routing of the
     * `support_reply` notification (A2, R3): the OWNER's, never the staff
     * member's, which is what `getRepositoryOptions(c)` would carry. Null
     * when the row has none (a user mid-deletion).
     */
    ownerFirebaseUid: string | null;
    subject: string;
    providedName: string | null;
    category: SupportCategory;
    status: TicketStatus;
    previousStatus: TicketStatus;
  };
}

export interface PatchTicketInput {
  status?: TicketStatus;
  category?: SupportCategory;
  subject?: string;
}

/** What `email_sent` events carry (spec §4). */
export interface EmailSentEventData {
  emailId: string | null;
  idempotencyKey: string;
  ok: boolean;
  error?: string;
}

export class SupportRepository extends BaseRepository<SupportTicket> {
  // -------------------------------------------------------------------------
  // User side
  // -------------------------------------------------------------------------

  /**
   * The ticket, its opening message, the staged attachments bound to both
   * and the `created` event, in one transaction (R7). The capsule is built by
   * the caller before this opens, so a capsule failure can never abort the
   * write and the transaction stays short.
   */
  async createTicket(
    pgUserId: string,
    input: CreateTicketInput,
  ): Promise<TicketWithThread> {
    return this.executeInTransaction(async () => {
      // row-security-ignore: insert with the authenticated caller as user_id
      const [ticketRow] = await this.sqlClient<TicketRow[]>`
        INSERT INTO support_tickets (user_id, category, subject, provided_name, context)
        VALUES (
          ${pgUserId}::uuid,
          ${input.category},
          ${deriveSubject(input.message)},
          ${input.providedName},
          ${this.sqlClient.json(input.context as never)}::jsonb
        )
        RETURNING id, user_id, category, status, subject, provided_name, context, source,
                  created_at, updated_at, first_response_at, solved_at, closed_at
      `;
      const message = await this.insertUserMessage(
        pgUserId,
        ticketRow.id,
        input.message,
      );
      const attachments = await this.bindAttachments(
        pgUserId,
        ticketRow.id,
        message.id,
        input.attachmentIds,
      );
      await this.insertUserEvent(ticketRow.id, pgUserId, 'created', null);
      return { ticket: toTicket(ticketRow), messages: [message], attachments };
    });
  }

  /** The caller's tickets, newest first (R11). */
  async listOwn(pgUserId: string): Promise<SupportTicket[]> {
    const rows = await this.sqlClient<TicketRow[]>`
      SELECT t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.context, t.source,
             t.created_at, t.updated_at, t.first_response_at, t.solved_at, t.closed_at
      FROM support_tickets t
      WHERE t.user_id = ${pgUserId}::uuid
      ORDER BY t.created_at DESC, t.id DESC
    `;
    return rows.map(toTicket);
  }

  /**
   * The caller's ticket with its PUBLIC messages and its attachments (R6,
   * R11), or null when the ticket is not theirs. The audience filter is in
   * the statement; a staff note never reaches TypeScript on this path.
   */
  async findOwnWithThread(
    pgUserId: string,
    ticketId: string,
  ): Promise<TicketWithThread | null> {
    const [ticketRow] = await this.sqlClient<TicketRow[]>`
      SELECT t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.context, t.source,
             t.created_at, t.updated_at, t.first_response_at, t.solved_at, t.closed_at
      FROM support_tickets t
      WHERE t.id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
    `;
    if (!ticketRow) return null;

    const [messages, attachments] = await Promise.all([
      this.sqlClient<MessageRow[]>`
        SELECT m.id, m.ticket_id, m.author_user_id, m.author_role, m.visibility, m.body, m.created_at
        FROM support_messages m
        WHERE m.ticket_id = ${ticketId}::uuid
          AND m.visibility = 'public'
          AND EXISTS (
            SELECT 1 FROM support_tickets t
            WHERE t.id = m.ticket_id AND t.user_id = ${pgUserId}::uuid
          )
        ORDER BY m.created_at, m.id
      `,
      this.sqlClient<AttachmentRow[]>`
        SELECT a.id, a.user_id, a.ticket_id, a.message_id, a.gcs_path, a.mime, a.size_bytes, a.created_at
        FROM support_attachments a
        WHERE a.ticket_id = ${ticketId}::uuid AND a.user_id = ${pgUserId}::uuid
        ORDER BY a.created_at, a.id
      `,
    ]);

    return {
      ticket: toTicket(ticketRow),
      messages: messages.map(toUserMessage),
      attachments: attachments.map(toAttachment),
    };
  }

  /**
   * A user reply (R8). The decision is ONE statement: the `UPDATE ... CASE`
   * reopens a pending or solved ticket, touches `updated_at`, and returns
   * the resulting status with no status filter in its WHERE, so zero rows
   * means "not the caller's" (null, a 404) and a returned `closed` is the
   * refusal (thrown, which rolls the touch back; 409 `TICKET_CLOSED`). The
   * `prev` CTE reads the status the same statement is about to change, for
   * the `status_changed` event a reopen writes; the ticket's category,
   * subject and name ride along for the team email so the route needs no
   * second read. Then the message, the attachment binds and the
   * `message_added` event, all in the transaction.
   */
  async addUserMessage(
    pgUserId: string,
    ticketId: string,
    input: AddUserMessageInput,
  ): Promise<UserMessageResult | null> {
    return this.executeInTransaction(async () => {
      const [decision] = await this.sqlClient<UserReplyDecisionRow[]>`
        WITH prev AS (
          SELECT t.status AS previous_status
          FROM support_tickets t
          WHERE t.id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
          FOR UPDATE
        )
        UPDATE support_tickets t
        SET status = CASE WHEN t.status IN ('pending', 'solved') THEN 'open' ELSE t.status END,
            updated_at = now()
        FROM prev
        WHERE t.id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
        RETURNING t.status, prev.previous_status, t.category, t.subject, t.provided_name
      `;
      if (!decision) return null;
      if (decision.status === 'closed') {
        throw new SupportRepositoryError(
          'TICKET_CLOSED',
          'This ticket is closed; open a new one and reference it',
          ticketId,
        );
      }

      const message = await this.insertUserMessage(
        pgUserId,
        ticketId,
        input.body,
      );
      const attachments = await this.bindAttachments(
        pgUserId,
        ticketId,
        message.id,
        input.attachmentIds,
      );
      if (decision.previous_status !== decision.status) {
        await this.insertUserEvent(ticketId, pgUserId, 'status_changed', {
          from: decision.previous_status,
          to: decision.status,
        });
      }
      await this.insertUserEvent(ticketId, pgUserId, 'message_added', {
        messageId: message.id,
      });
      return {
        message,
        attachments,
        status: decision.status,
        ticket: {
          id: ticketId,
          category: decision.category,
          subject: decision.subject,
          providedName: decision.provided_name,
        },
      };
    });
  }

  /** The latest non-null name the caller gave on their own tickets (D47). */
  async latestProvidedName(pgUserId: string): Promise<string | null> {
    const [row] = await this.sqlClient<Array<{ provided_name: string }>>`
      SELECT t.provided_name
      FROM support_tickets t
      WHERE t.user_id = ${pgUserId}::uuid AND t.provided_name IS NOT NULL
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT 1
    `;
    return row?.provided_name ?? null;
  }

  /**
   * A staged attachment row (`ticket_id NULL`) owned by the caller (R10).
   * The id and the path are the attachment service's, both derived
   * server-side; the client never sees the path.
   */
  async createStagedAttachment(
    pgUserId: string,
    input: StagedAttachmentInput,
  ): Promise<SupportAttachment> {
    // row-security-ignore: insert with the authenticated caller as user_id
    const [row] = await this.sqlClient<AttachmentRow[]>`
      INSERT INTO support_attachments (id, user_id, gcs_path, mime, size_bytes)
      VALUES (${input.id}::uuid, ${pgUserId}::uuid, ${input.gcsPath}, ${input.mime}, ${input.sizeBytes})
      RETURNING id, user_id, ticket_id, message_id, gcs_path, mime, size_bytes, created_at
    `;
    return toAttachment(row);
  }

  /**
   * Removes the caller's still-staged row after the upload behind it failed
   * (502 `STORAGE_UNAVAILABLE`). The delete trigger enqueues the path into
   * `pending_storage_deletions`; the drain job treats a missing object as
   * done. Returns whether a row went.
   */
  async deleteStagedAttachment(
    pgUserId: string,
    attachmentId: string,
  ): Promise<boolean> {
    const result = await this.sqlClient`
      DELETE FROM support_attachments a
      WHERE a.id = ${attachmentId}::uuid
        AND a.user_id = ${pgUserId}::uuid
        AND a.ticket_id IS NULL
    `;
    return result.count > 0;
  }

  /**
   * One of the caller's attachments on one of their tickets, with the path
   * the route streams from (S7). Null on any miss.
   */
  async findOwnAttachment(
    pgUserId: string,
    ticketId: string,
    attachmentId: string,
  ): Promise<{ attachment: SupportAttachment; gcsPath: string } | null> {
    const [row] = await this.sqlClient<AttachmentRow[]>`
      SELECT a.id, a.user_id, a.ticket_id, a.message_id, a.gcs_path, a.mime, a.size_bytes, a.created_at
      FROM support_attachments a
      WHERE a.id = ${attachmentId}::uuid
        AND a.ticket_id = ${ticketId}::uuid
        AND a.user_id = ${pgUserId}::uuid
    `;
    if (!row) return null;
    return { attachment: toAttachment(row), gcsPath: row.gcs_path };
  }

  // -------------------------------------------------------------------------
  // Staff side
  // -------------------------------------------------------------------------

  /**
   * The queue (R13, representation decision 3): newest first, filtered by
   * status and category, `STAFF_QUEUE_PAGE_SIZE` rows per page, keyed by
   * `(created_at, id)`. One row more than the page is fetched to learn
   * whether a next page exists. `CURSOR_INVALID` on a cursor this module
   * did not produce.
   */
  async queue(staffUserId: string, query: QueueQuery): Promise<QueuePage> {
    let cursor: QueueCursor | null = null;
    if (query.cursor !== undefined) {
      cursor = decodeQueueCursor(query.cursor);
      if (!cursor) {
        throw new SupportRepositoryError(
          'CURSOR_INVALID',
          'The queue cursor is not one this API issued',
        );
      }
    }
    const rows = await this.selectQueueRows({
      staffUserId,
      status: query.status ?? null,
      category: query.category ?? null,
      cursor,
      targetPgUserId: null,
      limit: STAFF_QUEUE_PAGE_SIZE + 1,
    });
    const page = rows.slice(0, STAFF_QUEUE_PAGE_SIZE);
    const last = page[page.length - 1];
    const nextCursor =
      rows.length > STAFF_QUEUE_PAGE_SIZE && last
        ? encodeQueueCursor({ createdAt: last.created_at_cursor, id: last.id })
        : null;
    return { rows: page.map(toQueueRow), nextCursor };
  }

  /** One user's history in queue-row shape, newest first (R13). */
  async listUserTickets(
    staffUserId: string,
    targetPgUserId: string,
  ): Promise<QueueRow[]> {
    const rows = await this.selectQueueRows({
      staffUserId,
      status: null,
      category: null,
      cursor: null,
      targetPgUserId,
      limit: null,
    });
    return rows.map(toQueueRow);
  }

  /**
   * The whole thread as staff see it (R13): the ticket with its owner and
   * capsule, every message (internal notes included), every attachment and
   * every event, and the `viewed_by_staff` event this read writes (spec §6).
   * Null when there is no such ticket or the caller is no longer staff.
   */
  async findThreadForStaff(
    staffUserId: string,
    ticketId: string,
  ): Promise<StaffThread | null> {
    return this.executeInTransaction(async () => {
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const [ticketRow] = await this.sqlClient<
        Array<TicketRow & { user_email: string }>
      >`
        SELECT t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.context, t.source,
               t.created_at, t.updated_at, t.first_response_at, t.solved_at, t.closed_at,
               u.email AS user_email
        FROM support_tickets t
        JOIN users u ON u.id = t.user_id
        WHERE t.id = ${ticketId}::uuid
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      `;
      if (!ticketRow) return null;

      // One `viewed_by_staff` per staff member per hour: a refresh or a
      // back-navigation is not a new audit fact, and the events list this
      // read returns would otherwise grow by one row per open (code review F9).
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      await this.sqlClient`
        INSERT INTO support_ticket_events (ticket_id, actor_user_id, kind, data)
        SELECT ${ticketId}::uuid, ${staffUserId}::uuid, 'viewed_by_staff', NULL
        WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
          AND NOT EXISTS (
            SELECT 1 FROM support_ticket_events e
            WHERE e.ticket_id = ${ticketId}::uuid
              AND e.actor_user_id = ${staffUserId}::uuid
              AND e.kind = 'viewed_by_staff'
              AND e.created_at > now() - interval '1 hour'
          )
      `;

      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const messages = await this.sqlClient<MessageRow[]>`
        SELECT m.id, m.ticket_id, m.author_user_id, m.author_role, m.visibility, m.body, m.created_at
        FROM support_messages m
        WHERE m.ticket_id = ${ticketId}::uuid
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        ORDER BY m.created_at, m.id
      `;
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const attachments = await this.sqlClient<AttachmentRow[]>`
        SELECT a.id, a.user_id, a.ticket_id, a.message_id, a.gcs_path, a.mime, a.size_bytes, a.created_at
        FROM support_attachments a
        WHERE a.ticket_id = ${ticketId}::uuid
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        ORDER BY a.created_at, a.id
      `;
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const events = await this.sqlClient<EventRow[]>`
        SELECT e.id, e.ticket_id, e.actor_user_id, e.kind, e.data, e.created_at
        FROM support_ticket_events e
        WHERE e.ticket_id = ${ticketId}::uuid
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        ORDER BY e.created_at, e.id
      `;

      return {
        ticket: toStaffTicket(ticketRow),
        messages: messages.map(toStaffMessage),
        attachments: attachments.map(toStaffAttachment),
        events: events.map(toEvent),
      };
    });
  }

  /**
   * A staff message (R13). The ticket UPDATE is the existence-and-staff
   * check (zero rows: null, 404) and, for a PUBLIC reply, the `open ->
   * pending` move with `first_response_at` set once; an internal note only
   * touches `updated_at`. The owner's email and Firebase uid ride along
   * from the `users` join so the notify service and the notification's SSE
   * routing never have to look them up, and never get the staff member's.
   * Then the message row, the `message_added` event and,
   * when the status moved, the `status_changed` event.
   */
  async addStaffMessage(
    staffUserId: string,
    ticketId: string,
    input: StaffMessageInput,
  ): Promise<StaffMessageResult | null> {
    const isPublic = input.visibility === 'public';
    return this.executeInTransaction(async () => {
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const [ticket] = await this.sqlClient<StaffReplyTicketRow[]>`
        WITH prev AS (
          SELECT t.status AS previous_status
          FROM support_tickets t
          WHERE t.id = ${ticketId}::uuid
          FOR UPDATE
        )
        UPDATE support_tickets t
        SET status = CASE WHEN ${isPublic}::boolean AND t.status = 'open' THEN 'pending' ELSE t.status END,
            first_response_at = CASE WHEN ${isPublic}::boolean THEN COALESCE(t.first_response_at, now()) ELSE t.first_response_at END,
            updated_at = now()
        FROM prev, users u
        WHERE t.id = ${ticketId}::uuid
          AND u.id = t.user_id
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        RETURNING t.id, t.user_id, u.email AS owner_email, u.firebase_uid AS owner_firebase_uid,
                  t.subject, t.provided_name, t.category, t.status, prev.previous_status
      `;
      if (!ticket) return null;

      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const [messageRow] = await this.sqlClient<MessageRow[]>`
        INSERT INTO support_messages (ticket_id, author_user_id, author_role, visibility, body)
        SELECT ${ticketId}::uuid, ${staffUserId}::uuid, 'staff', ${input.visibility}::text, ${input.body}::text
        WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        RETURNING id, ticket_id, author_user_id, author_role, visibility, body, created_at
      `;
      if (!messageRow) {
        // Staff revoked between the two statements: the throw rolls the
        // ticket update back and the route answers its usual 404 (review B4).
        throw new SupportRepositoryError(
          'NOT_FOUND',
          'Ticket not found',
          ticketId,
        );
      }
      await this.insertStaffEvent(staffUserId, ticketId, 'message_added', {
        messageId: messageRow.id,
      });
      if (ticket.previous_status !== ticket.status) {
        await this.insertStaffEvent(staffUserId, ticketId, 'status_changed', {
          from: ticket.previous_status,
          to: ticket.status,
        });
      }

      return {
        message: toStaffMessage(messageRow),
        ticket: {
          id: ticket.id,
          userId: ticket.user_id,
          ownerEmail: ticket.owner_email,
          ownerFirebaseUid: ticket.owner_firebase_uid,
          subject: ticket.subject,
          providedName: ticket.provided_name,
          category: ticket.category,
          status: ticket.status,
          previousStatus: ticket.previous_status,
        },
      };
    });
  }

  /**
   * Staff edits (R13): each present field is applied, `solved` stamps
   * `solved_at` and `closed` stamps `closed_at` on the transition into that
   * status, and each field whose value actually changed writes its own
   * `{from, to}` event. Null when there is no such ticket or the caller is
   * no longer staff.
   */
  async patchTicket(
    staffUserId: string,
    ticketId: string,
    patch: PatchTicketInput,
  ): Promise<StaffTicket | null> {
    const status = patch.status ?? null;
    const category = patch.category ?? null;
    const subject = patch.subject ?? null;
    return this.executeInTransaction(async () => {
      // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
      const [row] = await this.sqlClient<PatchedTicketRow[]>`
        WITH prev AS (
          SELECT t.status AS previous_status, t.category AS previous_category, t.subject AS previous_subject
          FROM support_tickets t
          WHERE t.id = ${ticketId}::uuid
          FOR UPDATE
        )
        UPDATE support_tickets t
        SET status = COALESCE(${status}::text, t.status),
            category = COALESCE(${category}::text, t.category),
            subject = COALESCE(${subject}::text, t.subject),
            solved_at = CASE WHEN ${status}::text = 'solved' AND t.status <> 'solved' THEN now() ELSE t.solved_at END,
            closed_at = CASE WHEN ${status}::text = 'closed' AND t.status <> 'closed' THEN now() ELSE t.closed_at END,
            updated_at = now()
        FROM prev, users u
        WHERE t.id = ${ticketId}::uuid
          AND u.id = t.user_id
          AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
        RETURNING t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.context, t.source,
                  t.created_at, t.updated_at, t.first_response_at, t.solved_at, t.closed_at,
                  u.email AS user_email,
                  prev.previous_status, prev.previous_category, prev.previous_subject
      `;
      if (!row) return null;

      const changes: Array<[TicketEventKind, string, string]> = [];
      if (status !== null && row.previous_status !== row.status) {
        changes.push(['status_changed', row.previous_status, row.status]);
      }
      if (category !== null && row.previous_category !== row.category) {
        changes.push(['category_changed', row.previous_category, row.category]);
      }
      if (subject !== null && row.previous_subject !== row.subject) {
        changes.push(['subject_changed', row.previous_subject, row.subject]);
      }
      for (const [kind, from, to] of changes) {
        await this.insertStaffEvent(staffUserId, ticketId, kind, { from, to });
      }
      return toStaffTicket(row);
    });
  }

  /** Ticket counts by status and by category, every member present (R13). */
  async stats(staffUserId: string): Promise<StaffStats> {
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const rows = await this.sqlClient<StatsRow[]>`
      SELECT t.status, t.category, count(*)::int AS count
      FROM support_tickets t
      WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
      GROUP BY t.status, t.category
    `;
    const byStatus = Object.fromEntries(
      TICKET_STATUSES.map((s) => [s, 0]),
    ) as Record<TicketStatus, number>;
    const byCategory = Object.fromEntries(
      SUPPORT_CATEGORIES.map((c) => [c, 0]),
    ) as Record<SupportCategory, number>;
    for (const row of rows) {
      byStatus[row.status] += row.count;
      byCategory[row.category] += row.count;
    }
    return { byStatus, byCategory };
  }

  /** An attachment on a ticket, for the staff stream (R13, S7). Null on any miss. */
  async findAttachmentForStaff(
    staffUserId: string,
    ticketId: string,
    attachmentId: string,
  ): Promise<{ attachment: StaffAttachment; gcsPath: string } | null> {
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    const [row] = await this.sqlClient<AttachmentRow[]>`
      SELECT a.id, a.user_id, a.ticket_id, a.message_id, a.gcs_path, a.mime, a.size_bytes, a.created_at
      FROM support_attachments a
      WHERE a.id = ${attachmentId}::uuid
        AND a.ticket_id = ${ticketId}::uuid
        AND EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
    `;
    if (!row) return null;
    return { attachment: toStaffAttachment(row), gcsPath: row.gcs_path };
  }

  // -------------------------------------------------------------------------
  // After commit
  // -------------------------------------------------------------------------

  /**
   * The `email_sent` event the notify service writes after the commit that
   * produced the email (R14, S11). The ticket id is one this same request
   * just read or wrote under its ownership or staff predicate; the event is
   * a record of the attempt, success or failure, and is never user-facing.
   */
  async recordEmailEvent(
    ticketId: string,
    actorUserId: string | null,
    data: EmailSentEventData,
  ): Promise<void> {
    // row-security-ignore: post-commit audit row for a ticket id this request
    // already authorized (the write or read that produced the email)
    await this.sqlClient`
      INSERT INTO support_ticket_events (ticket_id, actor_user_id, kind, data)
      SELECT ${ticketId}::uuid, ${actorUserId}::uuid, 'email_sent', ${this.sqlClient.json(data as never)}::jsonb
      WHERE EXISTS (SELECT 1 FROM support_tickets t WHERE t.id = ${ticketId}::uuid)
    `;
  }

  // -------------------------------------------------------------------------
  // Private statements shared by the methods above
  // -------------------------------------------------------------------------

  private async insertUserMessage(
    pgUserId: string,
    ticketId: string,
    body: string,
  ): Promise<SupportMessage> {
    const [row] = await this.sqlClient<MessageRow[]>`
      INSERT INTO support_messages (ticket_id, author_user_id, author_role, visibility, body)
      SELECT ${ticketId}::uuid, ${pgUserId}::uuid, 'user', 'public', ${body}::text
      WHERE EXISTS (
        SELECT 1 FROM support_tickets t
        WHERE t.id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
      )
      RETURNING id, ticket_id, author_user_id, author_role, visibility, body, created_at
    `;
    return toUserMessage(row);
  }

  /**
   * Binds staged attachments to a ticket and message: only the caller's,
   * only still-staged ones (R7). Fewer rows than ids (a foreign id, an
   * already-bound id, or a repeated id) is `ATTACHMENT_INVALID`, thrown
   * inside the transaction so nothing of the create or reply survives.
   */
  private async bindAttachments(
    pgUserId: string,
    ticketId: string,
    messageId: string,
    attachmentIds: string[],
  ): Promise<SupportAttachment[]> {
    if (attachmentIds.length === 0) return [];
    const rows = await this.sqlClient<AttachmentRow[]>`
      UPDATE support_attachments a
      SET ticket_id = ${ticketId}::uuid, message_id = ${messageId}::uuid
      WHERE a.id = ANY(${attachmentIds}::uuid[])
        AND a.user_id = ${pgUserId}::uuid
        AND a.ticket_id IS NULL
      RETURNING a.id, a.user_id, a.ticket_id, a.message_id, a.gcs_path, a.mime, a.size_bytes, a.created_at
    `;
    if (rows.length !== attachmentIds.length) {
      throw new SupportRepositoryError(
        'ATTACHMENT_INVALID',
        'An attachment id is not yours, is already attached, or is repeated',
      );
    }
    return rows.map(toAttachment);
  }

  private async insertUserEvent(
    ticketId: string,
    pgUserId: string,
    kind: TicketEventKind,
    data: Record<string, unknown> | null,
  ): Promise<void> {
    const json = data === null ? null : this.sqlClient.json(data as never);
    await this.sqlClient`
      INSERT INTO support_ticket_events (ticket_id, actor_user_id, kind, data)
      SELECT ${ticketId}::uuid, ${pgUserId}::uuid, ${kind}::text, ${json}::jsonb
      WHERE EXISTS (
        SELECT 1 FROM support_tickets t
        WHERE t.id = ${ticketId}::uuid AND t.user_id = ${pgUserId}::uuid
      )
    `;
  }

  private async insertStaffEvent(
    staffUserId: string,
    ticketId: string,
    kind: TicketEventKind,
    data: Record<string, unknown> | null,
  ): Promise<void> {
    const json = data === null ? null : this.sqlClient.json(data as never);
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    await this.sqlClient`
      INSERT INTO support_ticket_events (ticket_id, actor_user_id, kind, data)
      SELECT ${ticketId}::uuid, ${staffUserId}::uuid, ${kind}::text, ${json}::jsonb
      WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId}::uuid AND staff.is_staff)
    `;
  }

  /**
   * The one queue-row statement, shared by the queue and a user's history:
   * the ticket without its capsule, the owner's email, `isPremium` lifted
   * from the capsule, the time of the last message, and the microsecond
   * `created_at` the cursor is built from. Every filter is `NULL OR ...` so
   * the statement text is the same whatever is asked; `LIMIT NULL` is no
   * limit.
   */
  private async selectQueueRows(args: {
    staffUserId: string;
    status: TicketStatus | null;
    category: SupportCategory | null;
    cursor: QueueCursor | null;
    /** The ticket owner to restrict to (a user's history), or null for all. */
    targetPgUserId: string | null;
    limit: number | null;
  }): Promise<QueueRowRecord[]> {
    const cursorAt = args.cursor?.createdAt ?? null;
    const cursorId = args.cursor?.id ?? null;
    // row-security-ignore: staff route; caller is requireAdminKey -> requireAuth -> requireStaff and the statement embeds EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND staff.is_staff)
    return this.sqlClient<QueueRowRecord[]>`
      SELECT t.id, t.user_id, t.category, t.status, t.subject, t.provided_name, t.source,
             t.created_at, t.updated_at, t.first_response_at, t.solved_at, t.closed_at,
             u.email AS user_email,
             (t.context->>'isPremium')::boolean AS is_premium,
             (SELECT max(m.created_at) FROM support_messages m WHERE m.ticket_id = t.id) AS last_message_at,
             to_char(t.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS created_at_cursor
      FROM support_tickets t
      JOIN users u ON u.id = t.user_id
      WHERE EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${args.staffUserId}::uuid AND staff.is_staff)
        AND (${args.status}::text IS NULL OR t.status = ${args.status}::text)
        AND (${args.category}::text IS NULL OR t.category = ${args.category}::text)
        AND (${args.targetPgUserId}::uuid IS NULL OR t.user_id = ${args.targetPgUserId}::uuid)
        AND (${cursorAt}::timestamptz IS NULL
             OR (t.created_at, t.id) < (${cursorAt}::timestamptz, ${cursorId}::uuid))
      ORDER BY t.created_at DESC, t.id DESC
      LIMIT ${args.limit}
    `;
  }
}

export function createSupportRepository(
  options?: RepositoryOptions,
): SupportRepository {
  return new SupportRepository(options);
}
