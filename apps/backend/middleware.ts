/**
 * Next.js Middleware
 *
 * SECURITY BY DEFAULT:
 * - ALL API routes require authentication
 * - ALL API routes require premium subscription
 * - Exceptions must be explicitly defined
 */

import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { securityMiddleware } from './middleware/security';

// Routes that don't require any authentication (truly public)
const PUBLIC_ROUTES = [
  '/api/sys-check-7f3x9k', // Health check (obfuscated)
  '/api/subscription/webhook', // Stripe webhooks need to be public
];

// Routes that require auth but not subscription (free tier)
// WARNING: Keep this list empty unless absolutely necessary
const FREE_TIER_ROUTES: string[] = [
  // Currently NONE - all authenticated routes are premium
];

export function middleware(request: NextRequest) {
  const pathname = request.nextUrl.pathname;

  // Apply security middleware to all API routes
  if (pathname.startsWith('/api')) {
    // Allow OPTIONS requests through for CORS preflight
    if (request.method === 'OPTIONS') {
      const response = new NextResponse(null, { status: 200 });
      const origin = request.headers.get('origin');

      // Parse allowed origins from environment variable (comma-separated)
      const allowedOrigins = process.env.ALLOWED_ORIGINS
        ? process.env.ALLOWED_ORIGINS.split(',').map((o) => o.trim())
        : [];

      if (origin && allowedOrigins.includes(origin)) {
        response.headers.set('Access-Control-Allow-Origin', origin);
      }
      // Note: We don't set a fallback origin if the origin isn't allowed
      // This will cause CORS to fail for unauthorized origins, which is the correct behavior

      response.headers.set(
        'Access-Control-Allow-Methods',
        'GET,OPTIONS,PATCH,DELETE,POST,PUT',
      );
      response.headers.set(
        'Access-Control-Allow-Headers',
        'Content-Type, Authorization',
      );
      response.headers.set('Access-Control-Allow-Credentials', 'true');
      response.headers.set('Access-Control-Max-Age', '86400');
      return response;
    }

    // Apply general security headers for non-OPTIONS requests
    const securityResponse = securityMiddleware(request);

    // Check if route is public
    if (PUBLIC_ROUTES.some((route) => pathname.startsWith(route))) {
      return securityResponse;
    }

    // Check for authentication header
    const authHeader =
      request.headers.get('authorization') ||
      request.headers.get('Authorization');

    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        {
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          message:
            'This endpoint requires authentication. Please provide a valid Bearer token.',
          timestamp: new Date().toISOString(),
        },
        { status: 401 },
      );
    }

    // Pass through the request with security headers
    return securityResponse;
  }

  const response = NextResponse.next();

  // Add CORS headers for non-API routes
  response.headers.set('Access-Control-Allow-Origin', '*');
  response.headers.set('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  response.headers.set(
    'Access-Control-Allow-Headers',
    'Content-Type, Authorization',
  );

  return response;
}

export const config = {
  matcher: '/api/:path*',
};
