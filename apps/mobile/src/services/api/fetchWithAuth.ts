/**
 * Centralized authenticated fetch utility with correlation ID
 *
 * All API calls should use this function to ensure:
 * 1. Correlation ID is always included (required by backend)
 * 2. Auth token is included when user is authenticated
 * 3. Consistent headers across all requests
 */

import { generateCorrelationId } from '@eb-app/sse-client';
import { DateUtils } from '@my-eb-app/shared';
import { auth } from '@/core/config/firebase-config';
import { withFetchTimeout } from '@/utils/asyncUtils';

// Re-export for existing importers; the implementation lives in sse-client
// so all correlation-ID generators share one format.
export { generateCorrelationId };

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
  /** Optional whole-operation timeout for startup/background reads. */
  timeoutMs?: number;
  /** Optional timeout error message. */
  timeoutMessage?: string;
}

type FetchWithAuthOnceOptions = Omit<
  FetchWithAuthOptions,
  'timeoutMs' | 'timeoutMessage'
>;

function createMergedAbortSignal(
  first?: AbortSignal | null,
  second?: AbortSignal | null,
): { signal?: AbortSignal; cleanup: () => void } {
  if (!first) return { signal: second ?? undefined, cleanup: () => {} };
  if (!second) return { signal: first, cleanup: () => {} };

  if (first.aborted || second.aborted) {
    return { signal: AbortSignal.abort(), cleanup: () => {} };
  }

  const controller = new AbortController();
  const abort = () => controller.abort();
  first.addEventListener('abort', abort, { once: true });
  second.addEventListener('abort', abort, { once: true });
  return {
    signal: controller.signal,
    cleanup: () => {
      first.removeEventListener('abort', abort);
      second.removeEventListener('abort', abort);
    },
  };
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
  const { timeoutMs, timeoutMessage, ...fetchOptions } = options;

  if (timeoutMs !== undefined) {
    return withFetchTimeout(
      async (timeoutSignal) => {
        const merged = createMergedAbortSignal(
          fetchOptions.signal,
          timeoutSignal,
        );
        try {
          return await fetchWithAuthOnce(url, {
            ...fetchOptions,
            signal: merged.signal,
          });
        } finally {
          merged.cleanup();
        }
      },
      { timeoutMs, timeoutMessage },
    );
  }

  return fetchWithAuthOnce(url, fetchOptions);
}

async function fetchWithAuthOnce(
  url: string,
  options: FetchWithAuthOnceOptions = {},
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
    'X-Timezone': DateUtils.getDeviceTimezone(),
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
