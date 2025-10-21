/**
 * Geolocation Routes
 *
 * Provides IP-based geolocation for geo-blocking enforcement.
 *
 * ## ENDPOINTS
 *
 * ### GET /api/geolocation
 * Returns the user's country based on their IP address.
 * Uses Google Cloud Load Balancer custom headers for geolocation.
 *
 * **UNAUTHENTICATED** - This endpoint must be accessible before user signs in
 * because it's used to determine whether to show the attestation modal.
 *
 * Returns:
 * - country: ISO 3166-1 alpha-2 country code (e.g., 'US', 'DE', 'FR')
 * - region: State/province code (e.g., 'USWY', 'CAQC')
 * - city: City name (e.g., 'Casper', 'Berlin')
 *
 * ### GET /api/geolocation/debug
 * **DEVELOPMENT ONLY** - Returns all headers for debugging.
 * Disabled in production for security.
 *
 * ## GOOGLE CLOUD LOAD BALANCER HEADERS
 *
 * Google Cloud Load Balancer adds custom geolocation headers via backend service config:
 * - X-Client-Region: ISO country code (e.g., 'US', 'DE')
 * - X-Client-City: City name (e.g., 'Casper')
 * - X-Client-Region-Subdivision: State/province (e.g., 'USWY')
 *
 * These headers are set based on the client's IP address (free, US-based service).
 *
 * ## FALLBACK BEHAVIOR
 *
 * If headers are not present (e.g., local development, proxy issues):
 * - Defaults to 'US' for country
 * - Region and city will be null
 *
 * This "fail open" approach ensures the app remains functional even if
 * geolocation fails. Backend enforcement in ensurePostgresUser() provides
 * the real security boundary.
 *
 * ## USAGE
 *
 * Frontend (before Google Auth):
 * ```typescript
 * const response = await fetch('/api/geolocation');
 * const { country } = await response.json();
 * if (country !== 'US') {
 *   // Show attestation modal
 * }
 * ```
 *
 * Backend (in ensurePostgresUser):
 * ```typescript
 * const country = c.req.header('X-Client-Region') || 'US';
 * if (!userExists && country !== 'US') {
 *   // Reject new signup from non-US IP
 * }
 * ```
 */

import { Hono } from 'hono';

const app = new Hono();

/**
 * Get user's geolocation from Cloud Run headers
 *
 * This endpoint is UNAUTHENTICATED - it's called before the user signs in
 * to determine whether to show the attestation modal for non-US IPs.
 */
app.get('/', (c) => {
  // Google Cloud Load Balancer adds custom geolocation headers
  // These are configured via: gcloud compute backend-services update --custom-request-header
  const clientRegion = c.req.header('X-Client-Region');
  const regionSubdivision = c.req.header('X-Client-Region-Subdivision') || null;
  const city = c.req.header('X-Client-City') || null;

  // Check if fallback is needed BEFORE applying it
  const isFallback = !clientRegion;
  const country = clientRegion || 'US';

  return c.json({
    country,
    region: regionSubdivision,
    city,
    isFallback,
  });
});

/**
 * Debug endpoint to see all headers (development only)
 *
 * This helps verify which headers Cloud Run is providing.
 * Disabled in production for security (prevents header enumeration).
 */
app.get('/debug', (c) => {
  // Only allow in development
  if (process.env.NODE_ENV === 'production') {
    return c.json({ error: 'Debug endpoint not available in production' }, 403);
  }

  // Return all geolocation-related headers
  const geoHeaders = {
    'X-Client-Region': c.req.header('X-Client-Region'),
    'X-Client-City': c.req.header('X-Client-City'),
    'X-Client-Region-Subdivision': c.req.header('X-Client-Region-Subdivision'),
    'X-Forwarded-For': c.req.header('X-Forwarded-For'),
    'X-Real-IP': c.req.header('X-Real-IP'),
    'X-Cloud-Trace-Context': c.req.header('X-Cloud-Trace-Context'),
  };

  // Return all headers for debugging
  const allHeaders: Record<string, string | undefined> = {};
  c.req.raw.headers.forEach((value, key) => {
    allHeaders[key] = value;
  });

  return c.json({
    geoHeaders,
    allHeaders,
    environment: process.env.NODE_ENV || 'development',
  });
});

export default app;
