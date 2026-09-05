import {
  decodeJwt,
  decodeProtectedHeader,
  errors as joseErrors,
  jwtVerify,
  type JWTPayload,
} from 'jose';
import { getServerEnv, isEmulatorMode } from '@/lib/env';
import { getGoogleKey, UnknownKeyError } from '@/lib/google-keys';

// Firebase ID-token verification without firebase-admin (R5, S14), per
// Firebase's "verify ID tokens using a third-party JWT library":
//   alg RS256, kid in Google's x509 key set, aud = project id,
//   iss = https://securetoken.google.com/<project id>, exp in the future,
//   iat and auth_time in the past, sub non-empty, auth_time within 5 minutes
//   (the freshness guard Firebase recommends before minting a session), and
//   email_verified (R6).
// Emulator mode (S4): the emulator issues unsigned tokens, so the signature
// step is skipped there and ONLY there; every claim check still runs.

export type IdTokenErrorCode =
  | 'BAD_SIGNATURE'
  | 'BAD_CLAIMS'
  | 'STALE_AUTH_TIME'
  | 'FUTURE_IAT'
  | 'EMAIL_UNVERIFIED';

export class IdTokenError extends Error {
  constructor(
    readonly code: IdTokenErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IdTokenError';
  }
}

export interface VerifiedIdToken {
  uid: string;
  email: string;
  /** ms epoch of the token's `exp`. */
  expiresAt: number;
}

const REQUIRED_CLAIMS = ['sub', 'auth_time', 'email', 'iat', 'exp'] as const;
/** `iat` may sit this far ahead of our clock (R5 "iat in the past"). */
const CLOCK_TOLERANCE_S = 60;
/** `auth_time` must be at most this old (R5 freshness). */
const AUTH_TIME_MAX_AGE_S = 300;

export async function verifyIdToken(token: string): Promise<VerifiedIdToken> {
  const projectId = getServerEnv().FIREBASE_PROJECT_ID;
  const issuer = `https://securetoken.google.com/${projectId}`;
  const payload = isEmulatorMode()
    ? decodeEmulatorToken(token, issuer, projectId)
    : await verifySignedToken(token, issuer, projectId);
  return checkAppClaims(payload);
}

function mapJoseError(error: unknown): IdTokenError {
  if (
    error instanceof joseErrors.JWTClaimValidationFailed ||
    error instanceof joseErrors.JWTExpired
  ) {
    return new IdTokenError('BAD_CLAIMS', error.message);
  }
  if (error instanceof joseErrors.JOSEError) {
    // Wrong or missing algorithm, malformed JWS, signature mismatch.
    return new IdTokenError('BAD_SIGNATURE', error.message);
  }
  throw error;
}

async function verifySignedToken(
  token: string,
  issuer: string,
  audience: string,
): Promise<JWTPayload> {
  let kid: string | undefined;
  try {
    kid = decodeProtectedHeader(token).kid;
  } catch {
    // jose raises a plain TypeError for something that is not a JWT at all.
    throw new IdTokenError('BAD_SIGNATURE', 'malformed token');
  }
  if (!kid) {
    throw new IdTokenError('BAD_SIGNATURE', 'token header carries no kid');
  }

  let key: CryptoKey;
  try {
    key = await getGoogleKey(kid);
  } catch (error) {
    if (error instanceof UnknownKeyError) {
      throw new IdTokenError('BAD_SIGNATURE', error.message);
    }
    // The key set could not be fetched: not the token's fault, and not a
    // reason to accept it. The caller reports it as a verification failure.
    throw error;
  }

  try {
    const { payload } = await jwtVerify(token, key, {
      algorithms: ['RS256'],
      issuer,
      audience,
      requiredClaims: [...REQUIRED_CLAIMS],
    });
    return payload;
  } catch (error) {
    throw mapJoseError(error);
  }
}

function decodeEmulatorToken(
  token: string,
  issuer: string,
  audience: string,
): JWTPayload {
  let payload: JWTPayload;
  try {
    payload = decodeJwt(token);
  } catch (error) {
    throw new IdTokenError(
      'BAD_CLAIMS',
      error instanceof Error ? error.message : 'malformed token',
    );
  }
  checkStandardClaims(payload, issuer, audience);
  return payload;
}

/** The checks `jwtVerify` performs, for the unsigned emulator path. */
function checkStandardClaims(
  payload: JWTPayload,
  issuer: string,
  audience: string,
): void {
  for (const claim of REQUIRED_CLAIMS) {
    if (!(claim in payload)) {
      throw new IdTokenError('BAD_CLAIMS', `missing required claim ${claim}`);
    }
  }
  if (payload.iss !== issuer) {
    throw new IdTokenError('BAD_CLAIMS', 'unexpected iss');
  }
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(audience)) {
    throw new IdTokenError('BAD_CLAIMS', 'unexpected aud');
  }
  const nowS = Math.floor(Date.now() / 1000);
  if (typeof payload.exp !== 'number' || payload.exp <= nowS) {
    throw new IdTokenError('BAD_CLAIMS', 'token is expired');
  }
}

/** The application-level checks that run in both modes. */
function checkAppClaims(payload: JWTPayload): VerifiedIdToken {
  const nowS = Math.floor(Date.now() / 1000);
  const { sub, iat, auth_time: authTime, email, email_verified, exp } = payload;

  if (typeof sub !== 'string' || sub.length === 0) {
    throw new IdTokenError('BAD_CLAIMS', 'sub is empty');
  }
  if (typeof iat !== 'number' || typeof exp !== 'number') {
    throw new IdTokenError('BAD_CLAIMS', 'iat or exp is not a number');
  }
  if (iat > nowS + CLOCK_TOLERANCE_S) {
    throw new IdTokenError('FUTURE_IAT', 'iat is in the future');
  }
  if (typeof authTime !== 'number') {
    throw new IdTokenError('BAD_CLAIMS', 'auth_time is not a number');
  }
  if (authTime > nowS + CLOCK_TOLERANCE_S) {
    throw new IdTokenError('BAD_CLAIMS', 'auth_time is in the future');
  }
  if (authTime < nowS - AUTH_TIME_MAX_AGE_S) {
    throw new IdTokenError(
      'STALE_AUTH_TIME',
      'auth_time is older than 5 minutes; sign in again',
    );
  }
  if (typeof email !== 'string' || email.length === 0) {
    throw new IdTokenError('BAD_CLAIMS', 'email is missing');
  }
  if (email_verified !== true) {
    throw new IdTokenError('EMAIL_UNVERIFIED', 'email is not verified');
  }
  return { uid: sub, email, expiresAt: exp * 1000 };
}
