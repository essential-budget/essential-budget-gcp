import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';

// Initialize Firebase Admin SDK
if (!getApps().length) {
  // For local development, you need a service account key
  // For production on Firebase, it auto-initializes
  if (process.env.NODE_ENV === 'development') {
    // Try to use service account if available
    if (process.env.FIREBASE_SERVICE_ACCOUNT_KEY) {
      const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_KEY);
      initializeApp({
        credential: cert(serviceAccount),
        projectId: process.env.FIREBASE_PROJECT_ID,
      });
    } else {
      // Use Application Default Credentials (ADC)
      // This works after running: gcloud auth application-default login
      try {
        initializeApp({
          projectId: process.env.FIREBASE_PROJECT_ID,
        });
        console.log('Firebase Admin: Initialized with Application Default Credentials');
      } catch {
        console.warn('Firebase Admin: Failed to initialize with ADC, using limited mode');
        initializeApp({
          projectId: process.env.FIREBASE_PROJECT_ID,
        });
      }
    }
  } else {
    // Production: Firebase App Hosting auto-initializes
    initializeApp();
  }
}

export const adminAuth = getAuth();

// Use the database ID from environment variable, default to '(default)' if not specified
// This allows easy switching between environments (dev, staging, prod)
const databaseId = process.env.FIREBASE_DATABASE_ID || '(default)';
export const adminDb = getFirestore(databaseId);
export { Timestamp, FieldValue };

export async function verifyIdToken(token: string) {
  try {
    // Always verify token properly now that we have service account configured
    const result = await adminAuth.verifyIdToken(token, true);
    console.log('[Firebase Admin] Token verified successfully, uid:', result.uid);
    return result;
  } catch (error) {
    console.error('[Firebase Admin] Token verification failed:', error);
    return null;
  }
}

export async function verifyAuth(token: string) {
  try {
    return await adminAuth.verifyIdToken(token, true);
  } catch (error) {
    console.error('Token verification failed:', error);
    throw error;
  }
}