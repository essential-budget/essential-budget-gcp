import { createMiddleware } from 'hono/factory';
import { verifyAuth, deleteUser } from '../lib/firebase-admin';
import { createSubscriptionService } from '../lib/services/subscription.service';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { sql } from '../db/config';
import { createUserRepository } from '../repositories/user.repository';
import { HTTPException } from 'hono/http-exception';
import type { Context } from 'hono';
import type { User } from '../types/frontend-types';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  isPremium: boolean;
  subscriptionTier: string;
}

/**
 * User row as returned by v_users for auth purposes. The shared User type
 * deliberately omits disabled_at (it must never reach client backups), so
 * the middleware reads it through this backend-local extension.
 */
type AuthUser = User & { disabled_at?: Date | null };

/**
 * Helper function to get client's country from Load Balancer headers
 */
function getClientCountry(c: Context): string {
  return c.req.header('X-Client-Region') || 'US';
}

/**
 * Decide whether the current request represents a fresh login that should
 * be recorded in users.last_login.
 *
 * Firebase's `auth_time` claim is the epoch seconds of the user's last
 * sign-in event. It persists across token refreshes and only advances on a
 * real re-auth (sign-in, sign-out + sign-in, password reset, sign-in on a
 * new device). Recording last_login only when auth_time has advanced past
 * the stored value keeps the column meaning what it says, instead of
 * tracking "last API call".
 *
 * LOW 3 cleanup: compare at whole-second resolution by truncating the
 * stored last_login to seconds before the comparison. Pre-cleanup the
 * stored value carried sub-second drift from `NOW()`, so equal-at-the-
 * second cases hinged on whether the millisecond fraction was above or
 * below auth_time*1000. Truncating makes the comparison deterministic
 * at the resolution Firebase actually provides.
 *
 * Known limitation: a sign-out + sign-in within the same wall-clock
 * second is indistinguishable from a same-session token refresh from
 * `auth_time` alone -- Firebase only emits second precision for this
 * claim. This case remains undetected. last_login is not used for any
 * security or audit decision (it's a "last seen" hint), so the cost
 * of the miss is bounded.
 */
export function shouldRecordLogin(
  authTimeSeconds: number,
  existingLastLogin: Date | null | undefined,
): boolean {
  if (!existingLastLogin) return true;
  const lastLoginSeconds = Math.floor(existingLastLogin.getTime() / 1000);
  return authTimeSeconds > lastLoginSeconds;
}

/**
 * Helper function to get client's IP address
 */
function getClientIP(c: Context): string {
  const forwardedFor = c.req.header('X-Forwarded-For')?.split(',')[0]?.trim();
  const realIp = c.req.header('X-Real-IP');

  if (forwardedFor && forwardedFor.toLowerCase() !== 'unknown') {
    return forwardedFor;
  }
  if (realIp && realIp.toLowerCase() !== 'unknown') {
    return realIp;
  }

  return '127.0.0.1';
}

/**
 * Enforce geo-blocking policy for new user signups
 * Returns true if signup is allowed, throws HTTPException if blocked
 */
async function enforceGeoBlocking(
  c: Context,
  firebaseUid: string,
  email: string,
  existingUser: (User & { signup_country?: string | null }) | null,
): Promise<{ allowed: boolean; country: string; ipAddress: string }> {
  const country = getClientCountry(c);
  const ipAddress = getClientIP(c);

  // If user already exists, check their signup_country
  if (existingUser) {
    // Existing user with US signup_country can access from anywhere (traveling)
    if (existingUser.signup_country === 'US') {
      return { allowed: true, country, ipAddress };
    }

    // Existing user with non-US signup_country should not exist (legacy data)
    // Delete Firebase user and reject
    try {
      await deleteUser(firebaseUid);
    } catch (error) {
      console.error('Failed to delete Firebase user:', error);
    }

    throw new HTTPException(403, {
      message: 'Account not eligible for access',
    });
  }

  // New user signup - enforce US-only policy
  if (country !== 'US') {
    // Delete the Firebase user that was just created
    try {
      await deleteUser(firebaseUid);
    } catch (error) {
      console.error('Failed to delete Firebase user:', error);
    }

    // Try to update attestation record if it exists
    const attestationId = c.req.header('X-Attestation-ID');
    if (attestationId) {
      try {
        await sql`
          UPDATE attestations
          SET resulted_in_signup = false,
              firebase_uid = ${firebaseUid},
              existing_user = false,
              rejection_reason = 'Non-US IP for new signup'
          WHERE attestation_id = ${attestationId}
        `;
      } catch (error) {
        console.error('Failed to update attestation:', error);
      }
    }

    throw new HTTPException(403, {
      message: 'New signups are only available from the United States',
    });
  }

  // US IP, new signup - allowed
  return { allowed: true, country, ipAddress };
}

