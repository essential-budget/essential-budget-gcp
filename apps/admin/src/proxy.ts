import { NextResponse, type NextRequest } from 'next/server';
import { hasSessionCookie } from '@/lib/session-cookie-presence';

// Next's `proxy` file convention (the renamed middleware), Node.js runtime.
// An OPTIMISTIC check only (slice plan C.2, review F6; Next's authentication
// guide): a request for a module page that carries no session cookie is sent
// to /sign-in before anything renders. It reads nothing but the request, as
// the convention requires ("should not attempt relying on shared modules or
// globals"), so it can never be the authority on whether a session is live:
// that is `requireSession()` in the (app) layout and in every page under it
// (layouts do not re-run on client navigation, so each page checks itself).

export function proxy(request: NextRequest): NextResponse {
  if (hasSessionCookie(request.cookies)) return NextResponse.next();
  return NextResponse.redirect(new URL('/sign-in', request.url));
}

export const config = {
  // Constants only: Next reads the matcher at build time.
  matcher: [
    '/support/:path*',
    '/consultants/:path*',
    '/insights/:path*',
    '/health/:path*',
  ],
};
