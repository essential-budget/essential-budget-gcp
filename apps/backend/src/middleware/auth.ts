import { createMiddleware } from 'hono/factory';
import { verifyAuth } from '../lib/firebase-admin';
import { subscriptionService } from '../lib/services/subscription.service';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { sql } from '../db/config';
import { createUserRepository } from '../repositories/user.repository';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  isPremium: boolean;
  subscriptionTier: string;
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
      401
    );
  }

  const token = authHeader.substring(7);

  try {
    const decodedToken = await verifyAuth(token);
    c.set('user', decodedToken);

    // Get or create PostgreSQL user record
    const timezone = c.req.header('X-Timezone');
    const userRepository = createUserRepository();
    const pgUser = await userRepository.findOrCreate(
      decodedToken.uid,
      decodedToken.email || '',
      decodedToken.name,
      timezone
    );

    // ✅ CRITICAL: Set user context for RLS (Row-Level Security)
    // Use SET LOCAL so it only applies to current transaction (safe with connection pooling)
    // Note: SET LOCAL doesn't support parameterized queries, must use string interpolation
    // Security: pgUser.id is validated as UUID from database (not user input)
    // Validate UUID format to prevent any potential injection
    const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRegex.test(pgUser.id)) {
      throw new Error('Invalid user ID format');
    }
    // sql-injection-ignore: SET LOCAL doesn't support $1 placeholders, UUID validated above
    await sql.unsafe(`SET LOCAL app.user_id = '${pgUser.id}'`);

    // Store PostgreSQL user ID in context for route handlers
    c.set('pgUserId', pgUser.id);

    await next();
  } catch (error) {
    console.error('Token verification failed:', error);
    return c.json(
      {
        error: 'Invalid authentication',
        code: 'AUTH_INVALID',
        message: 'Your session has expired. Please sign in again.',
      },
      401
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
      401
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
      401
    );
  }

  // Get or create PostgreSQL user record
  const timezone = c.req.header('X-Timezone');
  const userRepository = createUserRepository();
  const pgUser = await userRepository.findOrCreate(
    decodedToken.uid,
    decodedToken.email || '',
    decodedToken.name,
    timezone
  );

  // ✅ CRITICAL: Set user context for RLS (Row-Level Security)
  // Use SET LOCAL so it only applies to current transaction (safe with connection pooling)
  // Note: SET LOCAL doesn't support parameterized queries, must use string interpolation
  // Security: pgUser.id is validated as UUID from database (not user input)
  // Validate UUID format to prevent any potential injection
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(pgUser.id)) {
    throw new Error('Invalid user ID format');
  }
  // sql-injection-ignore: SET LOCAL doesn't support $1 placeholders, UUID validated above
  await sql.unsafe(`SET LOCAL app.user_id = '${pgUser.id}'`);

  // Store PostgreSQL user ID in context for route handlers
  c.set('pgUserId', pgUser.id);

  const subscriptionStatus = await subscriptionService.getSubscriptionStatus(pgUser.id);

  if (!subscriptionStatus.isPremium) {
    return c.json(
      {
        error: 'Premium subscription required',
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'This feature requires an active premium subscription.',
        isPremium: false,
        subscriptionTier: subscriptionStatus.tier,
      },
      403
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