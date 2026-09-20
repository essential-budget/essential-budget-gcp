import { Hono, type Context } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  CreateMacroSchema,
  PatchMacroSchema,
  PatchTicketSchema,
  QueueQuerySchema,
  StaffMessageSchema,
  type MacroList,
  type MacroResponse,
  type PatchTicketResponse,
  type QueuePage,
  type StaffMessageResponse,
  type StaffStats,
  type StaffThread,
  type StaffUserTickets,
} from '@my-eb-app/admin-shared';
import { requireAuth } from '../middleware/auth';
import { requireAdminKey } from '../middleware/admin-key';
import { getCorrelationId } from '../middleware/correlationId';
import { requireStaff } from '../middleware/staff';
import type { RepositoryOptions } from '../repositories/base.repository';
import {
  createNotificationRepository,
  type NotificationRepository,
} from '../repositories/notification.repository';
import {
  createSupportMacroRepository,
  type SupportMacroRepository,
} from '../repositories/support-macro.repository';
import {
  createSupportRepository,
  type StaffMessageResult,
  type SupportRepository,
} from '../repositories/support.repository';
import {
  createConsultantRepository,
  type ConsultantRepository,
} from '../repositories/consultant.repository';
import { registerConsultantRoutes } from './admin-consultants.routes';
import { loadAttachment } from '../services/support-attachment.service';
import {
  createSupportNotifyDeps,
  notifyUserOfStaffMessage,
  type SupportNotifyDeps,
} from '../services/support-notify.service';
import type { User } from '../types/frontend-types';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { jsonValidator, queryValidator } from '../utils/validation-helpers';
import { notFound, refusing } from './support-errors';
import { attachmentResponse, uuidParam } from './support-route-helpers';

