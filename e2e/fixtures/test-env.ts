/**
 * Shared environment values for privileged E2E tests.
 *
 * playwright.config.ts injects these into the backend webServer env so that
 * specs exercising privileged endpoints (admin ban flow, cron jobs) can
 * authenticate. The values are arbitrary for local runs; they only need to
 * match between the backend process and the test making the request.
 *
 * Override via real env vars if needed:
 *   SYS_CHECK_API_KEY=... CRON_AUTH_TOKEN=... bun run test:e2e
 */

export const E2E_SYS_CHECK_API_KEY =
  process.env.SYS_CHECK_API_KEY || 'e2e-sys-check-key';

export const E2E_CRON_AUTH_TOKEN =
  process.env.CRON_AUTH_TOKEN || 'e2e-cron-auth-token';
