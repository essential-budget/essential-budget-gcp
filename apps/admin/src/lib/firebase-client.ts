import { getApps, initializeApp, type FirebaseApp } from 'firebase/app';
import {
  browserPopupRedirectResolver,
  connectAuthEmulator,
  GoogleAuthProvider,
  inMemoryPersistence,
  initializeAuth,
  signInWithPopup,
  signOut,
  type Auth,
} from 'firebase/auth';

// The browser half of sign-in (R5, S4). Client-only: import it from client
// components. The SDK keeps auth state in memory only, and `signInWithGoogle`
// signs the SDK out again as soon as the tokens have been posted, so nothing
// about the account survives in the browser beyond the HttpOnly session
// cookie the server sets.

export const FIREBASE_AUTH_EMULATOR_URL = 'http://127.0.0.1:9099';

export interface SignInResult {
  /** The `/session` response status: 204 on success. */
  status: number;
  /** The server's `code` on failure, null on success. */
  code: string | null;
}

let auth: Auth | null = null;

function clientConfig() {
  return {
    apiKey: process.env.NEXT_PUBLIC_FIREBASE_API_KEY,
    authDomain: process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN,
    projectId: process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID,
    appId: process.env.NEXT_PUBLIC_FIREBASE_APP_ID,
  };
}

function getClientApp(): FirebaseApp {
  return getApps()[0] ?? initializeApp(clientConfig());
}

/** The SDK's Auth instance: in-memory persistence, popup resolver. */
export function getClientAuth(): Auth {
  if (auth) return auth;
  auth = initializeAuth(getClientApp(), {
    persistence: inMemoryPersistence,
    // Without this `signInWithPopup` throws auth/argument-error (slice plan,
    // review F3).
    popupRedirectResolver: browserPopupRedirectResolver,
  });
  if (process.env.NEXT_PUBLIC_USE_FIREBASE_EMULATOR === 'true') {
    connectAuthEmulator(auth, FIREBASE_AUTH_EMULATOR_URL, {
      disableWarnings: true,
    });
  }
  return auth;
}

async function readCode(response: Response): Promise<string | null> {
  const body: unknown = await response.json().catch(() => null);
  if (body && typeof body === 'object' && 'code' in body) {
    const { code } = body;
    if (typeof code === 'string') return code;
  }
  return null;
}

/**
 * Google popup, one POST of `{ idToken, refreshToken }` to `/session`, then
 * SDK sign-out whatever the outcome. Popup and network errors propagate.
 */
export async function signInWithGoogle(): Promise<SignInResult> {
  const instance = getClientAuth();
  try {
    const provider = new GoogleAuthProvider();
    provider.setCustomParameters({ prompt: 'select_account' });
    const { user } = await signInWithPopup(instance, provider);
    const idToken = await user.getIdToken();
    const response = await fetch('/session', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ idToken, refreshToken: user.refreshToken }),
    });
    return {
      status: response.status,
      code: response.status === 204 ? null : await readCode(response),
    };
  } finally {
    await signOut(instance);
  }
}

export function _resetForTesting(): void {
  auth = null;
}
