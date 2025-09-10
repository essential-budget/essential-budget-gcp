/**
 * Firebase Auth Token Verification
 * 
 * Verifies Firebase ID tokens from client requests
 */

import { auth } from 'firebase-admin';
import { NextRequest } from 'next/server';
import { initializeApp, getApps, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

// Initialize Firebase Admin SDK if not already initialized
if (getApps().length === 0) {
  // Use environment variables for Firebase Admin config
  const projectId = process.env.FIREBASE_PROJECT_ID || process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/\\n/g, '\n');
  
  if (projectId && clientEmail && privateKey) {
    initializeApp({
      credential: cert({
        projectId,
        clientEmail,
        privateKey
      })
    });
  } else {
    console.warn('Firebase Admin SDK not fully configured. Auth verification will fail.');
  }
}

/**
 * Verify Firebase ID token from Authorization header
 * @param request - Next.js request object
 * @returns User ID if valid, null otherwise
 */
export async function verifyAuthToken(request: NextRequest): Promise<string | null> {
  try {
    const authHeader = request.headers.get('Authorization');
    
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      console.log('No valid Authorization header found');
      return null;
    }
    
    const token = authHeader.substring(7); // Remove 'Bearer ' prefix
    
    if (!token) {
      console.log('No token found in Authorization header');
      return null;
    }
    
    // Verify the token with Firebase Admin SDK
    const decodedToken = await getAuth().verifyIdToken(token);
    
    // Return the user ID from the token
    return decodedToken.uid;
  } catch (error) {
    console.error('Error verifying auth token:', error);
    return null;
  }
}

/**
 * Middleware to require authentication
 * @param request - Next.js request object
 * @returns User ID if authenticated
 * @throws Error if not authenticated
 */
export async function requireAuth(request: NextRequest): Promise<string> {
  const userId = await verifyAuthToken(request);
  
  if (!userId) {
    throw new Error('Authentication required');
  }
  
  return userId;
}