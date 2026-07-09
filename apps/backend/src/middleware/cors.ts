const CORS_ALLOW_METHODS = 'GET, POST, PUT, DELETE, OPTIONS, PATCH, HEAD';
// X-Notification-Ids is a temporary fallback for already-deployed 1.9.6 clients.
// Remove it with the matching fallback in notifications.routes.ts.
const CORS_ALLOW_HEADERS =
  'Content-Type, Authorization, Accept, Origin, User-Agent, X-Correlation-ID, X-Request-ID, X-Trace-ID, X-Timezone, X-Attestation-ID, X-SSE-Connection-ID, X-Notification-Ids';

export function parseAllowedOrigins(value: string | undefined): string[] {
  if (!value) {
    throw new Error('ALLOWED_ORIGINS environment variable is required');
  }

  return value
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

export function getCorsHeaders(
  origin: string | undefined,
  allowedOrigins: readonly string[],
  options: { includeMaxAge?: boolean } = {},
): Record<string, string> | null {
  if (!origin || !allowedOrigins.includes(origin)) {
    return null;
  }

  const headers: Record<string, string> = {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Credentials': 'true',
    'Access-Control-Allow-Methods': CORS_ALLOW_METHODS,
    'Access-Control-Allow-Headers': CORS_ALLOW_HEADERS,
    Vary: 'Origin',
  };

  if (options.includeMaxAge) {
    headers['Access-Control-Max-Age'] = '86400';
  }

  return headers;
}
