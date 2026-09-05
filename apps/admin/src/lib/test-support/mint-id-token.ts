import { generateKeyPair, SignJWT, type JWTPayload } from 'jose';

// Test support: mints Firebase-shaped ID tokens against a key pair generated
// per test run, so `jose` verifies real RS256 signatures and no key material
// is ever committed. Used by the id-token and /session route tests.

export const TEST_PROJECT_ID = 'eb-admin-test-project';
export const TEST_ISSUER = `https://securetoken.google.com/${TEST_PROJECT_ID}`;
export const TEST_KID = 'test-kid-1';

export interface TestKeys {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
}

export async function generateTestKeys(): Promise<TestKeys> {
  const { publicKey, privateKey } = await generateKeyPair('RS256');
  return { publicKey, privateKey };
}

export function nowSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

/** The claims of a fresh, valid token for a verified allowlisted account. */
export function validClaims(overrides: JWTPayload = {}): JWTPayload {
  const now = nowSeconds();
  return {
    iss: TEST_ISSUER,
    aud: TEST_PROJECT_ID,
    sub: 'uid-123',
    iat: now - 5,
    exp: now + 3600,
    auth_time: now - 10,
    email: 'Staff@Example.com',
    email_verified: true,
    ...overrides,
  };
}

export interface MintOptions {
  kid?: string | null;
  alg?: 'RS256';
}

/** A signed token. `kid: null` omits the header parameter. */
export async function mintToken(
  privateKey: CryptoKey,
  claims: JWTPayload,
  { kid = TEST_KID }: MintOptions = {},
): Promise<string> {
  const header: { alg: 'RS256'; kid?: string } = { alg: 'RS256' };
  if (kid) header.kid = kid;
  return new SignJWT(claims).setProtectedHeader(header).sign(privateKey);
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

/** An unsigned `alg: none` token, the shape the Auth emulator issues. */
export function mintUnsignedToken(claims: JWTPayload): string {
  return `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url(claims)}.`;
}
