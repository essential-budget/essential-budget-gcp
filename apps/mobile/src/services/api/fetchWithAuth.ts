/**
 * Centralized authenticated fetch utility with correlation ID
 *
 * All API calls should use this function to ensure:
 * 1. Correlation ID is always included (required by backend)
 * 2. Auth token is included when user is authenticated
 * 3. Consistent headers across all requests
 */

import { auth } from '@/core/config/firebase-config';

/**
 * Generate a unique correlation ID for request tracing
 */
export function generateCorrelationId(): string {
  return `${Date.now()}-${Math.random().toString(36).substring(2, 11)}`;
}

/**
 * Get user's timezone using browser API
 */
function getUserTimezone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return 'UTC';
  }
}

/**
 * Options for fetchWithAuth
 */
export interface FetchWithAuthOptions extends Omit<RequestInit, 'headers'> {
  /** Custom headers to merge with default headers */
  headers?: Record<string, string>;
  /** Skip authentication (for public endpoints like geolocation) */
  skipAuth?: boolean;
  /** Custom correlation ID (auto-generated if not provided) */
  correlationId?: string;
}

/**
 * Authenticated fetch with correlation ID
 *
 * This is the primary way to make API calls. It ensures:
 * - Correlation ID is always included (required by backend)
 * - Auth token is included when user is authenticated
 * - Timezone header is included
 * - Content-Type is set for JSON requests
 *
 * @param url - The URL to fetch
 * @param options - Fetch options with additional auth options
 * @returns The fetch Response
 *
 * @example
 * // Simple GET request
 * const response = await fetchWithAuth(buildApiUrl('/api/users/me'));
 *
 * @example
 * // POST request with body
 * const response = await fetchWithAuth(buildApiUrl('/api/items'), {
 *   method: 'POST',
 *   body: JSON.stringify({ name: 'Item' }),
 * });
 *
 * @example
 * // Public endpoint (no auth)
 * const response = await fetchWithAuth(buildApiUrl('/api/geolocation'), {
 *   skipAuth: true,
 * });
 */
export async function fetchWithAuth(
  url: string,
  options: FetchWithAuthOptions = {},
): Promise<Response> {
  const {
    headers: customHeaders = {},
    skipAuth = false,
    correlationId = generateCorrelationId(),
    ...fetchOptions
  } = options;

  // Build headers
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Correlation-ID': correlationId,
    'X-Timezone': getUserTimezone(),
    ...customHeaders,
  };

  // Add auth token if user is authenticated and not skipping auth
  if (!skipAuth) {
    const user = auth.currentUser;
    if (user) {
      try {
        const token = await user.getIdToken();
        headers['Authorization'] = `Bearer ${token}`;
      } catch (error) {
        console.warn('[fetchWithAuth] Failed to get auth token:', error);
        // Continue without auth - let the server handle the 401
      }
    }
  }

  // Auto-resolve relative paths to the backend base URL so callers can't
  // forget buildApiUrl(). In local dev VITE_BACKEND_URL is empty (Vite proxy),
  // in production it's the full backend origin.
  const resolvedUrl = url.startsWith('/')
    ? `${import.meta.env.VITE_BACKEND_URL || ''}${url}`
    : url;

  return fetch(resolvedUrl, {
    ...fetchOptions,
    headers,
  });
}

/**
 * Convenience method for GET requests
 */
export async function fetchGet(
  url: string,
  options: Omit<FetchWithAuthOptions, 'method' | 'body'> = {},
): Promise<Response> {
  return fetchWithAuth(url, { ...options, method: 'GET' });
}

/**
 * Convenience method for POST requests
 */
export async function fetchPost(
  url: string,
  body?: unknown,
  options: Omit<FetchWithAuthOptions, 'method' | 'body'> = {},
): Promise<Response> {
  return fetchWithAuth(url, {
    ...options,
    method: 'POST',
    body: body ? JSON.stringify(body) : undefined,
  });
}

/**
 * Convenience method for PUT requests
 */
export async function fetchPut(
  url: string,
  body?: unknown,
  options: Omit<FetchWithAuthOptions, 'method' | 'body'> = {},
): Promise<Response> {
  return fetchWithAuth(url, {
    ...options,
    method: 'PUT',
    body: body ? JSON.stringify(body) : undefined,
  });
}

/**
 * Convenience method for DELETE requests
 */
export async function fetchDelete(
  url: string,
  options: Omit<FetchWithAuthOptions, 'method'> = {},
): Promise<Response> {
  return fetchWithAuth(url, { ...options, method: 'DELETE' });
}
