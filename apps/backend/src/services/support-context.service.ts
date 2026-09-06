import type {
  SupportContext,
  SupportPlatform,
  SupportRecentError,
} from '@my-eb-app/shared/schemas/support';
import { SUPPORT_CONTEXT_RECENT_ERRORS_MAX } from '@my-eb-app/shared/schemas/support';
import type { FrontendErrorRecord } from '@my-eb-app/shared/schemas';
import type { RepositoryOptions } from '../repositories/base.repository';
import { createFrontendErrorRepository } from '../repositories/frontend-error.repository';
import {
  createSupportContextRepository,
  type PlaidFacts,
  type UserFacts,
} from '../repositories/support-context.repository';
import { createSubscriptionService } from '../lib/services/subscription.service';

/**
 * The context capsule builder (support tickets A1, spec §5, milestone R7,
 * R9, S6, S9; `SupportContextSchema` is the allowlist and the wire shape).
 *
 * Built server-side before the create transaction opens (R7): the client
 * supplies only `appVersion`, `platform`, `route`, and optionally `locale`
 * and `timezone`; the request headers supply `User-Agent` and, failing a
 * body locale, `Accept-Language`; everything else is looked up here.
 *
 * DEGRADES PER LOOKUP, NEVER FAILS. Each lookup runs under
 * `Promise.allSettled`; a rejected one nulls the fields it feeds and appends
 * their names to `_degraded`, and the ticket still saves (R9: a throwing
 * subscription lookup yields `isPremium: null`, `tier: null`,
 * `_degraded: ['isPremium', 'tier']`). The lookups are independent, so they
 * run concurrently.
 *
 * The recent errors come from `FrontendErrorRepository.listForUser`, which
 * reads through `fn_frontend_errors_for_user` (SECURITY DEFINER; the only
 * read that returns rows under the production role, S6), asked for
 * `SUPPORT_CONTEXT_RECENT_ERRORS_MAX` rows, filtered here to the last 24
 * hours and stripped to four fields: NO `error_stack`, NO `component_stack`.
 *
 * The collaborators are injected (`SupportContextDeps`) the way the
 * object-storage and account-deletion services inject theirs, so the tests
 * never `mock.module` (process-wide in bun, D-034).
 */

/** The client half of the capsule (from the validated `CreateTicket` body). */
export interface SupportContextClientFields {
  appVersion: string;
  platform: SupportPlatform;
  route?: string;
  locale?: string;
  timezone?: string;
}

/** The request headers the capsule reads. */
export interface SupportContextHeaders {
  userAgent?: string;
  acceptLanguage?: string;
}

export interface SupportContextDeps {
  subscriptionStatus: (
    pgUserId: string,
  ) => Promise<{ isPremium: boolean; tier: string }>;
  userFacts: (pgUserId: string) => Promise<UserFacts | null>;
  plaidFacts: (pgUserId: string) => Promise<PlaidFacts>;
  budgetCount: (pgUserId: string) => Promise<number>;
  receiptCount: (pgUserId: string) => Promise<number>;
  /** `FrontendErrorRepository.listForUser` (the definer function), or a stand-in. */
  recentErrors: (
    pgUserId: string,
    limit: number,
  ) => Promise<FrontendErrorRecord[]>;
  /** Injected so the 24 h window and the account age are testable. */
  now: () => Date;
}

/** The real collaborators, per request (repository instances are per request). */
export function createSupportContextDeps(
  options: RepositoryOptions | undefined,
  /**
   * The caller's account facts as `requireAuth` already loaded them onto
   * `pgUser` (`up` = created_at, `in` = last_login): never re-queried here
   * (AGENTS.md rule 9, code review F5). Null when the row is gone.
   */
  account: UserFacts | null,
): SupportContextDeps {
  const facts = createSupportContextRepository(options);
  const errors = createFrontendErrorRepository(options);
  const subscriptions = createSubscriptionService(options);
  return {
    subscriptionStatus: (pgUserId) =>
      subscriptions.getSubscriptionStatus(pgUserId),
    userFacts: async () => account,
    plaidFacts: (pgUserId) => facts.plaidFacts(pgUserId),
    budgetCount: (pgUserId) => facts.budgetCount(pgUserId),
    receiptCount: (pgUserId) => facts.receiptCount(pgUserId),
    recentErrors: (pgUserId, limit) => errors.listForUser(pgUserId, limit),
    now: () => new Date(),
  };
}

const MS_PER_DAY = 86_400_000;
const RECENT_ERROR_WINDOW_MS = 24 * 60 * 60 * 1000;

