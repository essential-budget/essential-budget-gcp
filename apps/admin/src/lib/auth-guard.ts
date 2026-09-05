import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { readSessionId } from '@/lib/session-cookie';
import { getSession, type AdminSession } from '@/lib/session-store';

// The session guard (R7): every server request that reaches a page looks the
// cookie's id up in the store. Missing, unknown or expired means no session;
// pages then redirect to /sign-in. Nothing in the cookie is trusted as
// identity: the store lookup is the identity.

/** The request's live session, or null on any failure. Never throws. */
export async function getCurrentSession(): Promise<AdminSession | null> {
  try {
    const id = readSessionId(await cookies());
    return id ? getSession(id) : null;
  } catch {
    return null;
  }
}

/** For server components: the session, or a redirect to /sign-in. */
export async function requireSession(): Promise<AdminSession> {
  const session = await getCurrentSession();
  if (!session) redirect('/sign-in');
  return session;
}
