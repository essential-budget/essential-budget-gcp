/**
 * Plaid Webhook Verification
 *
 * Verifies webhook signatures from Plaid to ensure authenticity.
 * Plaid signs webhooks with JWTs using their rotating public keys.
 *
 * @see https://plaid.com/docs/api/webhooks/webhook-verification/
 */
import type { PlaidApi } from 'plaid';
import { createHash, timingSafeEqual } from 'crypto';

// Web Crypto API JWK type (Bun provides the crypto global but TypeScript needs the type)
interface JWK {
  kty: string;
  crv?: string;
  x?: string;
  y?: string;
  [key: string]: unknown;
}

// Cache for public keys (key_id -> key)
const keyCache = new Map<string, { key: CryptoKey; expiresAt: number }>();
const KEY_CACHE_TTL_MS = 30 * 60 * 1000; // 30 minutes

/**
 * Get or create Plaid client for webhook verification
 */
async function getPlaidClient(): Promise<PlaidApi> {
  // The plaid SDK (~0.35s to import) is only needed to verify Plaid webhooks.
  // Load it lazily so it stays off the cold-start path.
  const { PlaidApi, PlaidEnvironments, Configuration } = await import('plaid');

  const clientId = process.env.PLAID_CLIENT_ID;
  const secret = process.env.PLAID_SECRET;
  const environment = process.env.PLAID_ENV as string;

  if (!clientId || !secret || !environment) {
    throw new Error('Plaid credentials not configured');
  }

  const plaidEnv =
    environment === 'production'
      ? PlaidEnvironments.production
      : environment === 'development'
        ? PlaidEnvironments.development
        : PlaidEnvironments.sandbox;

  const configuration = new Configuration({
    basePath: plaidEnv,
    baseOptions: {
      headers: {
        'PLAID-CLIENT-ID': clientId,
        'PLAID-SECRET': secret,
      },
    },
  });

  return new PlaidApi(configuration);
}

/**
 * Extracts the key ID from a JWT header
 */
function extractKeyId(jwt: string): string | null {
  try {
    const [headerPart] = jwt.split('.');
    if (!headerPart) return null;

    // Base64url decode
    const header = JSON.parse(
      Buffer.from(
        headerPart.replace(/-/g, '+').replace(/_/g, '/'),
        'base64',
      ).toString(),
    );
    return header.kid || null;
  } catch {
    return null;
  }
}

/**
 * Fetches and caches the public key from Plaid
 */
async function getPublicKey(keyId: string): Promise<CryptoKey | null> {
  // Check cache first
  const cached = keyCache.get(keyId);
  if (cached && Date.now() < cached.expiresAt) {
    return cached.key;
  }

  try {
    const client = await getPlaidClient();
    const response = await client.webhookVerificationKeyGet({ key_id: keyId });

    // The key is returned as a JWK
    const jwk = response.data.key;

    // Import the JWK using Web Crypto API (available in Bun)
    // Cast through unknown since Plaid's JWKPublicKey doesn't directly overlap with Web Crypto's expected type
    const key = await crypto.subtle.importKey(
      'jwk',
      jwk as unknown as JWK,
      { name: 'ECDSA', namedCurve: 'P-256' },
      true,
      ['verify'],
    );

    // Cache the key
    keyCache.set(keyId, {
      key,
      expiresAt: Date.now() + KEY_CACHE_TTL_MS,
    });

    return key;
  } catch (error) {
    console.error('[PlaidWebhookVerifier] Failed to fetch public key:', error);
    return null;
  }
}

/**
 * Decodes base64url string
 */
function base64urlDecode(str: string): Uint8Array {
  // Convert base64url to base64
  const base64 = str.replace(/-/g, '+').replace(/_/g, '/');
  // Add padding if needed
  const padded = base64 + '='.repeat((4 - (base64.length % 4)) % 4);
  const binary = Buffer.from(padded, 'base64');
  return new Uint8Array(binary);
}

/**
 * Verifies a Plaid webhook signature
 *
 * @param rawBody - The raw request body as string
 * @param jwtToken - The Plaid-Verification header (JWT)
 * @returns true if valid, false otherwise
 */
