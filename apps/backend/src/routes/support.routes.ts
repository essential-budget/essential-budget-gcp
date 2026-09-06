import { Hono, type MiddlewareHandler } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  CreateMessageSchema,
  CreateTicketSchema,
  UploadAttachmentSchema,
  type CreateMessageResponse,
  type SupportProfile,
  type TicketList,
  type TicketWithThread,
  type UploadAttachmentResponse,
} from '@my-eb-app/shared/schemas/support';
import {
  requireAuth,
  requireBetaFeature,
  type BetaFeatureLookup,
} from '../middleware/auth';
import type { RepositoryOptions } from '../repositories/base.repository';
import {
  createSupportRepository,
  type SupportRepository,
} from '../repositories/support.repository';
import {
  createSupportAttachmentDeps,
  loadAttachment,
  stageAttachment,
  type SupportAttachmentDeps,
} from '../services/support-attachment.service';
import {
  buildSupportContext,
  createSupportContextDeps,
  type SupportContextDeps,
} from '../services/support-context.service';
import type { UserFacts } from '../repositories/support-context.repository';

/** Cap on the two request headers copied into the capsule. */
const CAPSULE_HEADER_MAX = 512;
import {
  createSupportNotifyDeps,
  notifyTeamOfTicket,
  notifyTeamOfUserMessage,
  type SupportNotifyDeps,
} from '../services/support-notify.service';
import type { User } from '../types/frontend-types';
import {
  checkRateLimit,
  RATE_LIMITS,
  type RateLimitConfig,
  type RateLimitResult,
} from '../utils/rate-limiter';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { jsonValidator } from '../utils/validation-helpers';
import { notFound, refuse, refusing } from './support-errors';
import { attachmentResponse, uuidParam } from './support-route-helpers';

/**
 * User-side support API, mounted at `/api/support` (support tickets A1,
 * spec §7, milestone R6 to R11, R14, R15). Every route is `requireAuth`
 * first, then the beta GATE (support modal A2, R2, S8: `deps.gate`,
 * `requireBetaFeature('support')` in production, registered on `'*'` by
 * `registerSupportRoutes` so no handler can be reached without it and the
 * unit test can inject a fake and watch it run); each handler then runs, in
 * this order, the rate limit where the spec lists one, `jsonValidator` on
 * the body, the repository call with `pgUserId` (never the Firebase uid) so
 * every statement carries the ownership predicate of spec §6, and, after
 * the commit, the team email.
 *
 *   | route                                 | limit (R15)               | answers                                            |
 *   | POST /tickets                         | SUPPORT_TICKET_CREATE     | 201 { ticket, messages, attachments }              |
 *   | GET  /tickets                         |                           | 200 { tickets }                                    |
 *   | GET  /tickets/:id                     |                           | 200 { ticket, messages (public), attachments }     |
 *   | POST /tickets/:id/messages            | SUPPORT_MESSAGE_CREATE    | 201 { message, attachments, status }               |
 *   | POST /attachments                     | SUPPORT_ATTACHMENT_UPLOAD | 201 { attachmentId, mime, sizeBytes }              |
 *   | GET  /tickets/:id/attachments/:aid    |                           | 200 the bytes, Content-Type from the row           |
 *   | GET  /profile                         |                           | 200 { providedName }                               |
 *
 * REFUSALS (slice plan decision 6, `support-errors.ts`): a body that fails
 * the shared schema is `jsonValidator`'s `400 { error: 'Invalid input',
 * details }` before any database work; an ownership miss or a malformed id
 * is `404 NOT_FOUND` (a miss never confirms the row exists); a reply on a
 * closed ticket `409 TICKET_CLOSED { ticketId }`; an attachment id that is
 * not the caller's, is already bound or is repeated `400 ATTACHMENT_INVALID`
 * (the whole create or reply rolls back); an upload whose bytes are not a
 * JPEG, PNG, WebP or HEIC, disagree with the declared type, or exceed the
 * cap `400 ATTACHMENT_REJECTED`; a storage failure `502 STORAGE_UNAVAILABLE`
 * with the attachment service's fixed message (the driver's error, which
 * names the path or the bucket, goes to the server log through the helper,
 * never into the body); an exhausted limit `429 RATE_LIMITED` with
 * `Retry-After` in seconds.
 *
 * THE LIMIT RUNS BEFORE VALIDATION, as the slice plan orders the chain: a
 * counter bounds what a caller can make the server do, and a malformed body
 * still cost a request. The capsule (R9) is built before the create
 * transaction opens, so a slow or failing lookup degrades a field and never
 * holds a transaction. The emails (R14) run after the commit through the
 * notify service, which never throws; the request answers 201 whatever the
 * email did.
 *
 * COLLABORATORS ARE INJECTED (`SupportRouteDeps`): the unit test registers
 * the same handlers on a router with a stub auth and fake collaborators,
 * so nothing is `mock.module`d (process-wide in bun, D-034/D-035). The
 * default export is the real router: `requireAuth`, then the handlers with
 * `REAL_SUPPORT_ROUTE_DEPS`. Mounted in `index.ts` beside
 * `/api/admin/support`, before the `/api` sub-apps that register a wildcard
 * `requireAuth`, so this router's own chain is what answers.
 */