/**
 * Staff support API, mounted at `/api/admin/support` (support tickets A1,
 * spec §7, milestone R12, R13, R14). The chain on every route, in this
 * order (S4, S5):
 *
 *   1. `requireAdminKey`  `X-Admin-Key` equals `ADMIN_API_KEY`, else
 *                         `401 ADMIN_KEY_REQUIRED`; an unkeyed caller never
 *                         reaches a token verification.
 *   2. `requireAuth`      the staff member's own Firebase ID token, loading
 *                         `pgUserId` like every other route.
 *   3. `requireStaff`     `users.is_staff` for that id, read per request,
 *                         else `403 NOT_STAFF`; sets `staffUserId`.
 *
 * The admin app's proxy sends both the key and the bearer on every
 * `api/admin/*` call (`apps/admin/src/lib/proxy-handler.ts`).
 *
 *   | route                               | answers                                              |
 *   | GET   /tickets?status=&category=&cursor= | 200 { rows, nextCursor } (the queue, 50 a page) |
 *   | GET   /tickets/:id                  | 200 { ticket, messages (all), attachments, events }  |
 *   | POST  /tickets/:id/messages         | 201 { message, status }                              |
 *   | PATCH /tickets/:id                  | 200 { ticket }                                       |
 *   | GET   /users/:userId/tickets        | 200 { tickets }                                      |
 *   | GET   /stats                        | 200 { byStatus, byCategory }                         |
 *   | GET   /tickets/:id/attachments/:aid | 200 the bytes, Content-Type from the row             |
 *   | GET   /macros                       | 200 { macros } (the whole library, newest first)     |
 *   | POST  /macros                       | 201 { macro }                                        |
 *   | PATCH /macros/:id                   | 200 { macro }                                        |
 *   | DELETE /macros/:id                  | 204 no content                                       |
 *   | GET   /consultants                  | 200 { consultants }                                  |
 *   | POST  /consultants                  | 201 { consultant }                                   |
 *   | GET   /consultants/:id/equity       | 200 { equity } ?from=&to=                             |
 *
 * THE FOUR MACRO ROUTES (support desk C, R2, R3; migration 149) are
 * registered here, on `adminSupportApp`, and not on a router of their own,
 * so they inherit the same three-link chain and `staffRouteList()` picks
 * them up: the R16 security e2e proves the chain on every route the registry
 * carries, so a macro route is covered the moment it exists. They reach
 * `support-macro.repository.ts` through `deps.macroRepository`, whose every
 * statement re-embeds the staff predicate the way the ticket statements do.
 * A macro has no owner and no ticket: it is shared team data, so the
 * predicate IS its row security. A write that affects no row (an unknown id,
 * or a revoke landing mid-flight) is the same `staff_write_zero_rows` warn
 * and the same 404 a ticket write gets.
 *
 * EVERY STATEMENT RE-EMBEDS THE STAFF CHECK. Handlers hand the repository
 * `staffUserId` (the id `requireStaff` set after reading `users.is_staff`
 * for this request), and every staff statement, reads included, carries
 * `EXISTS (SELECT 1 FROM users staff WHERE staff.id = ${staffUserId} AND
 * staff.is_staff)` (spec §6), so a revoke that lands between the middleware
 * and the statement reads or writes zero rows. Zero rows is `404
 * NOT_FOUND` here, never a 403 (a miss does not confirm the row exists),
 * and a zero-row WRITE also logs `staff_write_zero_rows` at warn with the
 * staff id and the request's correlation id (R12): it is either a revoke
 * landing mid-flight or a ticket that no longer exists, and an operator
 * should see which.
 *
 * A PUBLIC REPLY (R13) is one transaction in the repository: the message,
 * `open -> pending`, `first_response_at` set once, the `message_added` and
 * `status_changed` events; then, after the commit, two best-effort
 * deliveries to the ticket OWNER, neither of which can fail the request:
 * the in-app `support_reply` notification (support modal A2, R3) through
 * `deps.notifications(...).create(ownerPgUserId, 'support_reply',
 * { ticketId }, ownerFirebaseUid)`, both ids joined by the repository from
 * `users` so the SSE event routes to the owner and never to the staff
 * member whose uid the request carries; and the email (`ownerEmail`, the
 * same join; the staff member's address never reaches the notify service)
 * with the key `support:message:<messageId>`, recorded as an `email_sent`
 * event whatever happened (R14). No push builder exists for the type
 * (Amendment A1 #1 of the A2 milestone: the settings row and the push land
 * with D), so the row and the badge are what the owner gets. An INTERNAL
 * note is the message and its event only: no status move, no notification,
 * no email, no event beyond `message_added`. A PATCH writes one `{from, to}` event per
 * field whose value actually changed and stamps `solved_at` / `closed_at`
 * on the transition into that status.
 *
 * REFUSALS (`support-errors.ts`): a body or query that fails the
 * `@my-eb-app/admin-shared` schema is `400 { error: 'Invalid input',
 * details }` before any database work (the queue query is a strict object,
 * so an unknown parameter is refused rather than ignored); a cursor this
 * API did not issue is `400 CURSOR_INVALID`; a malformed id, a missing
 * ticket, attachment or user, and a zero-row write are `404 NOT_FOUND`; a
 * storage failure on the stream is `502 STORAGE_UNAVAILABLE` with the
 * fixed message (the driver's error goes to the server log, S7).
 *
 * COLLABORATORS ARE INJECTED (`AdminSupportRouteDeps`): the unit test
 * registers the same handlers on a router whose chain is a stub that sets
 * `pgUserId` and `staffUserId`, with fakes, so nothing is `mock.module`d
 * (process-wide in bun, D-034/D-035). `adminSupportApp` is the real router:
 * the three-middleware chain, then the handlers with
 * `REAL_ADMIN_SUPPORT_ROUTE_DEPS`.
 *
 * MOUNT ORDER (index.ts): right after `/api/admin/users` and before every
 * `/api`-mounted sub-app that registers `use('*', requireAuth)`. Mounted
 * later, a request with neither token nor key would be answered
 * `401 AUTH_REQUIRED` by one of those apps before this chain ran; the
 * integration and e2e suites assert `ADMIN_KEY_REQUIRED` for exactly that
 * request, which is what pins the order.
 */

export type AdminSupportEnv = {
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    pgUser: User;
    staffUserId: string;
  };
};

export type AdminSupportApp = Hono<AdminSupportEnv>;

