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

/**
 * The staff API's server-to-server key (`X-Admin-Key`, checked by
 * `requireAdminKey` before any token work on `/api/admin/support/*`). The
 * backend reads it as `ADMIN_API_KEY`; the R16 security spec sends it. As
 * arbitrary as the two above: it only has to match between the two processes.
 */
export const E2E_ADMIN_API_KEY =
  process.env.ADMIN_API_KEY || 'e2e-admin-api-key'; // pragma: allowlist secret

/**
 * Port the e2e backend listens on, and the URL specs use to reach it directly.
 *
 * 3100, NOT 3000. The e2e stack used to share port 3000 with ordinary local
 * dev, which meant any other process already holding 3000 was silently reused:
 * `reuseExistingServer` is true outside CI, so Playwright adopts whatever
 * answers there, then probes `/api/health`, gets nothing, and fails the whole
 * run 60 seconds later with a webServer timeout that says nothing about the
 * real cause. Moving the e2e backend to its own port makes that collision
 * impossible.
 *
 * `bun run dev` still uses 3000. These are deliberately different: the e2e
 * stack should not fight the dev stack for a port, and running both at once is
 * normal.
 *
 * Defined here so the config, the multi-instance config and the specs that call
 * the backend directly all read one value. Override with E2E_BACKEND_PORT.
 */
export const E2E_BACKEND_PORT = process.env.E2E_BACKEND_PORT || '3100';

/**
 * The e2e FRONTEND runs on its own port for the same reason the backend does:
 * playwright's reuseExistingServer (on outside CI) silently adopts whatever
 * process holds the port. On the shared :4000 that was the developer's own
 * dev server, so e2e traffic ran through it and its HMR/full-reload churn hit
 * the developer's open tabs. Override with E2E_FRONTEND_PORT.
 */
export const E2E_FRONTEND_PORT = process.env.E2E_FRONTEND_PORT || '4100';

export const E2E_BACKEND_URL = `http://localhost:${E2E_BACKEND_PORT}`;

/**
 * Backend settings a SCHEDULED JOB needs when a spec runs one directly
 * (`e2e/utils/scheduled-jobs.ts`).
 *
 * Defined here, and spread into the backend's own env in `playwright.config.ts`,
 * so the job and the server can never disagree about which database they are
 * talking to. A job that inherited an ambient `DATABASE_URL` would quietly
 * operate on the developer's dev database instead of the e2e one.
 *
 * `E2E_DATABASE_URL` overrides it whole. The default derives the role from the
 * OS user, which is right on a developer's machine (Homebrew Postgres creates a
 * role named after you) and wrong on a CI runner, where the OS user is `runner`
 * and the Postgres service container only knows `postgres`.
 */
export const E2E_DATABASE_URL =
  process.env.E2E_DATABASE_URL ||
  `postgresql://${
    process.env.USER || process.env.USERNAME || 'postgres'
  }@localhost:5432/my_eb_app_e2e`;

/** Arbitrary fixed value: the e2e price pool is seeded and thrown away each run. */
export const E2E_CONTRIBUTOR_KEY_SECRET = 'e2e-receipt-contributor-key-secret'; // pragma: allowlist secret

export const E2E_RECEIPT_STORAGE_DIR = '/tmp/eb-e2e-receipt-storage';
