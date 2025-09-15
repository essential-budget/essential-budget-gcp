/**
 * Route Protection Helpers
 * 
 * ALL routes are PREMIUM by default.
 * Use these helpers to enforce authentication and subscription requirements.
 */

import { NextRequest, NextResponse } from 'next/server';
import { verifyAuth } from '../firebase-admin';
import { subscriptionService } from '../services/subscription.service';

export interface AuthenticatedUser {
  uid: string;
  email?: string;
  isPremium: boolean;
  subscriptionTier: string;
}

/**
 * Premium route handler - DEFAULT for all routes
 * Requires both authentication and active subscription
 */
export async function withPremiumAuth<T extends Response | NextResponse = NextResponse>(
  request: NextRequest,
  handler: (user: AuthenticatedUser, request: NextRequest) => Promise<T>
): Promise<T | NextResponse> {
  try {
    // Step 1: Verify authentication
    const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
    
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        {
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          message: 'Please sign in to access this feature.',
        },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7);
    
    // Verify Firebase token
    let decodedToken;
    try {
      decodedToken = await verifyAuth(token);
    } catch (error) {
      console.error('Token verification failed:', error);
      return NextResponse.json(
        {
          error: 'Invalid authentication token',
          code: 'INVALID_TOKEN',
          message: 'Your session has expired. Please sign in again.',
        },
        { status: 401 }
      );
    }

    const userId = decodedToken.uid;

    // Step 2: Verify subscription (REQUIRED for all premium routes)
    const isPremium = await subscriptionService.isPremiumUser(userId);
    
    if (!isPremium) {
      const subscription = await subscriptionService.getUserSubscription(userId);
      
      return NextResponse.json(
        {
          error: 'Premium subscription required',
          code: 'SUBSCRIPTION_REQUIRED',
          message: 'This feature requires an active premium subscription.',
          subscription: {
            current_tier: subscription.tier,
            status: subscription.status,
            upgrade_url: '/settings/subscription',
          },
        },
        { status: 403 }
      );
    }

    // Step 3: Get subscription details
    const subscription = await subscriptionService.getUserSubscription(userId);

    // Create authenticated user object
    const user: AuthenticatedUser = {
      uid: userId,
      email: decodedToken.email,
      isPremium: true,
      subscriptionTier: subscription.tier,
    };

    // Call the actual route handler
    return await handler(user, request);
    
  } catch (error) {
    console.error('Route protection error:', error);
    return NextResponse.json(
      {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
        message: 'An error occurred while processing your request.',
      },
      { status: 500 }
    );
  }
}

/**
 * Free tier route handler - MUST BE EXPLICITLY USED
 * Only requires authentication, not subscription
 * 
 * WARNING: This should rarely be used. Default to withPremiumAuth.
 */
export async function withAuth(
  request: NextRequest,
  handler: (user: AuthenticatedUser, request: NextRequest) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    const authHeader = request.headers.get('Authorization') || request.headers.get('authorization');
    
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        {
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          message: 'Please sign in to access this feature.',
        },
        { status: 401 }
      );
    }

    const token = authHeader.substring(7);
    
    // Verify Firebase token
    let decodedToken;
    try {
      decodedToken = await verifyAuth(token);
    } catch (error) {
      console.error('Token verification failed:', error);
      return NextResponse.json(
        {
          error: 'Invalid authentication token',
          code: 'INVALID_TOKEN',
          message: 'Your session has expired. Please sign in again.',
        },
        { status: 401 }
      );
    }

    const userId = decodedToken.uid;
    
    // Get subscription info (but don't require premium)
    const subscription = await subscriptionService.getUserSubscription(userId);
    const isPremium = await subscriptionService.isPremiumUser(userId);

    const user: AuthenticatedUser = {
      uid: userId,
      email: decodedToken.email,
      isPremium,
      subscriptionTier: subscription.tier,
    };

    return await handler(user, request);
    
  } catch (error) {
    console.error('Auth error:', error);
    return NextResponse.json(
      {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
        message: 'An error occurred while processing your request.',
      },
      { status: 500 }
    );
  }
}

/**
 * Public route handler - MUST BE EXPLICITLY USED
 * No authentication or subscription required
 * 
 * WARNING: Use sparingly. Only for truly public endpoints.
 */
export async function withPublicAccess(
  request: NextRequest,
  handler: (request: NextRequest) => Promise<NextResponse>
): Promise<NextResponse> {
  try {
    return await handler(request);
  } catch (error) {
    console.error('Public route error:', error);
    return NextResponse.json(
      {
        error: 'Internal server error',
        code: 'INTERNAL_ERROR',
        message: 'An error occurred while processing your request.',
      },
      { status: 500 }
    );
  }
}

/**
 * Check feature access within a route
 */
export async function checkFeatureAccess(
  userId: string,
  feature: string
): Promise<{ hasAccess: boolean; reason?: string }> {
  const hasAccess = await subscriptionService.hasFeatureAccess(userId, feature);
  
  if (!hasAccess) {
    const subscription = await subscriptionService.getUserSubscription(userId);
    return {
      hasAccess: false,
      reason: `Feature '${feature}' requires ${subscription.tier === 'free' ? 'a premium subscription' : 'a higher tier subscription'}.`,
    };
  }

  return { hasAccess: true };
}

/**
 * Rate limit check for premium features
 */
export async function checkRateLimit(
  userId: string,
  feature: string,
  currentUsage: number
): Promise<{ allowed: boolean; limit: number; remaining: number }> {
  const limits = await subscriptionService.getFeatureLimits(userId);
  const limit = limits[feature] || 0;
  
  // -1 means unlimited
  if (limit === -1) {
    return { allowed: true, limit: -1, remaining: -1 };
  }

  const remaining = Math.max(0, limit - currentUsage);
  
  return {
    allowed: remaining > 0,
    limit,
    remaining,
  };
}

/**
 * Standard error responses
 */
export const AuthErrors = {
  notAuthenticated: () =>
    NextResponse.json(
      {
        error: 'Authentication required',
        code: 'AUTH_REQUIRED',
        message: 'Please sign in to access this feature.',
      },
      { status: 401 }
    ),

  invalidToken: () =>
    NextResponse.json(
      {
        error: 'Invalid authentication token',
        code: 'INVALID_TOKEN',
        message: 'Your session has expired. Please sign in again.',
      },
      { status: 401 }
    ),

  subscriptionRequired: (currentTier: string = 'free') =>
    NextResponse.json(
      {
        error: 'Premium subscription required',
        code: 'SUBSCRIPTION_REQUIRED',
        message: 'This feature requires an active premium subscription.',
        current_tier: currentTier,
        upgrade_url: '/settings/subscription',
      },
      { status: 403 }
    ),

  featureNotAvailable: (feature: string, requiredTier: string) =>
    NextResponse.json(
      {
        error: 'Feature not available',
        code: 'FEATURE_UNAVAILABLE',
        message: `The feature '${feature}' requires a ${requiredTier} subscription.`,
        upgrade_url: '/settings/subscription',
      },
      { status: 403 }
    ),

  rateLimitExceeded: (limit: number, resetTime?: Date) =>
    NextResponse.json(
      {
        error: 'Rate limit exceeded',
        code: 'RATE_LIMIT_EXCEEDED',
        message: `You have exceeded the limit of ${limit} requests.`,
        reset_time: resetTime?.toISOString(),
      },
      { status: 429 }
    ),
};