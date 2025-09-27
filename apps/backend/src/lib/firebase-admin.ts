import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Initialize Firebase Admin SDK for Authentication ONLY
// No Firestore - we use PostgreSQL for data storage
// Uses Application Default Credentials (ADC) - see README for setup
if (!getApps().length) {
  if (process.env.NODE_ENV === 'development') {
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