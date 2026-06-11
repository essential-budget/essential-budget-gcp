import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';
import { getMessaging, type Messaging } from 'firebase-admin/messaging';
import { isDevelopment } from './config/environment';

/**
 * Whether Firebase Auth should talk to the local emulator. Evaluated at call
 * time (not cached at module load) so behavior is deterministic in tests that
 * toggle the emulator env vars.
 */
function isEmulatorMode(): boolean {
  return (
    Boolean(process.env.FIREBASE_AUTH_EMULATOR_HOST) ||
    process.env.USE_FIREBASE_EMULATOR === 'true'
  );
}

// Initialize Firebase Admin SDK for Authentication ONLY
if (!getApps().length) {
  if (isEmulatorMode()) {
    // Test environment: Use Firebase Auth Emulator
    process.env.FIREBASE_AUTH_EMULATOR_HOST =
      process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';
    // Use same project ID as emulator to ensure user lookups work correctly
    const projectId = process.env.FIREBASE_PROJECT_ID || 'your-firebase-app';
    initializeApp({
      projectId,
    });
    console.log(
      `🧪 Firebase Admin: Using Auth Emulator at ${process.env.FIREBASE_AUTH_EMULATOR_HOST} (project: ${projectId})`,
    );
  } else if (isDevelopment()) {
    // Development: Use Application Default Credentials (ADC)
    // Run 'gcloud auth application-default login' once on your machine
    initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID,
    });
    console.log(
      'Firebase Admin: Initialized with Application Default Credentials',
    );
  } else {
    // Production / staging on Cloud Run: credentials come from the runtime SA's
    // metadata server, but the Firebase project must be set explicitly via
    // FIREBASE_PROJECT_ID. Without this, the Admin SDK falls back to the
    // metadata server's project (= the GCP project the SA lives in), which
    // for staging Cloud Run is the prod GCP project — Auth tokens would then
    // be verified against the wrong Firebase project.
    initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID,
    });
  }
}

export const adminAuth = getAuth();

/**
 * FCM messaging instance for web push delivery (push-dispatch.service.ts).
 * Lazy: created on first send so importing this module (e.g. in unit tests
 * or auth-only code paths) never constructs the Messaging service.
 */
let messaging: Messaging | undefined;
export function getAdminMessaging(): Messaging {
  if (!messaging) {
    messaging = getMessaging();
  }
  return messaging;
}

/**
 * Delete a Firebase user by UID
 * Used for geo-blocking enforcement when non-US signups are rejected
 */
export async function deleteUser(uid: string): Promise<void> {
  try {
    await adminAuth.deleteUser(uid);
    console.log(`[Firebase Admin] User deleted: ${uid}`);
  } catch (error) {
    console.error(`[Firebase Admin] Failed to delete user ${uid}:`, error);
    throw error;
  }
}

export async function verifyAuth(token: string) {
  // Special handling for test mode with emulator
  if (isEmulatorMode() && process.env.IS_TEST_ENVIRONMENT === 'true') {
    // In test mode, accept mock tokens that start with specific patterns
    if (token.startsWith('test-')) {
      // This is a mock test token, create a fake decoded token
      console.log('[Test Mode] Accepting mock token:', token);
      return {
        uid: token,
        email: `${token}@test.com`,
        email_verified: true,
        auth_time: Date.now() / 1000,
        iat: Date.now() / 1000,
        exp: Date.now() / 1000 + 3600,
        firebase: {
          identities: {},
          sign_in_provider: 'custom',
        },
      } as DecodedIdToken;
    }
  }

  // All non-emulator traffic is verified by Firebase's real signature check
  // below. A previous development-only branch trusted token claims after a
  // local base64 decode (an account-impersonation bypass) to dodge an old
  // Bun/Firebase-Admin HTTP/2 hang; that hang is fixed on Bun 1.3.7, so the
  // branch was removed (security finding H1).
  try {
    // No checkRevoked: that flag forced a remote Google lookup on every
    // request (~50-200ms). Ban enforcement lives in the users.disabled_at
    // check in requireAuth (migration 070); the admin disable flow also
    // disables the Firebase account, which blocks token refresh so any
    // surface not covered by the DB check hard-cuts within 1 hour.
    const result = await adminAuth.verifyIdToken(token);
    return result;
  } catch (error) {
    console.error('[verifyAuth] Token verification failed:', error);
    throw error;
  }
}