/** The collaborators the handlers reach through, per request. */
export interface AdminSupportRouteDeps {
  repository: (options: RepositoryOptions) => SupportRepository;
  /** The canned replies' store (C, R2): its own file, the same staff predicate. */
  macroRepository: (options: RepositoryOptions) => SupportMacroRepository;
  /** Social Media consultant contracts and equity statements. */
  consultantRepository: (options: RepositoryOptions) => ConsultantRepository;
  notifyDeps: (options: RepositoryOptions) => SupportNotifyDeps;
  /** The in-app notification of a public reply (A2, R3). */
  notifications: (options: RepositoryOptions) => NotificationRepository;
  loadAttachment: (gcsPath: string) => Promise<Buffer>;
  log: {
    warn: (message: string, meta?: Record<string, unknown>) => void;
    error: (message: string, meta?: Record<string, unknown>) => void;
  };
}

/** The warn line a zero-row staff write leaves (spec §6, R12). */
export const STAFF_WRITE_ZERO_ROWS = 'staff_write_zero_rows';

/** The error line a failed `support_reply` notification leaves (A2, R3). */
export const SUPPORT_REPLY_NOTIFICATION_FAILED =
  'support_reply_notification_failed';

export const REAL_ADMIN_SUPPORT_ROUTE_DEPS: AdminSupportRouteDeps = {
  repository: (options) => createSupportRepository(options),
  macroRepository: (options) => createSupportMacroRepository(options),
  consultantRepository: (options) => createConsultantRepository(options),
  notifyDeps: (options) => createSupportNotifyDeps(options),
  notifications: (options) => createNotificationRepository(options),
  loadAttachment: (gcsPath) => loadAttachment(gcsPath),
  log: {
    warn: (message, meta) => console.warn(`[AdminSupport] ${message}`, meta),
    error: (message, meta) => console.error(`[AdminSupport] ${message}`, meta),
  },
};

/**
 * The owner's in-app `support_reply` row after a PUBLIC reply has committed
 * (A2, R3): the owner's PostgreSQL id for the row and the owner's Firebase
 * uid for the SSE event, both from the repository's `users` join. An
 * internal note writes nothing. Best effort like the email: a failure is
 * logged with the ids an operator needs and never reaches the response.
 */
