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
        projectId: process.env.FIREBASE_PROJECT_ID || 'your-firebase-app',
      });
    } else {
      // Fallback: Initialize with project ID only (limited functionality)
      console.warn('Firebase Admin: No service account found. Token verification may not work locally.');
      initializeApp({
        projectId: process.env.FIREBASE_PROJECT_ID || 'your-firebase-app',
      });
    }
  } else {
    // Production: Firebase App Hosting auto-initializes
    initializeApp();
  }
}

export const adminAuth = getAuth();
export const adminDb = getFirestore();
export { Timestamp, FieldValue };

export async function verifyIdToken(token: string) {
  try {
    // In development with bypass enabled, decode token without verification
    if (process.env.NODE_ENV === 'development' &&
        process.env.DEV_BYPASS_SUBSCRIPTION === 'true') {
      // Decode JWT without verification for local development
      try {
        const parts = token.split('.');
        if (parts.length !== 3) throw new Error('Invalid token format');
        const payload = JSON.parse(Buffer.from(parts[1], 'base64').toString());
        return {
          uid: payload.user_id || payload.sub,
          email: payload.email,
        };
      } catch (decodeError) {
        console.error('Token decode failed:', decodeError);
        return null;
      }
    }

    // Production: Verify token properly
    return await adminAuth.verifyIdToken(token, true);
  } catch (error) {
    console.error('Token verification failed:', error);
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