/** The first language tag of an `Accept-Language` header, or null. */
export function localeFromAcceptLanguage(
  header: string | undefined,
): string | null {
  const first = header?.split(',')[0]?.split(';')[0]?.trim();
  return first ? first : null;
}

/**
 * The four allowlisted fields of the errors of the last 24 hours, at most
 * `SUPPORT_CONTEXT_RECENT_ERRORS_MAX`. The stack columns are not read.
 */
export function toRecentErrors(
  records: FrontendErrorRecord[],
  now: Date,
): SupportRecentError[] {
  const since = now.getTime() - RECENT_ERROR_WINDOW_MS;
  return records
    .filter((r) => new Date(r.created_at).getTime() > since)
    .slice(0, SUPPORT_CONTEXT_RECENT_ERRORS_MAX)
    .map((r) => ({
      errorName: r.error_name,
      errorMessage: r.error_message,
      url: r.url,
      createdAt: r.created_at,
    }));
}

/**
 * One lookup's contribution: the capsule fields it fills, and the names to
 * report when it fails. `fill` runs only on success.
 */
interface Lookup<T> {
  fields: ReadonlyArray<keyof SupportContext>;
  run: () => Promise<T>;
  fill: (value: T) => Partial<SupportContext>;
}

/** An absent or empty client fact is unknown: the capsule stores null (code review F7). */
function nonEmpty(value: string | undefined): string | null {
  return value !== undefined && value !== '' ? value : null;
}

export async function buildSupportContext(
  pgUserId: string,
  client: SupportContextClientFields,
  headers: SupportContextHeaders,
  deps: SupportContextDeps,
): Promise<SupportContext> {
  const now = deps.now();

  const lookups: Array<Lookup<unknown>> = [
    {
      fields: ['isPremium', 'tier'],
      run: () => deps.subscriptionStatus(pgUserId),
      fill: (s) => {
        const status = s as { isPremium: boolean; tier: string };
        return { isPremium: status.isPremium, tier: status.tier };
      },
    },
    {
      fields: ['accountAgeDays', 'lastLoginAt'],
      run: () => deps.userFacts(pgUserId),
      fill: (u) => {
        const facts = u as UserFacts | null;
        if (!facts) return { accountAgeDays: null, lastLoginAt: null };
        const age = Math.floor(
          (now.getTime() - facts.createdAt.getTime()) / MS_PER_DAY,
        );
        return {
          accountAgeDays: Math.max(0, age),
          lastLoginAt: facts.lastLogin ? facts.lastLogin.toISOString() : null,
        };
      },
    },
    {
      fields: ['plaidLinked', 'lastPlaidSyncAt', 'lastPlaidSyncStatus'],
      run: () => deps.plaidFacts(pgUserId),
      fill: (p) => {
        const plaid = p as PlaidFacts;
        return {
          plaidLinked: plaid.linked,
          lastPlaidSyncAt: plaid.lastSyncAt
            ? plaid.lastSyncAt.toISOString()
            : null,
          lastPlaidSyncStatus: plaid.lastSyncStatus,
        };
      },
    },
    {
      fields: ['budgetCount'],
      run: () => deps.budgetCount(pgUserId),
      fill: (n) => ({ budgetCount: n as number }),
    },
    {
      fields: ['receiptCount'],
      run: () => deps.receiptCount(pgUserId),
      fill: (n) => ({ receiptCount: n as number }),
    },
    {
      fields: ['recentErrors'],
      run: () => deps.recentErrors(pgUserId, SUPPORT_CONTEXT_RECENT_ERRORS_MAX),
      fill: (records) => ({
        recentErrors: toRecentErrors(records as FrontendErrorRecord[], now),
      }),
    },
  ];

  const settled = await Promise.allSettled(lookups.map((l) => l.run()));

  const context: SupportContext = {
    appVersion: client.appVersion,
    platform: client.platform,
    route: nonEmpty(client.route),
    userAgent: nonEmpty(headers.userAgent),
    locale:
      nonEmpty(client.locale) ??
      localeFromAcceptLanguage(headers.acceptLanguage),
    timezone: nonEmpty(client.timezone),
    isPremium: null,
    tier: null,
    accountAgeDays: null,
    lastLoginAt: null,
    plaidLinked: null,
    lastPlaidSyncAt: null,
    lastPlaidSyncStatus: null,
    budgetCount: null,
    receiptCount: null,
    recentErrors: null,
    _degraded: [],
  };

  settled.forEach((result, i) => {
    const lookup = lookups[i]!;
    if (result.status === 'fulfilled') {
      Object.assign(context, lookup.fill(result.value));
    } else {
      context._degraded.push(...lookup.fields);
    }
  });

  return context;
}
