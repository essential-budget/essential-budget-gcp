/**
 * Authenticated API Utility
 *
 * Provides a fetch wrapper that automatically includes Firebase auth tokens
 */

import { auth } from '../config/firebase-config';

/**
 * Make an authenticated API request
 * Automatically includes the Firebase ID token in the Authorization header
 */
export async function authenticatedFetch(
  url: string,
  options: RequestInit = {}
): Promise<Response> {
  const user = auth.currentUser;

  if (!user) {
    console.error('authenticatedFetch: No authenticated user found');
    console.error('auth.currentUser:', user);
    throw new Error('No authenticated user. Please log in again.');
  }

  // Get the Firebase ID token
  const token = await user.getIdToken();
  console.log('authenticatedFetch: Token obtained, length:', token.length);

  // Merge headers with auth token
  const headers = {
    ...options.headers,
    'Authorization': `Bearer ${token}`,
  };

  console.log('authenticatedFetch: Making request to', url);

  // Make the request with auth header
  return fetch(url, {
    ...options,
    headers,
  });
}

/**
 * Make an authenticated JSON API request
 * Convenience wrapper that sets Content-Type and parses JSON response
 */
export async function authenticatedJsonFetch<T = unknown>(
  url: string,
  options: RequestInit = {}
): Promise<T> {
  const headers = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  const response = await authenticatedFetch(url, {
    ...options,
    headers,
  });

  if (!response.ok) {
    throw new Error(`API error: ${response.status} ${response.statusText}`);
  }

  return response.json();
}
