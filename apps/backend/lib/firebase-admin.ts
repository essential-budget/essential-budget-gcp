import { initializeApp, getApps } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore, Timestamp, FieldValue } from 'firebase-admin/firestore';

// Firebase App Hosting automatically initializes Admin SDK
if (!getApps().length) {
  initializeApp();
}

export const adminAuth = getAuth();
export const adminDb = getFirestore();
export { Timestamp, FieldValue };

export async function verifyIdToken(token: string) {
  try {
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