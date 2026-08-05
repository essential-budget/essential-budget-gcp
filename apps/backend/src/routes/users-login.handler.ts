// coverage-ignore-file: route module. The bun unit suite must not import any
// route module (D-034: mixing route imports with the route tests' process-wide
// mock.module calls deadlocks bun's module registry and hangs the whole run),
// so unit coverage cannot see this file. Its behavior is pinned against the
// real server in integration-tests/account-disable.test.ts.
/**
 * Handler for POST /api/users/login (mounted by routes/users.ts).
 *
 * This route deliberately bypasses authMiddleware: it performs its own token
 * verification because it enforces geo-blocking inline and must return
 * specific error codes for the frontend to display. It also carries its own
 * account-status check (migration 070): requireAuth never runs here, so
 * without it a disabled user could still read their profile and record
 * logins through this endpoint.
 *
 * Lives in its own small module, extracted from the 800-line routes/users.ts
 * while fixing D-034, because it is the one users route with its own
 * authentication story and a security check nothing else covers. Note that
 * the bun unit suite must NOT import this module (or any route module): the
 * route tests mock.module shared modules process-wide, and mixing a
 * unit-suite import of a route module with those mocks deadlocks bun's
 * module registry (the suite hangs at 0% CPU, no failure, no timeout). The
 * disabled-user check here is exercised against the real server in
 * integration-tests/account-disable.test.ts instead.
 */

import type { Context } from 'hono';
import admin from 'firebase-admin';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { verifyAuth } from '../lib/firebase-admin';
import { createUserRepository } from '../repositories/user.repository';
import { AuditLogger } from '../services/audit-logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { User } from '../types/frontend-types';

export async function handleUserLogin(c: Context): Promise<Response> {
  // Manually verify Firebase token (don't use authMiddleware which has its own geo-blocking)
  const authHeader = c.req.header('Authorization');
  if (!authHeader?.startsWith('Bearer ')) {
    return c.json(
      {
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
      },
      401,
    );
  }

  const token = authHeader.substring(7);
  let fbUser: DecodedIdToken;
  try {
    fbUser = await verifyAuth(token);
  } catch (error) {
    console.error('Token verification failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
      },
      401,
    );
  }

  // In emulator mode, custom tokens don't include email in the JWT payload
  // Look up the user's email from Firebase Auth if missing
  if (!fbUser.email) {
    try {
      const firebaseUser = await admin.auth().getUser(fbUser.uid);
      fbUser = { ...fbUser, email: firebaseUser.email };
    } catch {
      // User might not have an email (e.g., anonymous auth)
    }
  }

  const options = getRepositoryOptions(c);

  try {
    const userRepository = createUserRepository(options);

    // Get timezone from request header
    const timezone = c.req.header('X-Timezone');

    // Get geolocation data from Load Balancer headers
    const clientCountry = c.req.header('X-Client-Region') || 'US';
    const clientIP =
      c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
      c.req.header('X-Real-IP') ||
      '127.0.0.1'; // Use localhost IP for local development
    const attestationId = c.req.header('X-Attestation-ID');

    // Check if user already exists
    const existingUser = await userRepository.findByFirebaseUid(fbUser.uid);

    // Account-status enforcement (migration 070). This route bypasses
    // requireAuth, so it needs its own check; without it a disabled user
    // could read their profile and record logins here.
    if (
      existingUser &&
      (existingUser as User & { disabled_at?: Date | null }).disabled_at
    ) {
      return c.json(
        {
          error: 'Account disabled',
          code: 'ACCOUNT_DISABLED',
          message:
            'This account has been disabled. Contact support if you believe this is an error.',
        },
        403,
      );
    }

    if (existingUser) {
      // EXISTING USER - Check if they signed up from US
      if (existingUser.signup_country === 'US') {
        // sql-injection-ignore: Logging only, not a SQL query - US resident traveling
        console.log(
          // sql-injection-ignore
          `[GEO-BLOCKING] Existing US user ${existingUser.id} accessing from ${clientCountry} - ALLOWED`,
        );

        // Update login timestamp
        const updatedUser = await userRepository.updateLogin(
          existingUser.id,
          fbUser.firebase?.sign_in_provider,
        );

        return c.json(updatedUser || existingUser);
      } else {
        // Non-US signup_country - should not exist, delete and reject
        console.error(
          `[GEO-BLOCKING] Non-US user ${existingUser.id} found with signup_country=${existingUser.signup_country} - DELETING`,
        );

        // Delete the user from our database
        await userRepository.delete(existingUser.id);

        AuditLogger.logAccountDeleted({
          userId: existingUser.id,
          metadata: {
            email: existingUser.eml,
            signupCountry: existingUser.signup_country,
            reason: 'geoblocking',
          },
        });

        // Delete Firebase user
        const { deleteUser } = await import('../lib/firebase-admin');
        try {
          await deleteUser(fbUser.uid);
        } catch (fbError) {
          console.error(
            '[GEO-BLOCKING] Failed to delete Firebase user:',
            fbError,
          );
        }

        return c.json(
          {
            error: 'Account not eligible for access',
            code: 'GEO_BLOCKED_EXISTING_NON_US',
          },
          403,
        );
      }
    }

    // NEW USER SIGNUP - Enforce US-only policy
    if (clientCountry !== 'US') {
      // sql-injection-ignore: Logging only, not a SQL query - non-US signup rejection
      console.error(
        // sql-injection-ignore
        `[GEO-BLOCKING] New signup attempt from ${clientCountry} - REJECTED`,
      );

      // Update attestation record if present
      if (attestationId) {
        try {
          const { sql } = await import('../db/config');
          await sql`
            UPDATE attestations
            SET resulted_in_signup = false,
                firebase_uid = ${fbUser.uid},
                existing_user = false,
                rejection_reason = 'Non-US IP for new signup'
            WHERE attestation_id = ${attestationId}
          `;
        } catch (attestError) {
          console.error(
            '[GEO-BLOCKING] Failed to update attestation:',
            attestError,
          );
        }
      }

      // Delete Firebase user (they should not have been able to sign up)
      const { deleteUser } = await import('../lib/firebase-admin');
      try {
        await deleteUser(fbUser.uid);
      } catch (fbError) {
        console.error(
          '[GEO-BLOCKING] Failed to delete Firebase user:',
          fbError,
        );
      }

      return c.json(
        {
          error: 'New signups are only available from the United States',
          code: 'GEO_BLOCKED_NEW_NON_US',
        },
        403,
      );
    }

    // sql-injection-ignore: Logging only, not a SQL query - new US user signup allowed
    console.log(
      // sql-injection-ignore
      `[GEO-BLOCKING] New US signup from ${clientCountry} - ALLOWED`,
    );

    const pgUser = await userRepository.create(
      fbUser.uid,
      fbUser.email || '',
      timezone,
      clientCountry,
      clientIP,
      !!attestationId, // attested_us_resident = true if attestation exists
    );

    // Update attestation record if present
    if (attestationId) {
      try {
        const { sql } = await import('../db/config');
        await sql`
          UPDATE attestations
          SET resulted_in_signup = true,
              firebase_uid = ${fbUser.uid},
              user_id = ${pgUser.id},
              existing_user = false
          WHERE attestation_id = ${attestationId}
        `;
      } catch (attestError) {
        console.error(
          '[GEO-BLOCKING] Failed to update attestation:',
          attestError,
        );
      }
    }

    return c.json(pgUser);
  } catch (error) {
    console.error('Error in user login:', error);
    return c.json({ error: 'Failed to process login' }, 500);
  }
}
