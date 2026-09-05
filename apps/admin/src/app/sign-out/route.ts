import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { clearSessionCookie, readSessionId } from '@/lib/session-cookie';
import { deleteSession } from '@/lib/session-store';

// POST /sign-out (R7): drops the session and clears the cookie. Idempotent:
// a request without a session still answers 204 with the clearing cookie.

export async function POST(): Promise<Response> {
  const id = readSessionId(await cookies());
  if (id) deleteSession(id);
  const response = new NextResponse(null, { status: 204 });
  clearSessionCookie(response.cookies);
  return response;
}
