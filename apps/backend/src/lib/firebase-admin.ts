import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';

// Check if we should use Firebase Emulator
const USE_EMULATOR =
  process.env.FIREBASE_AUTH_EMULATOR_HOST ||
  process.env.USE_FIREBASE_EMULATOR === 'true';

// Initialize Firebase Admin SDK for Authentication ONLY
if (!getApps().length) {
  if (USE_EMULATOR) {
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
  } else if (process.env.NODE_ENV === 'development') {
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

export async function verifyIdToken(token: string) {
  try {
    // In emulator mode, skip token validation for custom tokens
    const checkRevoked = !USE_EMULATOR; // Don't check revoked in emulator
    const result = await adminAuth.verifyIdToken(token, checkRevoked);
    if (USE_EMULATOR) {
      console.log('[Firebase Emulator] Token verified, uid:', result.uid);
    } else {
      console.log(
        '[Firebase Admin] Token verified successfully, uid:',
        result.uid,
      );
    }
    return result;
  } catch (error) {
    if (USE_EMULATOR) {
      console.error('[Firebase Emulator] Token verification failed:', error);
    } else {
      console.error('[Firebase Admin] Token verification failed:', error);
    }
    return null;
  }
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
  if (USE_EMULATOR && process.env.IS_TEST_ENVIRONMENT === 'true') {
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

  // TEMPORARY: In development, use unsafe decode to bypass Bun/Firebase Admin SDK timeout issue
  // TODO: Remove this once Bun properly supports Firebase Admin SDK token verification
  if (process.env.NODE_ENV === 'development') {
    console.log(
      '[verifyAuth] DEVELOPMENT MODE: Using unsafe token decode (not verifying signature)',
    );
    try {
      // Decode JWT without verification (unsafe, development only!)
      const parts = token.split('.');
      if (parts.length !== 3) {
        throw new Error('Invalid JWT format');
      }
      const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());
      console.log(
        '[verifyAuth] Token decoded, uid:',
        payload.sub || payload.user_id,
      );

      // Return a DecodedIdToken-like object
      return {
        uid: payload.sub || payload.user_id,
        email: payload.email,
        email_verified: payload.email_verified,
        auth_time: payload.auth_time,
        iat: payload.iat,
        exp: payload.exp,
        firebase: payload.firebase || {
          identities: {},
          sign_in_provider: 'unknown',
        },
      } as DecodedIdToken;
    } catch (error) {
      console.error('[verifyAuth] Failed to decode token:', error);
      throw new Error('Invalid token format');
    }
  }

  try {
    console.log('[verifyAuth] Starting token verification...');
    const checkRevoked = !USE_EMULATOR; // Don't check revoked in emulator
    const result = await adminAuth.verifyIdToken(token, checkRevoked);
    console.log('[verifyAuth] Token verified successfully, uid:', result.uid);
    return result;
  } catch (error) {
    console.error('[verifyAuth] Token verification failed:', error);
    throw error;
  }
}
