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
import { sql } from '../db/config';
import { z } from 'zod';

const app = new Hono();

// Zod schema for attestation logging
const AttestationSchema = z.object({
  attestationId: z.string().uuid(),
  ipCountry: z.string().length(2),
  ipRegion: z.string().nullable().optional(),
  ipCity: z.string().nullable().optional(),
  ipAddress: z.string().optional(), // Optional - backend will extract from headers if 'auto'
  checkboxText: z.string().min(10),
  userAgent: z.string().optional(),
});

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
 * Log user attestation of US residency
 *
 * This endpoint is UNAUTHENTICATED - called before user signs in with Google.
 * Stores a record that the user attested to being a US resident, which provides
 * legal protection for GDPR compliance.
 *
 * The attestation ID is generated on the client and stored in localStorage,
 * then included in the first API request after authentication to link the
 * attestation to the user account.
 */
app.post('/attest', async (c) => {
  try {
    const body = await c.req.json();
    const validation = AttestationSchema.safeParse(body);

    if (!validation.success) {
      return c.json(
        {
          error: 'Invalid attestation data',
          details: validation.error.issues,
        },
        400,
      );
    }

    const data = validation.data;

    // Extract real IP address from headers if not provided or if set to 'auto'
    let ipAddress = data.ipAddress;
    if (!ipAddress || ipAddress === 'auto') {
      ipAddress =
        c.req.header('X-Forwarded-For')?.split(',')[0]?.trim() ||
        c.req.header('X-Real-IP') ||
        '127.0.0.1'; // Use localhost IP for local development
    }

    // Insert attestation record
    // row-security-ignore: Unauthenticated pre-login endpoint, stores legal attestation with user-provided attestationId
    await sql`
      INSERT INTO attestations (
        attestation_id,
        ip_address,
        ip_country,
        ip_region,
        ip_city,
        checkbox_text,
        user_agent,
        created_at
      ) VALUES (
        ${data.attestationId},
        ${ipAddress},
        ${data.ipCountry},
        ${data.ipRegion || null},
        ${data.ipCity || null},
        ${data.checkboxText},
        ${data.userAgent || null},
        NOW()
      )
    `;

    return c.json({
      success: true,
      attestationId: data.attestationId,
    });
  } catch (error) {
    console.error('Error logging attestation:', error);
    return c.json(
      {
        error: 'Failed to log attestation',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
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