export async function verifyPlaidWebhook(
  rawBody: string,
  jwtToken: string,
): Promise<boolean> {
  try {
    // 1. Extract key ID from JWT header
    const keyId = extractKeyId(jwtToken);
    if (!keyId) {
      console.warn('[PlaidWebhookVerifier] Could not extract key ID from JWT');
      return false;
    }

    // 2. Fetch the public key
    const publicKey = await getPublicKey(keyId);
    if (!publicKey) {
      console.warn('[PlaidWebhookVerifier] Could not fetch public key');
      return false;
    }

    // 3. Split JWT into parts
    const parts = jwtToken.split('.');
    if (parts.length !== 3) {
      console.warn('[PlaidWebhookVerifier] Invalid JWT format');
      return false;
    }

    const [headerB64, payloadB64, signatureB64] = parts;

    // 4. Verify the signature using Web Crypto API
    const data = new TextEncoder().encode(`${headerB64}.${payloadB64}`);
    const signature = base64urlDecode(signatureB64);

    const isValidSignature = await crypto.subtle.verify(
      { name: 'ECDSA', hash: 'SHA-256' },
      publicKey,
      signature,
      data,
    );

    if (!isValidSignature) {
      console.warn('[PlaidWebhookVerifier] Invalid signature');
      return false;
    }

    // 5. Decode payload and verify claims
    const payload = JSON.parse(
      Buffer.from(
        payloadB64.replace(/-/g, '+').replace(/_/g, '/'),
        'base64',
      ).toString(),
    );

    return verifyPlaidWebhookClaims(payload, rawBody);
  } catch (error) {
    console.error('[PlaidWebhookVerifier] Verification error:', error);
    return false;
  }
}

/**
 * Verifies the post-signature claims of a Plaid webhook JWT payload.
 *
 * Extracted from `verifyPlaidWebhook` so the iat / body-hash branches can
 * be unit-tested without exercising network JWK fetching or ECDSA crypto.
 * Per https://plaid.com/docs/api/webhooks/webhook-verification/:
 *
 *   - `iat` must be present, numeric, and within the last 5 minutes.
 *   - `request_body_sha256` must match the SHA-256 of the raw body.
 *
 * Hardening on top of the bare contract:
 *   - We reject `iat` more than 60 seconds in the future (clock-skew
 *     tolerance) so a forged future-dated token can't be defer-replayed
 *     indefinitely.
 *   - The body-hash check uses `crypto.timingSafeEqual` after a length
 *     check; raw `!==` would leak prefix bytes via timing.
 *
 * Exported so unit tests can exercise each rejection path with crafted
 * payloads. Keep this in sync with the inline call from verifyPlaidWebhook
 * above; the test suite at PlaidWebhookVerifier.test.ts pins both the
 * happy path and every rejection branch.
 */
export function verifyPlaidWebhookClaims(
  payload: { iat?: unknown; request_body_sha256?: unknown },
  rawBody: string,
  now: number = Date.now(),
): boolean {
  const iat = payload.iat;
  if (typeof iat !== 'number') {
    console.warn('[PlaidWebhookVerifier] Missing or non-numeric iat claim');
    return false;
  }
  const issuedAt = iat * 1000; // seconds → milliseconds
  const fiveMinutesMs = 5 * 60 * 1000;
  const sixtySecondsMs = 60 * 1000;
  if (now - issuedAt > fiveMinutesMs) {
    console.warn('[PlaidWebhookVerifier] Token expired (older than 5 minutes)');
    return false;
  }
  if (issuedAt - now > sixtySecondsMs) {
    console.warn(
      '[PlaidWebhookVerifier] Token iat in the future beyond clock-skew tolerance',
    );
    return false;
  }

  const expectedHash = payload.request_body_sha256;
  if (typeof expectedHash !== 'string' || expectedHash.length === 0) {
    console.warn('[PlaidWebhookVerifier] Missing request_body_sha256 claim');
    return false;
  }

  const actualHash = createHash('sha256').update(rawBody).digest('hex');

  if (actualHash.length !== expectedHash.length) {
    console.warn('[PlaidWebhookVerifier] Body hash length mismatch');
    return false;
  }
  if (!timingSafeEqual(Buffer.from(actualHash), Buffer.from(expectedHash))) {
    console.warn('[PlaidWebhookVerifier] Body hash mismatch');
    return false;
  }

  return true;
}