export type SupportEnv = {
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    pgUser: User;
  };
};

export type SupportApp = Hono<SupportEnv>;

/** The beta flag the whole user router sits behind (A2, S8). */
export const SUPPORT_BETA_FEATURE = 'support';

/**
 * The router's gate: `requireBetaFeature('support')` with the lookup left
 * injectable so a unit test can prove the flag name without a database.
 */
export function createSupportGate(
  lookup?: BetaFeatureLookup,
): MiddlewareHandler<SupportEnv> {
  return requireBetaFeature<SupportEnv>(SUPPORT_BETA_FEATURE, lookup);
}

/** The collaborators the handlers reach through, per request. */
export interface SupportRouteDeps {
  /** Runs after `requireAuth` on `'*'`, before every handler (R2). */
  gate: MiddlewareHandler<SupportEnv>;
  repository: (options: RepositoryOptions) => SupportRepository;
  contextDeps: (
    options: RepositoryOptions,
    account: UserFacts | null,
  ) => SupportContextDeps;
  attachmentDeps: (repository: SupportRepository) => SupportAttachmentDeps;
  notifyDeps: (options: RepositoryOptions) => SupportNotifyDeps;
  checkRateLimit: (
    key: string,
    config: RateLimitConfig,
  ) => Promise<RateLimitResult>;
  loadAttachment: (gcsPath: string) => Promise<Buffer>;
}

export const REAL_SUPPORT_ROUTE_DEPS: SupportRouteDeps = {
  gate: createSupportGate(),
  repository: (options) => createSupportRepository(options),
  contextDeps: (options, account) => createSupportContextDeps(options, account),
  attachmentDeps: (repository) => createSupportAttachmentDeps(repository),
  notifyDeps: (options) => createSupportNotifyDeps(options),
  checkRateLimit,
  loadAttachment: (gcsPath) => loadAttachment(gcsPath),
};

/** The three counters of R15, each keyed by the caller's PostgreSQL id. */
export type SupportRateLimitScope = 'ticket' | 'message' | 'attachment';

export function supportRateLimitKey(
  scope: SupportRateLimitScope,
  pgUserId: string,
): string {
  return `support:${scope}:${pgUserId}`;
}

/** `429 RATE_LIMITED` with `Retry-After` from `resetInSeconds` (S10). */
function rateLimited(
  deps: SupportRouteDeps,
  scope: SupportRateLimitScope,
  config: RateLimitConfig,
): MiddlewareHandler<SupportEnv> {
  return async (c, next) => {
    const result = await deps.checkRateLimit(
      supportRateLimitKey(scope, c.get('pgUserId')),
      config,
    );
    if (!result.allowed) {
      c.header('Retry-After', String(result.resetInSeconds));
      throw refuse(
        c,
        'RATE_LIMITED',
        `Too many requests; try again in ${result.resetInSeconds} seconds`,
        { retryAfterSeconds: result.resetInSeconds },
      );
    }
    await next();
  };
}

/**
 * Registers the gate, then the seven handlers, on `app`. The real router
 * below passes the real collaborators; the unit test passes fakes behind a
 * stub auth. The gate is registered HERE, on `'*'`, rather than at the mount
 * in `index.ts` or inside a handler, so it is one entry that every route
 * shares and that the deps can replace (R2's two wrong implementations).
 */
