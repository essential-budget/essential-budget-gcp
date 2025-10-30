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
 * Helper function to get client's country from Load Balancer headers
 */
function getClientCountry(c: Context): string {
  return c.req.header('X-Client-Region') || 'US';
}

/**
 * Helper function to get client's IP address
 */
function getClientIP(c: Context): string {
  return (
    c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
    c.req.header('X-Real-IP') ||
    'unknown'
  );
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

// Hono convention: use createMiddleware for type-safe middleware
export const requireAuth = createMiddleware<{
  Variables: {
    user: DecodedIdToken;
    pgUserId: string;
  };
}>(async (c, next) => {
  const authHeader = c.req.header('Authorization');

  if (!authHeader?.startsWith('Bearer ')) {
    return c.json(
      {
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
        message: 'Please sign in to access this feature.',
      },
      401,
    );
  }

  const token = authHeader.substring(7);

  try {
    const decodedToken = await verifyAuth(token);
    c.set('user', decodedToken);

    // Get or create PostgreSQL user record with geo-blocking enforcement
    const timezone = c.req.header('X-Timezone');
    const userRepository = createUserRepository();

    // Check if user already exists
    const existingUser = await userRepository.findByFirebaseUid(
      decodedToken.uid,
    );

    // Enforce geo-blocking policy
    const { country, ipAddress } = await enforceGeoBlocking(
      c,
      decodedToken.uid,
      decodedToken.email || '',
      existingUser,
    );

    let pgUser;

    if (existingUser) {
      // User exists - update login timestamp
      pgUser = existingUser;
      await userRepository.updateLogin(pgUser.id, decodedToken.name);
    } else {
      // New user - create with geo-blocking fields
      const attestationId = c.req.header('X-Attestation-ID');

      pgUser = await userRepository.create(
        decodedToken.uid,
        decodedToken.email || '',
        decodedToken.name,
        timezone,
        country, // signup_country
        ipAddress, // signup_ip_address
        !!attestationId, // attested_us_resident (true if attestation exists)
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

    // ✅ CRITICAL: Set user context for RLS (Row-Level Security)
    console.log('[AUTH DEBUG] pgUser after findOrCreate:', JSON.stringify(pgUser));
    console.log('[AUTH DEBUG] pgUser.id:', pgUser.id);
    console.log('[AUTH DEBUG] pgUser.id type:', typeof pgUser.id);
    console.log('[AUTH DEBUG] pgUser.id length:', pgUser.id?.length);

    // Use SET LOCAL so it only applies to current transaction (safe with connection pooling)
    // Note: SET LOCAL doesn't support parameterized queries, must use string interpolation
    // Security: pgUser.id is validated as UUID from database (not user input)
    // Validate UUID format to prevent any potential injection
    const uuidRegex =
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(pgUser.id)) {
      console.error('[AUTH DEBUG] UUID validation FAILED for:', pgUser.id);
      throw new Error('Invalid user ID format');
    }
    console.log('[AUTH DEBUG] UUID validation passed');

    // sql-injection-ignore: SET LOCAL doesn't support $1 placeholders, UUID validated above
    await sql.unsafe(`SET LOCAL app.user_id = '${pgUser.id}'`);
    console.log('[AUTH DEBUG] SET LOCAL app.user_id executed');

    // Verify it was set correctly
    const checkResult = await sql`SELECT current_setting('app.user_id', true) as user_id`;
    console.log('[AUTH DEBUG] current_setting after SET:', checkResult[0]);

    // Store PostgreSQL user ID in context for route handlers
    c.set('pgUserId', pgUser.id);
    console.log('[AUTH DEBUG] pgUserId stored in context');

    await next();
  } catch (error) {
    console.error('Token verification failed:', error);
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
  };
}>(async (c, next) => {
  const authHeader = c.req.header('Authorization');

  if (!authHeader?.startsWith('Bearer ')) {
    return c.json(
      {
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
        message: 'Please sign in to access this feature.',
      },
      401,
    );
  }

  const token = authHeader.substring(7);

  let decodedToken;
  try {
    decodedToken = await verifyAuth(token);
  } catch (error) {
    console.error('Token verification failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
        message: 'Your session has expired. Please sign in again.',
      },
      401,
    );
  }

  // Get or create PostgreSQL user record with geo-blocking enforcement
  const timezone = c.req.header('X-Timezone');
  const userRepository = createUserRepository();

  // Check if user already exists
  const existingUser = await userRepository.findByFirebaseUid(decodedToken.uid);

  // Enforce geo-blocking policy
  const { country, ipAddress } = await enforceGeoBlocking(
    c,
    decodedToken.uid,
    decodedToken.email || '',
    existingUser,
  );

  let pgUser;

  if (existingUser) {
    // User exists - update login timestamp
    pgUser = existingUser;
    await userRepository.updateLogin(pgUser.id, decodedToken.name);
  } else {
    // New user - create with geo-blocking fields
    const attestationId = c.req.header('X-Attestation-ID');

    pgUser = await userRepository.create(
      decodedToken.uid,
      decodedToken.email || '',
      decodedToken.name,
      timezone,
      country, // signup_country
      ipAddress, // signup_ip_address
      !!attestationId, // attested_us_resident (true if attestation exists)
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

  // ✅ CRITICAL: Set user context for RLS (Row-Level Security)
  // Use SET LOCAL so it only applies to current transaction (safe with connection pooling)
  // Note: SET LOCAL doesn't support parameterized queries, must use string interpolation
  // Security: pgUser.id is validated as UUID from database (not user input)
  // Validate UUID format to prevent any potential injection
  const uuidRegex =
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(pgUser.id)) {
    throw new Error('Invalid user ID format');
  }
  // sql-injection-ignore: SET LOCAL doesn't support $1 placeholders, UUID validated above
  await sql.unsafe(`SET LOCAL app.user_id = '${pgUser.id}'`);

  // Store PostgreSQL user ID in context for route handlers
  c.set('pgUserId', pgUser.id);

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

  const user: AuthenticatedUser = {
    uid: decodedToken.uid,
    email: decodedToken.email,
    isPremium: subscriptionStatus.isPremium,
    subscriptionTier: subscriptionStatus.tier,
  };

  c.set('user', user);
  await next();
});

// Export alias for compatibility with existing routes
export const authMiddleware = requireAuth;
