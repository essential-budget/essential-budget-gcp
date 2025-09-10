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
  '/api/health',
  '/api/openapi.json',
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
    // First apply general security headers
    const securityResponse = securityMiddleware(request);
    
    // Check if route is public
    if (PUBLIC_ROUTES.some(route => pathname.startsWith(route))) {
      return securityResponse;
    }

    // Check for authentication header
    const authHeader = request.headers.get('authorization') || request.headers.get('Authorization');
    
    if (!authHeader?.startsWith('Bearer ')) {
      return NextResponse.json(
        {
          error: 'Authentication required',
          code: 'AUTH_REQUIRED',
          message: 'This endpoint requires authentication. Please provide a valid Bearer token.',
          timestamp: new Date().toISOString(),
        },
        { status: 401 }
      );
    }

    // Add header to indicate subscription requirement
    const headers = new Headers(securityResponse.headers);
    
    // Check if route is free tier (auth only, no subscription)
    if (FREE_TIER_ROUTES.some(route => pathname.startsWith(route))) {
      headers.set('x-subscription-required', 'false');
    } else {
      // DEFAULT: All other routes require premium subscription
      headers.set('x-subscription-required', 'true');
    }

    return NextResponse.next({
      request: {
        headers,
      },
    });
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