/**
 * Shared authentication logic - extracts user without setting context.
 * Each middleware sets its own context type to preserve type safety.
 *
 * Handles:
 * - Auth header validation
 * - Token verification
 * - Geo-blocking enforcement
 * - PostgreSQL user creation/update
 *
 * @returns The decoded Firebase token and PostgreSQL user
 * @throws HTTPException on auth failure
 */
async function authenticateAndGetUser(c: Context): Promise<{
  decodedToken: DecodedIdToken;
  pgUser: User;
}> {
  const authStart = Date.now();
  const SLOW_AUTH_THRESHOLD_MS = 1000; // Log warning if auth takes > 1 second

  // 1. Auth header check
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    throw new HTTPException(401, {
      message: 'Authentication required',
      cause: { code: 'AUTH_REQUIRED' },
    });
  }

  const token = authHeader.substring(7);

  // 2. Verify token
  let decodedToken: DecodedIdToken;
  try {
    decodedToken = await verifyAuth(token);
  } catch (error) {
    console.error('Token verification failed:', error);
    throw new HTTPException(401, {
      message: 'Invalid authentication',
      cause: {
        code: 'AUTH_INVALID',
        userMessage: 'Your session has expired. Please sign in again.',
      },
    });
  }
  const afterTokenVerify = Date.now();

  // 3. Get or create PostgreSQL user with geo-blocking
  const timezone = c.req.header('X-Timezone');
  const userRepository = createUserRepository();

  // Check if user already exists
  const existingUser = await userRepository.findByFirebaseUid(decodedToken.uid);
  const afterUserLookup = Date.now();

  // Account-status enforcement (replaces Firebase checkRevoked, migration 070).
  // Runs before geo-blocking and before updateLogin so disabled users never
  // record logins. Costs nothing: disabled_at is a column on the row above.
  if (existingUser && (existingUser as AuthUser).disabled_at) {
    throw new HTTPException(403, {
      message: 'Account disabled',
      cause: {
        code: 'ACCOUNT_DISABLED',
        userMessage:
          'This account has been disabled. Contact support if you believe this is an error.',
      },
    });
  }

  // Enforce geo-blocking policy
  const { country, ipAddress } = await enforceGeoBlocking(
    c,
    decodedToken.uid,
    decodedToken.email || '',
    existingUser,
  );
  const afterGeoBlocking = Date.now();

  let pgUser: User;

  if (existingUser) {
    pgUser = existingUser;
    // Only record a login when Firebase reports a fresh authentication event;
    // skipping otherwise keeps last_login meaningful and avoids per-request
    // UPDATE traffic on the users table.
    if (shouldRecordLogin(decodedToken.auth_time, existingUser.in)) {
      await userRepository.updateLogin(
        pgUser.id,
        decodedToken.firebase?.sign_in_provider,
      );
    }
  } else {
    // New user - create with geo-blocking fields
    const attestationId = c.req.header('X-Attestation-ID');

    pgUser = await userRepository.create(
      decodedToken.uid,
      decodedToken.email || '',
      timezone,
      country,
      ipAddress,
      !!attestationId,
    );

    // Update attestation record if it exists
    if (attestationId) {
      try {
        await sql`
          UPDATE attestations
          SET resulted_in_signup = true,
              firebase_uid = ${decodedToken.uid},
              user_id = ${pgUser.id},
              existing_user = false
          WHERE attestation_id = ${attestationId}
        `;
      } catch (error) {
        console.error('Failed to update attestation:', error);
      }
    }
  }
  const afterUserUpdate = Date.now();

  // Log slow auth operations to help diagnose connection pool issues
  const totalMs = afterUserUpdate - authStart;
  if (totalMs > SLOW_AUTH_THRESHOLD_MS) {
    console.warn(`[Auth] Slow authentication detected (${totalMs}ms total):`, {
      tokenVerify: afterTokenVerify - authStart,
      userLookup: afterUserLookup - afterTokenVerify,
      geoBlocking: afterGeoBlocking - afterUserLookup,
      userUpdate: afterUserUpdate - afterGeoBlocking,
      uid: decodedToken.uid.substring(0, 8) + '...',
    });
  }

  return { decodedToken, pgUser };
}

