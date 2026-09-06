import { timingSafeEqual } from 'node:crypto';

/**
 * Constant-time equality for a presented secret against the configured one.
 *
 * A plain `!==` short-circuits at the first differing byte, so the time a
 * comparison takes leaks how much of the secret an attacker has right.
 * `timingSafeEqual` needs equal-length inputs; the length check before it
 * leaks only the length, which a header-carried key does not keep secret.
 *
 * Returns `false` (never throws) when either side is missing or empty, so a
 * caller with an unset environment variable fails closed by construction.
 */
export function secretEquals(
  presented: string | undefined,
  expected: string | undefined,
): boolean {
  if (!presented || !expected) return false;
  const a = new TextEncoder().encode(presented);
  const b = new TextEncoder().encode(expected);
  if (a.byteLength !== b.byteLength) return false;
  return timingSafeEqual(a, b);
}