export function registerSupportRoutes(
  app: SupportApp,
  deps: SupportRouteDeps,
): void {
  app.use('*', deps.gate);

  app.post(
    '/tickets',
    rateLimited(deps, 'ticket', RATE_LIMITS.SUPPORT_TICKET_CREATE),
    jsonValidator(CreateTicketSchema),
    async (c) => {
      const pgUserId = c.get('pgUserId');
      const body = c.req.valid('json');
      const options = getRepositoryOptions(c);
      // The account facts come from the row requireAuth already loaded
      // (`up` = created_at, `in` = last_login); nothing re-reads `users`.
      const pgUser = c.get('pgUser');
      const account: UserFacts | null = pgUser?.up
        ? {
            createdAt: new Date(pgUser.up),
            lastLogin: pgUser.in ? new Date(pgUser.in) : null,
          }
        : null;

      // R7: the capsule first, in its own reads, so a lookup can never hold
      // the write transaction open or abort it (R9 degrades per field).
      const context = await buildSupportContext(
        pgUserId,
        {
          appVersion: body.appVersion,
          platform: body.platform,
          route: body.route,
          locale: body.locale,
          timezone: body.timezone,
        },
        {
          // Bounded like every client-supplied capsule field: a large
          // header must not land unbounded in the jsonb (review A5).
          userAgent: c.req.header('user-agent')?.slice(0, CAPSULE_HEADER_MAX),
          acceptLanguage: c.req
            .header('accept-language')
            ?.slice(0, CAPSULE_HEADER_MAX),
        },
        deps.contextDeps(options, account),
      );

      const repository = deps.repository(options);
      const created = await refusing(c, () =>
        repository.createTicket(pgUserId, {
          category: body.category,
          message: body.message,
          // An empty (trimmed) name is no name: `latestProvidedName` skips it.
          providedName: body.providedName || null,
          context,
          attachmentIds: body.attachmentIds ?? [],
        }),
      );

      // After the commit (R14, S11): best effort, recorded, never a failure.
      const opening = created.messages[0]!;
      await notifyTeamOfTicket(
        {
          ticket: {
            id: created.ticket.id,
            category: created.ticket.category,
            subject: created.ticket.subject,
            providedName: created.ticket.providedName,
          },
          message: { id: opening.id, body: opening.body },
          actorUserId: pgUserId,
        },
        deps.notifyDeps(options),
      );

      return c.json(created satisfies TicketWithThread, 201);
    },
  );

  app.get('/tickets', async (c) => {
    const pgUserId = c.get('pgUserId');
    const repository = deps.repository(getRepositoryOptions(c));
    const tickets = await repository.listOwn(pgUserId);
    return c.json({ tickets } satisfies TicketList);
  });

  app.get('/tickets/:id', async (c) => {
    const pgUserId = c.get('pgUserId');
    const ticketId = uuidParam(c, 'id');
    if (!ticketId) throw notFound(c, 'Ticket');
    const repository = deps.repository(getRepositoryOptions(c));
    const thread = await repository.findOwnWithThread(pgUserId, ticketId);
    if (!thread) throw notFound(c, 'Ticket');
    return c.json(thread satisfies TicketWithThread);
  });

  app.post(
    '/tickets/:id/messages',
    rateLimited(deps, 'message', RATE_LIMITS.SUPPORT_MESSAGE_CREATE),
    jsonValidator(CreateMessageSchema),
    async (c) => {
      const pgUserId = c.get('pgUserId');
      const body = c.req.valid('json');
      const ticketId = uuidParam(c, 'id');
      if (!ticketId) throw notFound(c, 'Ticket');
      const options = getRepositoryOptions(c);
      const repository = deps.repository(options);

      // R8: one statement decides (zero rows: not the caller's; `closed`:
      // thrown as TICKET_CLOSED, which rolls the touch back).
      const result = await refusing(c, () =>
        repository.addUserMessage(pgUserId, ticketId, {
          body: body.body,
          attachmentIds: body.attachmentIds ?? [],
        }),
      );
      if (!result) throw notFound(c, 'Ticket');

      await notifyTeamOfUserMessage(
        {
          ticket: result.ticket,
          message: { id: result.message.id, body: result.message.body },
          actorUserId: pgUserId,
        },
        deps.notifyDeps(options),
      );

      const response: CreateMessageResponse = {
        message: result.message,
        attachments: result.attachments,
        status: result.status,
      };
      return c.json(response, 201);
    },
  );

  app.post(
    '/attachments',
    rateLimited(deps, 'attachment', RATE_LIMITS.SUPPORT_ATTACHMENT_UPLOAD),
    jsonValidator(UploadAttachmentSchema),
    async (c) => {
      const pgUserId = c.get('pgUserId');
      const body = c.req.valid('json');
      const repository = deps.repository(getRepositoryOptions(c));
      // R10: sniffed, capped, staged under the caller, uploaded; the
      // response carries the id and never the path.
      const staged = await refusing(c, () =>
        stageAttachment(pgUserId, body, deps.attachmentDeps(repository)),
      );
      return c.json(staged satisfies UploadAttachmentResponse, 201);
    },
  );

  app.get('/tickets/:id/attachments/:aid', async (c) => {
    const pgUserId = c.get('pgUserId');
    const ticketId = uuidParam(c, 'id');
    const attachmentId = uuidParam(c, 'aid');
    if (!ticketId || !attachmentId) throw notFound(c, 'Attachment');
    const repository = deps.repository(getRepositoryOptions(c));
    // S7: the object streams through the backend under the ownership
    // predicate; the path comes from the row the predicate returned.
    const found = await repository.findOwnAttachment(
      pgUserId,
      ticketId,
      attachmentId,
    );
    if (!found) throw notFound(c, 'Attachment');

    // A driver failure is the service's STORAGE_UNAVAILABLE (fixed message,
    // the driver's error in its cause): the helper logs it and answers 502
    // with no path in the body.
    const bytes = await refusing(c, () => deps.loadAttachment(found.gcsPath));
    return attachmentResponse(c, bytes, found.attachment.mime);
  });

  app.get('/profile', async (c) => {
    const pgUserId = c.get('pgUserId');
    const repository = deps.repository(getRepositoryOptions(c));
    const providedName = await repository.latestProvidedName(pgUserId);
    return c.json({ providedName } satisfies SupportProfile);
  });
}

const supportApp: SupportApp = new Hono<SupportEnv>();

supportApp.use('*', requireAuth);
registerSupportRoutes(supportApp, REAL_SUPPORT_ROUTE_DEPS);

export default supportApp;
