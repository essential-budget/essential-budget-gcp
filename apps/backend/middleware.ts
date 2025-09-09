import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { securityMiddleware } from './middleware/security';

export function middleware(request: NextRequest) {
  // Apply security middleware to all API routes
  if (request.nextUrl.pathname.startsWith('/api')) {
    return securityMiddleware(request);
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