async function notifyOwnerInApp(
  c: Context<AdminSupportEnv>,
  deps: AdminSupportRouteDeps,
  options: RepositoryOptions,
  result: StaffMessageResult,
): Promise<void> {
  if (result.message.visibility !== 'public') return;
  try {
    await deps
      .notifications(options)
      .create(
        result.ticket.userId,
        'support_reply',
        { ticketId: result.ticket.id },
        result.ticket.ownerFirebaseUid ?? undefined,
      );
  } catch (error) {
    deps.log.error(SUPPORT_REPLY_NOTIFICATION_FAILED, {
      ticketId: result.ticket.id,
      messageId: result.message.id,
      staffUserId: c.get('staffUserId'),
      correlationId: getCorrelationId(c),
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/**
 * The row a zero-row staff write was aiming at. `macroId` is null for a
 * CREATE, which names no existing row: a create that writes nothing can only
 * be the staff flag going away between `requireStaff` and the INSERT, and
 * the warn line should say so rather than omit the field.
 */
type ZeroRowTarget =
  | { ticketId: string }
  | { macroId: string | null }
  | { consultantId: string | null };

/**
 * A staff write that affected no row: the row is gone or the caller's flag
 * was revoked between `requireStaff` and the statement (S5). Logged with the
 * staff id under the request, then the same 404 a read miss gets. One
 * implementation for both tables (C, R2): the target discriminates the log
 * field and the noun in the refusal, and nothing else differs.
 */
function staffWriteZeroRows(
  c: Context<AdminSupportEnv>,
  deps: AdminSupportRouteDeps,
  target: ZeroRowTarget,
) {
  deps.log.warn(STAFF_WRITE_ZERO_ROWS, {
    staffUserId: c.get('staffUserId'),
    ...target,
    method: c.req.method,
    path: c.req.path,
    correlationId: getCorrelationId(c),
  });
  const what =
    'ticketId' in target
      ? 'Ticket'
      : 'macroId' in target
        ? 'Macro'
        : 'Consultant';
  return notFound(c, what);
}

/**
 * Registers the staff handlers on `app` (the seven of A1, C's four macro
 * routes, and the three consultant routes). The real router below passes
 * the real collaborators; the unit test passes fakes behind a stub chain.
 */
export function registerAdminSupportRoutes(
  app: AdminSupportApp,
  deps: AdminSupportRouteDeps,
): void {
  app.get('/tickets', queryValidator(QueueQuerySchema), async (c) => {
    const staffUserId = c.get('staffUserId');
    const query = c.req.valid('query');
    const repository = deps.repository(getRepositoryOptions(c));
    // Decision 3: a cursor this module did not issue is CURSOR_INVALID (400).
    const page = await refusing(c, () => repository.queue(staffUserId, query));
    return c.json(page satisfies QueuePage);
  });

  app.get('/stats', async (c) => {
    const staffUserId = c.get('staffUserId');
    const repository = deps.repository(getRepositoryOptions(c));
    const stats = await repository.stats(staffUserId);
    return c.json(stats satisfies StaffStats);
  });

  app.get('/tickets/:id', async (c) => {
    const staffUserId = c.get('staffUserId');
    const ticketId = uuidParam(c, 'id');
    if (!ticketId) throw notFound(c, 'Ticket');
    const repository = deps.repository(getRepositoryOptions(c));
    // The read writes `viewed_by_staff` in the same transaction (spec §6).
    const thread = await repository.findThreadForStaff(staffUserId, ticketId);
    if (!thread) throw notFound(c, 'Ticket');
    return c.json(thread satisfies StaffThread);
  });

  app.post(
    '/tickets/:id/messages',
    jsonValidator(StaffMessageSchema),
    async (c) => {
      const staffUserId = c.get('staffUserId');
      const body = c.req.valid('json');
      const ticketId = uuidParam(c, 'id');
      if (!ticketId) throw notFound(c, 'Ticket');
      const options = getRepositoryOptions(c);
      const repository = deps.repository(options);

      // Through `refusing`: the repository throws NOT_FOUND when the staff
      // flag is revoked between its two statements (code review F1).
      const result = await refusing(c, () =>
        repository.addStaffMessage(staffUserId, ticketId, {
          body: body.body,
          visibility: body.visibility,
        }),
      );
      if (!result) throw staffWriteZeroRows(c, deps, { ticketId });

      // After the commit (R3, R14, S11): the owner's ids and address from
      // the join, the staff member's never; an internal note delivers
      // nothing. The in-app row first (a local write), then the email.
      await notifyOwnerInApp(c, deps, options, result);
      await notifyUserOfStaffMessage(
        {
          ticket: {
            id: result.ticket.id,
            category: result.ticket.category,
            subject: result.ticket.subject,
            providedName: result.ticket.providedName,
          },
          message: {
            id: result.message.id,
            body: result.message.body,
            visibility: result.message.visibility,
          },
          ownerEmail: result.ticket.ownerEmail,
          staffUserId,
        },
        deps.notifyDeps(options),
      );

      const response: StaffMessageResponse = {
        message: result.message,
        status: result.ticket.status,
      };
      return c.json(response, 201);
    },
  );

  app.patch('/tickets/:id', jsonValidator(PatchTicketSchema), async (c) => {
    const staffUserId = c.get('staffUserId');
    const patch = c.req.valid('json');
    const ticketId = uuidParam(c, 'id');
    if (!ticketId) throw notFound(c, 'Ticket');
    const repository = deps.repository(getRepositoryOptions(c));

    const ticket = await repository.patchTicket(staffUserId, ticketId, patch);
    if (!ticket) throw staffWriteZeroRows(c, deps, { ticketId });

    return c.json({ ticket } satisfies PatchTicketResponse);
  });

  app.get('/users/:userId/tickets', async (c) => {
    const staffUserId = c.get('staffUserId');
    const userId = uuidParam(c, 'userId');
    if (!userId) throw notFound(c, 'User');
    const repository = deps.repository(getRepositoryOptions(c));
    const tickets = await repository.listUserTickets(staffUserId, userId);
    return c.json({ tickets } satisfies StaffUserTickets);
  });

  // -------------------------------------------------------------------------
  // Canned replies (C, R2, R3). Registered on this same router so the chain
  // and `staffRouteList()` cover them; nothing about them is ticket-scoped.
  // -------------------------------------------------------------------------

  app.get('/macros', async (c) => {
    const staffUserId = c.get('staffUserId');
    const macros = await deps
      .macroRepository(getRepositoryOptions(c))
      .list(staffUserId);
    return c.json({ macros } satisfies MacroList);
  });

  app.post('/macros', jsonValidator(CreateMacroSchema), async (c) => {
    const staffUserId = c.get('staffUserId');
    const body = c.req.valid('json');
    const repository = deps.macroRepository(getRepositoryOptions(c));

    // Zero rows on an INSERT names no row, so the warn carries a null id: it
    // can only be the staff flag going away mid-flight (S5).
    const macro = await repository.create(staffUserId, body);
    if (!macro) throw staffWriteZeroRows(c, deps, { macroId: null });

    return c.json({ macro } satisfies MacroResponse, 201);
  });

  app.patch('/macros/:id', jsonValidator(PatchMacroSchema), async (c) => {
    const staffUserId = c.get('staffUserId');
    const patch = c.req.valid('json');
    const macroId = uuidParam(c, 'id');
    if (!macroId) throw notFound(c, 'Macro');
    const repository = deps.macroRepository(getRepositoryOptions(c));

    const macro = await repository.patch(staffUserId, macroId, patch);
    if (!macro) throw staffWriteZeroRows(c, deps, { macroId });

    return c.json({ macro } satisfies MacroResponse);
  });

  app.delete('/macros/:id', async (c) => {
    const staffUserId = c.get('staffUserId');
    const macroId = uuidParam(c, 'id');
    if (!macroId) throw notFound(c, 'Macro');
    const repository = deps.macroRepository(getRepositoryOptions(c));

    const removed = await repository.remove(staffUserId, macroId);
    if (!removed) throw staffWriteZeroRows(c, deps, { macroId });

    // Nothing is left to return, and the desk re-reads nothing on a delete.
    return c.body(null, 204);
  });

  app.get('/tickets/:id/attachments/:aid', async (c) => {
    const staffUserId = c.get('staffUserId');
    const ticketId = uuidParam(c, 'id');
    const attachmentId = uuidParam(c, 'aid');
    if (!ticketId || !attachmentId) throw notFound(c, 'Attachment');
    const repository = deps.repository(getRepositoryOptions(c));
    // S7: the object streams through the backend under the staff predicate;
    // the path comes from the row the predicate returned.
    const found = await repository.findAttachmentForStaff(
      staffUserId,
      ticketId,
      attachmentId,
    );
    if (!found) throw notFound(c, 'Attachment');

    const bytes = await refusing(c, () => deps.loadAttachment(found.gcsPath));
    return attachmentResponse(c, bytes, found.attachment.mime);
  });

  registerConsultantRoutes(app, deps, (c, consultantId) =>
    staffWriteZeroRows(c, deps, { consultantId }),
  );
}

export const adminSupportApp: AdminSupportApp = new Hono<AdminSupportEnv>();

adminSupportApp.use('*', requireAdminKey);
adminSupportApp.use('*', requireAuth);
adminSupportApp.use('*', requireStaff);
registerAdminSupportRoutes(adminSupportApp, REAL_ADMIN_SUPPORT_ROUTE_DEPS);

/**
 * The prefix of the one stdout line `src/scripts/print-staff-routes.ts`
 * prints the list on. The e2e spec (which cannot import this module) carries
 * the same literal; the script's unit test holds the script to this constant.
 */
export const STAFF_ROUTES_MARKER = 'staff-routes: ';

/** One concrete staff route: an HTTP method and a router-relative path. */
export interface StaffRoute {
  method: string;
  path: string;
}

/**
 * The staff router's concrete routes (method + path), read from the Hono
 * app's own registry so the list can never drift from what is mounted. The
 * wildcard middleware entries (`ALL /*`) are excluded, and a route that
 * registers a validator beside its handler (two registry entries for one
 * method + path) is listed once. The R16 security e2e
 * (`e2e/tests/security/staff-routes.spec.ts`, D.1) reads this through
 * `src/scripts/print-staff-routes.ts` and asserts the three answers on
 * every entry, so a route registered here is covered the moment it exists.
 */
export function staffRouteList(): StaffRoute[] {
  const seen = new Set<string>();
  const routes: StaffRoute[] = [];
  for (const route of adminSupportApp.routes) {
    if (route.method === 'ALL') continue;
    const key = `${route.method} ${route.path}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push({ method: route.method, path: route.path });
  }
  return routes;
}