// Hono convention: use createMiddleware for type-safe middleware
export const requireAuth = createMiddleware<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
    pgUser: User;
  };
}>(async (c, next) => {
  // Skip auth for OPTIONS requests (CORS preflight)
  if (c.req.method === 'OPTIONS') {
    return next();
  }

  // Skip if already authenticated in this request (idempotent)
  // This prevents redundant auth when multiple sub-apps at /api have wildcard auth middleware
  if (c.get('user') && c.get('pgUserId')) {
    return next();
  }

  try {
    const { decodedToken, pgUser } = await authenticateAndGetUser(c);

    // Set context - DecodedIdToken type preserved
    c.set('user', decodedToken);
    c.set('pgUserId', pgUser.id);
    c.set('pgUser', pgUser);

    await next();
  } catch (error) {
    // Convert HTTPException to JSON response format for backwards compatibility
    if (error instanceof HTTPException) {
      const cause = error.cause as
        | { code?: string; userMessage?: string }
        | undefined;
      return c.json(
        {
          error: error.message,
          code: cause?.code || 'AUTH_ERROR',
          message: cause?.userMessage || error.message,
        },
        error.status as 401 | 403,
      );
    }

    // Unexpected error
    console.error('Authentication failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
        message: 'Your session has expired. Please sign in again.',
      },
      401,
    );
  }
});

export const requirePremium = createMiddleware<{
  Variables: {
    user: AuthenticatedUser;
    pgUserId: string;
    pgUser: User;
  };
}>(async (c, next) => {
  // Skip auth for OPTIONS requests (CORS preflight)
  if (c.req.method === 'OPTIONS') {
    return next();
  }

  try {
    const { decodedToken, pgUser } = await authenticateAndGetUser(c);

    // Set pgUserId for route handlers
    c.set('pgUserId', pgUser.id);
    c.set('pgUser', pgUser);

    // Check premium subscription status
    const subscriptionService = createSubscriptionService();
    const subscriptionStatus = await subscriptionService.getSubscriptionStatus(
      pgUser.id,
    );

    if (!subscriptionStatus.isPremium) {
      return c.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'This feature requires an active premium subscription.',
          isPremium: false,
          subscriptionTier: subscriptionStatus.tier,
        },
        403,
      );
    }

    // Set context - AuthenticatedUser type (different from requireAuth)
    const user: AuthenticatedUser = {
      uid: decodedToken.uid,
      email: decodedToken.email,
      isPremium: subscriptionStatus.isPremium,
      subscriptionTier: subscriptionStatus.tier,
    };

    c.set('user', user);
    await next();
  } catch (error) {
    // Convert HTTPException to JSON response format for backwards compatibility
    if (error instanceof HTTPException) {
      const cause = error.cause as
        | { code?: string; userMessage?: string }
        | undefined;
      return c.json(
        {
          error: error.message,
          code: cause?.code || 'AUTH_ERROR',
          message: cause?.userMessage || error.message,
        },
        error.status as 401 | 403,
      );
    }

    // Unexpected error
    console.error('Authentication failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
        message: 'Your session has expired. Please sign in again.',
      },
      401,
    );
  }
});

// Export alias for compatibility with existing routes
export const authMiddleware = requireAuth;

export const requireUGCConsent = createMiddleware<{
  Variables: { pgUser: User };
}>(async (c, next) => {
  if (c.req.method === 'OPTIONS') return next();
  const pgUser = c.get('pgUser');
  if (!pgUser) {
    return c.json({ error: 'Authentication required' }, 401);
  }
  if (pgUser.ugc !== true) {
    return c.json(
      {
        error: 'Community-content consent required',
        code: 'UGC_CONSENT_REQUIRED',
      },
      403,
    );
  }
  return next();
});

/**
 * Middleware factory that requires a specific beta feature flag.
 * Must be used AFTER requirePremium or requireAuth (needs pgUserId in context).
 * Checks the user's beta_features array in the database.
 */
