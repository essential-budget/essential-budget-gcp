/**
 * Fresh-user helper for onboarding e2e specs.
 *
 * The welcome flow (intro -> features -> intent fork) only exists for a user
 * with zero budgets and an incomplete welcome, so onboarding journeys cannot
 * run as the long-lived seeded fixture users. Each spec signs up its OWN
 * brand-new Firebase Auth Emulator user (unique email per invocation); the
 * backend creates the PostgreSQL user on the first authenticated call, exactly
 * as production does for a real signup.
 *
 * Pair with `setupAuthentication` (auth.fixture.ts) on a fresh browser
 * context to boot the app signed in as this user.
 */

const FIREBASE_AUTH_EMULATOR_HOST = 'localhost:9099';

export interface FreshUser {
  email: string;
  password: string;
  displayName: string;
  /** Emulator-assigned Firebase UID. */
  firebaseUid: string;
}

/**
 * Create a brand-new Firebase Auth Emulator user and return its identity.
 * The email embeds a timestamp + random suffix so parallel projects and
 * repeat runs can never collide (and never hit EMAIL_EXISTS).
 */
export async function signUpFreshUser(
  prefix: string,
  displayName: string,
): Promise<FreshUser> {
  const unique = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const email = `${prefix}-${unique}@e2etest.com`;
  const password = 'FreshUser123!';

  const signUpUrl = `http://${FIREBASE_AUTH_EMULATOR_HOST}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake-api-key`;
  const response = await fetch(signUpUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email,
      password,
      displayName,
      returnSecureToken: true,
    }),
  });
  if (!response.ok) {
    throw new Error(
      `Emulator signUp failed for ${email}: ${await response.text()}`,
    );
  }
  const data = (await response.json()) as { localId: string };
  return { email, password, displayName, firebaseUid: data.localId };
}
