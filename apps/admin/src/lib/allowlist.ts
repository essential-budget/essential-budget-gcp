import { getServerEnv } from '@/lib/env';

// The staff allowlist (R6): `ADMIN_ALLOWED_EMAILS`, comma-separated, compared
// lower-cased and trimmed. An empty or missing list allows nobody (S9).

/** Parses the raw env value into a normalised set. Never throws. */
export function parseAllowlist(raw: string | undefined): ReadonlySet<string> {
  return new Set(
    (raw ?? '')
      .split(',')
      .map((entry) => entry.trim().toLowerCase())
      .filter((entry) => entry.length > 0),
  );
}

/** True when `email` (normalised the same way) is in the set. */
export function isAllowed(
  email: string | undefined,
  allowlist: ReadonlySet<string>,
): boolean {
  if (!email) return false;
  const normalised = email.trim().toLowerCase();
  return normalised.length > 0 && allowlist.has(normalised);
}

/** The allowlist from the server environment. */
export function getAllowlist(): ReadonlySet<string> {
  return parseAllowlist(getServerEnv().ADMIN_ALLOWED_EMAILS);
}