/**
 * The one database call this middleware makes, injectable so a test does not
 * have to reach for `mock.module`.
 *
 * Bun applies `mock.module` PROCESS-WIDE: a test that stubs the shared
 * `db/config` replaces the real client for every later test file in the same
 * run, which is what hung the entire backend suite (D-034). A trailing optional
 * argument defaulting to the real implementation is the seam the rest of this
 * codebase already uses for exactly this reason (`ObjectStorageDeps`, the
 * scheduled-job definitions, `recipePhotoDeps`).
 */
export type BetaFeatureLookup = (
  pgUserId: string,
) => Promise<Array<{ beta_features: string[] | null }>>;

const lookupBetaFeatures: BetaFeatureLookup = (pgUserId) =>
  sql<Array<{ beta_features: string[] | null }>>`
    SELECT beta_features FROM users WHERE id = ${pgUserId}::uuid
  `;

/**
 * The flags for this request, without a second read of `users` when
 * `requireAuth` already loaded the row (AGENTS.md rule 9; branch review A4).
 * `v_users` exposes the column as `beta`, so the fallback query runs only for
 * a caller that reached the gate without a `pgUser` (a test harness, or a
 * future mount order that sets only `pgUserId`).
 */
async function betaFeaturesFor(
  c: Context,
  pgUserId: string,
  lookup: BetaFeatureLookup,
): Promise<string[] | null> {
  const loaded = (c.get('pgUser') as { beta?: string[] | null } | undefined)
    ?.beta;
  if (loaded !== undefined) return loaded;
  const [row] = await lookup(pgUserId);
  return row?.beta_features ?? null;
}

/** The `code` of this gate's 403. Its defensive 401 uses `AUTH_REQUIRED`. */
export const FEATURE_NOT_AVAILABLE_CODE = 'AUTH_ERROR';
/** The `error` and `message` of the gate's 403. */
export const FEATURE_NOT_AVAILABLE_MESSAGE = 'Feature not available';

/**
 * `E` is the router's env, so a typed router (`Hono<SupportEnv>`) can register
 * the gate on `'*'` without a cast; it must carry `pgUserId`, which
 * `requireAuth` sets. The default is what every earlier caller had.
 *
 * Both refusals are `HTTPException`s carrying the API-wide envelope in their
 * `cause` (`requireStaff` in `staff.ts` is the sibling). Hono's `compose`
 * catches a middleware's throw at that middleware's own level and hands it
 * to the app's `onError`, so the root handler (`index.ts`) is the ONE
 * renderer (never `requireAuth`'s catch, which only sees its own throws):
 * it answers `{ error, ...cause }`, so the 403 is
 * `{ error, code: 'AUTH_ERROR', message: 'Feature not available' }` as JSON.
 * Without the `cause` it falls through to `err.getResponse()`, a text/plain
 * body on a JSON API (the A2 checker's round-1 finding).
 */
export function requireBetaFeature<
  E extends { Variables: { pgUserId: string } } = {
    Variables: { pgUserId: string };
  },
>(feature: string, lookup: BetaFeatureLookup = lookupBetaFeatures) {
  return createMiddleware<E>(async (c, next) => {
    if (c.req.method === 'OPTIONS') {
      return next();
    }

    const pgUserId = c.get('pgUserId');
    if (!pgUserId) {
      throw new HTTPException(401, {
        message: 'Authentication required',
        cause: { code: 'AUTH_REQUIRED' },
      });
    }

    const features = await betaFeaturesFor(c, pgUserId, lookup);

    if (!features?.includes(feature)) {
      throw new HTTPException(403, {
        message: FEATURE_NOT_AVAILABLE_MESSAGE,
        cause: {
          code: FEATURE_NOT_AVAILABLE_CODE,
          message: FEATURE_NOT_AVAILABLE_MESSAGE,
        },
      });
    }

    await next();
  });
}

/**
 * Middleware for system check endpoints (sys-check and stats).
 * Validates the X-Sys-Check-Key header against SYS_CHECK_API_KEY environment variable.
 *
 * Usage:
 *   app.get('/my-endpoint', requireSysCheckKey, async (c) => { ... })
 */
export const requireSysCheckKey = createMiddleware(async (c, next) => {
  const apiKey = c.req.header('X-Sys-Check-Key');
  const expectedKey = process.env.SYS_CHECK_API_KEY;

  if (!expectedKey || apiKey !== expectedKey) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
});
