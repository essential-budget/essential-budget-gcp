import { NextResponse } from 'next/server';
import { z } from 'zod';
import { getAllowlist, isAllowed } from '@/lib/allowlist';
import { IdTokenError, verifyIdToken } from '@/lib/id-token';
import { crossSiteResponse, isSameOriginRequest } from '@/lib/same-origin';
import { setSessionCookie } from '@/lib/session-cookie';
import { createSession } from '@/lib/session-store';

// POST /session (R5, R6): the browser posts the popup's ID token and refresh
// token once; the server verifies the token itself, checks the allowlist,
// creates the in-memory session and sets the cookie. Every failure answers
// with a JSON `code` and no `Set-Cookie`; the success body carries nothing.

const SessionBody = z.object({
  idToken: z.string().min(1),
  refreshToken: z.string().min(1),
});

function fail(status: number, error: string, code: string): NextResponse {
  return NextResponse.json({ error, code }, { status });
}

export async function POST(request: Request): Promise<Response> {
  // Login-CSRF guard (branch review B1): only the app's own page may sign
  // this browser in.
  if (!isSameOriginRequest(request)) return crossSiteResponse();

  const parsed = SessionBody.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return fail(400, 'Bad request', 'BAD_REQUEST');
  }
  const { idToken, refreshToken } = parsed.data;

  let verified;
  try {
    verified = await verifyIdToken(idToken);
  } catch (error) {
    if (error instanceof IdTokenError) {
      return fail(401, 'Not signed in', error.code);
    }
    // Never the token itself, which is a credential.
    console.error(
      'session: verification failed:',
      error instanceof Error ? error.message : String(error),
    );
    return fail(401, 'Not signed in', 'VERIFY_FAILED');
  }

  if (!isAllowed(verified.email, getAllowlist())) {
    return fail(403, 'Not allowed', 'NOT_ALLOWLISTED');
  }

  const session = createSession({
    uid: verified.uid,
    email: verified.email,
    idToken,
    refreshToken,
    idTokenExpiresAt: verified.expiresAt,
  });
  const response = new NextResponse(null, { status: 204 });
  setSessionCookie(response.cookies, session.id);
  return response;
}
