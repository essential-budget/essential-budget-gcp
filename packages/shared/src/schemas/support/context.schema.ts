import { z } from 'zod';
import { SupportPlatformSchema } from './enums';

/**
 * The context capsule attached to every ticket (spec §5, parent plan D44).
 *
 * Built server-side at create; the client never supplies it. This object is
 * the allowlist: adding a field means editing this schema, the feature
 * README and legal ledger row L2 first, which is why the object is strict
 * (an unknown key fails to parse instead of being stripped and forgotten).
 *
 * Every field is nullable: a lookup that fails nulls its field and appends
 * the field name to `_degraded`, and the ticket still saves. Excluded by
 * design: budget, transaction and receipt content, balances, IP address,
 * Firebase UID, anything about other users, and error stack traces.
 */

/** At most this many recent errors travel in the capsule. */
export const SUPPORT_CONTEXT_RECENT_ERRORS_MAX = 10;

/** One recent frontend error, without its stack. */
export const SupportRecentErrorSchema = z.strictObject({
  errorName: z.string(),
  errorMessage: z.string(),
  url: z.string(),
  /** ISO 8601. */
  createdAt: z.string(),
});

export type SupportRecentError = z.infer<typeof SupportRecentErrorSchema>;

export const SupportContextSchema = z.strictObject({
  // From the client body (version and platform are shown to the user).
  appVersion: z.string().nullable(),
  platform: SupportPlatformSchema.nullable(),
  route: z.string().nullable(),
  // From the request headers or the client body.
  userAgent: z.string().nullable(),
  locale: z.string().nullable(),
  timezone: z.string().nullable(),
  // From the subscription service (only the fields it already returns).
  isPremium: z.boolean().nullable(),
  tier: z.string().nullable(),
  // From `users`.
  accountAgeDays: z.number().int().nonnegative().nullable(),
  /** ISO 8601. */
  lastLoginAt: z.string().nullable(),
  // From the Plaid tables.
  plaidLinked: z.boolean().nullable(),
  /** ISO 8601. */
  lastPlaidSyncAt: z.string().nullable(),
  lastPlaidSyncStatus: z.string().nullable(),
  // Counts only, never content.
  budgetCount: z.number().int().nonnegative().nullable(),
  receiptCount: z.number().int().nonnegative().nullable(),
  // The last 24 hours of frontend errors, capped, without stacks.
  recentErrors: z
    .array(SupportRecentErrorSchema)
    .max(SUPPORT_CONTEXT_RECENT_ERRORS_MAX)
    .nullable(),
  /** The names of the fields whose lookup failed (the builder's own list). */
  _degraded: z.array(z.string()),
});

export type SupportContext = z.infer<typeof SupportContextSchema>;

/** The capsule's field names, in schema order, minus the builder's own `_degraded`. */
export const SUPPORT_CONTEXT_FIELDS = Object.keys(
  SupportContextSchema.shape,
).filter((key) => key !== '_degraded') as ReadonlyArray<
  Exclude<keyof SupportContext, '_degraded'>
>;
