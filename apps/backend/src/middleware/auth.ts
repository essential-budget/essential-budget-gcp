import { createMiddleware } from 'hono/factory';
import { verifyAuth } from '../lib/firebase-admin';
import { subscriptionService } from '../lib/services/subscription.service';
import type { DecodedIdToken } from 'firebase-admin/auth';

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

  // Debug logging
  console.log(`[Auth] Token length: ${token.length}, First 20 chars: ${token.substring(0, 20)}...`);

  try {
    const decodedToken = await verifyAuth(token);
    c.set('user', decodedToken);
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

  const subscriptionStatus = await subscriptionService.getSubscriptionStatus(decodedToken.uid);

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