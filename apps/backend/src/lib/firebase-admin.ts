import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth, DecodedIdToken } from 'firebase-admin/auth';

// Check if we should use Firebase Emulator
const USE_EMULATOR = process.env.FIREBASE_AUTH_EMULATOR_HOST || process.env.USE_FIREBASE_EMULATOR === 'true';

// Initialize Firebase Admin SDK for Authentication ONLY
// No Firestore - we use PostgreSQL for data storage
if (!getApps().length) {
  if (USE_EMULATOR) {
    // Test environment: Use Firebase Auth Emulator
    process.env.FIREBASE_AUTH_EMULATOR_HOST = process.env.FIREBASE_AUTH_EMULATOR_HOST || 'localhost:9099';
    initializeApp({
      projectId: 'test-project', // Can be any value for emulator
    });
    console.log(`🧪 Firebase Admin: Using Auth Emulator at ${process.env.FIREBASE_AUTH_EMULATOR_HOST}`);
  } else if (process.env.NODE_ENV === 'development') {
    // Development: Use Application Default Credentials (ADC)
    // Run 'gcloud auth application-default login' once on your machine
    initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID,
    });
    console.log('Firebase Admin: Initialized with Application Default Credentials');
  } else {
    // Production: Cloud Run provides credentials automatically
    initializeApp();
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
      console.log('[Firebase Admin] Token verified successfully, uid:', result.uid);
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

  try {
    const checkRevoked = !USE_EMULATOR; // Don't check revoked in emulator
    return await adminAuth.verifyIdToken(token, checkRevoked);
  } catch (error) {
    console.error('Token verification failed:', error);
    throw error;
  }
}