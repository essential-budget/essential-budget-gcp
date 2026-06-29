/**
 * Simple test user creation for Firebase Emulator
 *
 * When using the Firebase emulator, we can create simple mock tokens
 * that the emulator will accept without the complex token exchange.
 */

export interface EmulatorTestUser {
  uid: string;
  email: string;
  token: string;
}

/**
 * Create a test token that works with Firebase emulator
 *
 * The emulator is much more lenient than production Firebase.
 * We can create a simple JWT-like structure that it will accept.
 */
export function createEmulatorTestUser(email: string): EmulatorTestUser {
  const uid = `test-user-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  // For the emulator, we can use the uid as a simple token
  // The emulator will accept this when FIREBASE_AUTH_EMULATOR_HOST is set
  const token = uid;

  return {
    uid,
    email,
    token,
  };
}

/**
 * Create a mock ID token for the emulator
 *
 * This creates a base64 encoded JSON structure that mimics an ID token.
 * The Firebase emulator will accept this when running in test mode.
 */
export function createMockIdToken(uid: string, email: string): string {
  const header = {
    alg: 'none',
    typ: 'JWT',
  };

  const payload = {
    iss: `https://securetoken.google.com/your-firebase-app`,
    aud: 'your-firebase-app',
    auth_time: Math.floor(Date.now() / 1000),
    user_id: uid,
    sub: uid,
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
    email: email,
    email_verified: true,
    firebase: {
      identities: {
        email: [email],
      },
      sign_in_provider: 'custom',
    },
  };

  // Create a mock JWT (emulator doesn't verify signatures)
  const encodedHeader = Buffer.from(JSON.stringify(header)).toString(
    'base64url',
  );
  const encodedPayload = Buffer.from(JSON.stringify(payload)).toString(
    'base64url',
  );

  // For emulator, signature doesn't matter
  const mockSignature = 'emulator-test';

  return `${encodedHeader}.${encodedPayload}.${mockSignature}`;
}

/**
 * Create test user with mock ID token for emulator
 */
export function createEmulatorUser(
  options: {
    email?: string;
    uid?: string;
  } = {},
): EmulatorTestUser {
  const email = options.email || `test-${Date.now()}@example.com`;
  const uid =
    options.uid || `test-${Date.now()}-${Math.random().toString(36).slice(2)}`;

  return {
    uid,
    email,
    token: createMockIdToken(uid, email),
  };
}
