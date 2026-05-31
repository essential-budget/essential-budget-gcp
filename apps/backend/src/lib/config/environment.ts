/**
 * Single source of truth for environment-mode detection.
 *
 * SECURITY: "development" is ONLY the explicit string 'development'. An UNSET
 * (or misspelled) NODE_ENV is deliberately treated as NON-development, so a
 * missing/typo'd env var can never silently unlock development-only behavior.
 * Deployed revisions pin NODE_ENV=production (Dockerfile ENV + the Cloud Run
 * service env), so "not explicitly development" is the safe default.
 *
 * Use these helpers instead of inlining `process.env.NODE_ENV === 'development'`
 * so the convention can never drift (e.g. an `|| !process.env.NODE_ENV` that
 * accidentally treats "unset" as development).
 */
export function isDevelopment(): boolean {
  return process.env.NODE_ENV === 'development';
}
