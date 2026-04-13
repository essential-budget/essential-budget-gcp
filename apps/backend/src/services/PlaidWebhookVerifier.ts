/**
 * Plaid Webhook Verification
 *
 * Verifies webhook signatures from Plaid to ensure authenticity.
 * Plaid signs webhooks with JWTs using their rotating public keys.
 *
 * @see https://plaid.com/docs/api/webhooks/webhook-verification/
 */
import { PlaidApi, PlaidEnvironments, Configuration } from 'plaid';
import { createHash } from 'crypto';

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
function getPlaidClient(): PlaidApi {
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
      Buffer.from(headerPart.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()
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
    const client = getPlaidClient();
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
      ['verify']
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
  jwtToken: string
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
      data
    );

    if (!isValidSignature) {
      console.warn('[PlaidWebhookVerifier] Invalid signature');
      return false;
    }

    // 5. Decode payload and verify claims
    const payload = JSON.parse(
      Buffer.from(payloadB64.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString()
    );

    // Check expiration (iat claim + 5 minutes max age)
    const iat = payload.iat;
    if (iat) {
      const issuedAt = iat * 1000; // Convert to milliseconds
      const fiveMinutesMs = 5 * 60 * 1000;
      if (Date.now() - issuedAt > fiveMinutesMs) {
        console.warn('[PlaidWebhookVerifier] Token expired (older than 5 minutes)');
        return false;
      }
    }

    // 6. Verify request body hash
    const expectedHash = payload.request_body_sha256;
    if (!expectedHash) {
      console.warn('[PlaidWebhookVerifier] Missing request_body_sha256 claim');
      return false;
    }

    const actualHash = createHash('sha256').update(rawBody).digest('hex');

    if (actualHash !== expectedHash) {
      console.warn('[PlaidWebhookVerifier] Body hash mismatch');
      return false;
    }

    return true;
  } catch (error) {
    console.error('[PlaidWebhookVerifier] Verification error:', error);
    return false;
  }
}
