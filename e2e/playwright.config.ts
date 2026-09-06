/**
 * Playwright Configuration for E2E Tests
 *
 * Uses Playwright 1.56+ features:
 * - Project dependencies (setup project runs before tests)
 * - Multiple webServer configurations (3 backend instances + frontend)
 * - Storage state for authentication
 * - Named teardown project
 */

import { defineConfig, devices } from '@playwright/test';
import { resolve } from 'path';
import {
  E2E_SYS_CHECK_API_KEY,
  E2E_CRON_AUTH_TOKEN,
  E2E_ADMIN_API_KEY,
  E2E_BACKEND_PORT,
  E2E_BACKEND_URL,
  E2E_DATABASE_URL,
  E2E_CONTRIBUTOR_KEY_SECRET,
  E2E_RECEIPT_STORAGE_DIR,
  E2E_FRONTEND_PORT,
} from './fixtures/test-env';

const isCI = !!process.env.CI;

// In CI, certs don't exist so Vite falls back to HTTP
// Locally, HTTPS is used for proper service worker and secure cookie testing
const FRONTEND_PROTOCOL = isCI ? 'http' : 'https';

// Project root directory (one level up from e2e/)
const PROJECT_ROOT = resolve(__dirname, '..');

// Environment variables for backend instances
// NOTE: Use 'your-firebase-app' to match Firebase Auth Emulator project ID
const BACKEND_ENV = {
  DATABASE_URL: E2E_DATABASE_URL,
  FIREBASE_AUTH_EMULATOR_HOST: 'localhost:9099',
  USE_FIREBASE_EMULATOR: 'true',
  FIREBASE_PROJECT_ID: 'your-firebase-app',
  GOOGLE_CLOUD_PROJECT: 'your-firebase-app',
  REDIS_URL: 'redis://localhost:6379',
  NODE_ENV: 'test',
  // Privileged-endpoint credentials (admin ban flow, cron jobs). Arbitrary
  // values locally; specs import the same constants from fixtures/test-env.ts.
  SYS_CHECK_API_KEY: E2E_SYS_CHECK_API_KEY,
  CRON_AUTH_TOKEN: E2E_CRON_AUTH_TOKEN,
  // The staff API's second factor (support tickets A1, S4): `requireAdminKey`
  // fails closed on an unset value, so without this every
  // /api/admin/support route would answer 401 and the R16 security spec
  // could prove nothing about the chain behind the key.
  ADMIN_API_KEY: E2E_ADMIN_API_KEY,
  // Community-prices contributor salt (required; no fallback). Arbitrary fixed
  // value for e2e - the pool data is seeded + thrown away each run.
  RECEIPT_CONTRIBUTOR_KEY_SECRET: E2E_CONTRIBUTOR_KEY_SECRET,
  // Receipt vision parse is stubbed (deterministic fixture JSON keyed by
  // image hash); e2e never spends AI tokens (receipt plan 1, 10.1).
  // Images land on local disk (no Storage emulator in this harness).
  E2E_STUB_PARSE: '1',
  E2E_PARSE_FIXTURES_PATH: resolve(
    __dirname,
    'fixtures/receipt-parse-fixtures.json',
  ),
  // The Sync engine's pro-tier build call is stubbed the same way (S7): a
  // deterministic response generated from the REAL build input, validated by
  // the REAL strict validator - e2e never spends AI credits and the whole
  // job/cache/apply path stays live.
  E2E_STUB_BUILD: '1',
  RECEIPT_STORAGE_DIR: E2E_RECEIPT_STORAGE_DIR,
  // Relax the monthly budget-creation cap (premium 10 / free 3): the suite
  // builds many budgets for a few fixed users against a long-lived DB, so the
  // production anti-abuse limit would 429 mid-suite once a month's runs pile
  // up. The limit stays enforced in prod + the integration suite (neither sets
  // this). The receipt scan cap (receipt-scan-cap.spec) is a SEPARATE limit and
  // is intentionally left on.
  E2E_RELAX_RESOURCE_LIMITS: '1',
  PADDLE_CREDITS_100_PRICE_ID: 'e2e-price-100',
  PADDLE_CREDITS_250_PRICE_ID: 'e2e-price-250',
  PADDLE_CREDITS_500_PRICE_ID: 'e2e-price-500',
  PADDLE_CREDITS_1000_PRICE_ID: 'e2e-price-1000',
  PADDLE_AI_CREDITS_PRICE_ID: 'e2e-price-ai-500',
  // Plaid is never contacted in e2e. These exist only so `new PlaidService()`
  // can be constructed: without them the constructor throws and
  // GET /api/plaid/balances answers 500, which hides the Bank Connection
  // section the documentation captures need. The seeded access tokens are
  // deliberately not real ciphertext, so the decrypt ahead of every Plaid call
  // fails first and the route falls back to the stored balance. No request
  // leaves the machine.
  PLAID_CLIENT_ID: 'e2e-plaid-client-id',
  PLAID_SECRET: 'e2e-plaid-secret',
  PLAID_ENV: 'sandbox',
  FRONTEND_URL: 'http://localhost:5173',
  ALLOWED_ORIGINS: `http://localhost:${E2E_FRONTEND_PORT},https://localhost:${E2E_FRONTEND_PORT},http://localhost:5173,https://localhost:5173`,
};

export default defineConfig({
  // Test directory
  testDir: './tests',

  // perf-prod specs need the production build (playwright.prod.config.ts);
  // multi specs need the two-backend topology (playwright.multi.config.ts).
  // Both fail under the default dev-server config for reasons unrelated to
  // the code under test.
  testIgnore: [/perf-prod\//, /\/multi\//, /docs-screenshots\//],

  // Test timeout - increased for slower browsers
  timeout: 60000,

  // Expect timeout - increased for slower browsers
  expect: {
    timeout: 15000,
  },

  // Run tests in parallel
  fullyParallel: true,

  // Fail fast on CI
  forbidOnly: isCI,

  // Retries. Default 0: a failure is a real signal, not something to paper
  // over (the shared-budget races that used to need retries are fixed via
  // per-spec dedicated budgets). The three slower engines below keep
  // retries: 1 to absorb pure CPU-starvation timeouts on a busy local
  // machine (not code races) - a genuine bug fails both attempts.
  retries: 0,

  // Workers - use 2 in CI for parallelism (1 is too slow with 80+ tests)
  workers: isCI ? 2 : undefined,

  // Reporter
  reporter: [
    ['html', { outputFolder: 'playwright-report' }],
    ['list'],
    ...(isCI ? [['github' as const]] : []),
  ],

  // Shared settings for all projects
  // On capture runs, wipe the selected projects' auto-capture folders so
  // they mirror exactly the specs that just ran (see e2e/global-setup.ts).
  globalSetup: resolve(__dirname, 'global-setup.ts'),

  use: {
    // Base URL for tests (HTTPS locally, HTTP in CI where certs don't exist)
    baseURL: `${FRONTEND_PROTOCOL}://localhost:${E2E_FRONTEND_PORT}`,

    // Ignore HTTPS errors for self-signed localhost certs
    ignoreHTTPSErrors: true,

    // Trace - only locally (adds overhead in CI)
    trace: isCI ? 'off' : 'on-first-retry',

    // Screenshot every test (pass or fail), full page. Kept always (see
    // preserveOutput below) so there is a screenshot artifact for every test.
    screenshot: { mode: 'on', fullPage: true },

    // Video - only locally (adds significant overhead in CI). Manual runs can
    // afford keeping video for every failure, not just retried ones.
    video: isCI ? 'off' : 'retain-on-failure',

    // Viewport
    viewport: { width: 1280, height: 720 },

    // Navigation timeout - increased for slower browsers
    navigationTimeout: 30000,

    // Action timeout - increased for slower browsers
    actionTimeout: 15000,
  },

  // Projects configuration with dependencies
  projects: [
    // ============================================
    // SETUP PROJECT - Runs FIRST (infrastructure only)
    // ============================================
    {
      name: 'setup',
      testMatch: /.*\.setup\.ts/,
      teardown: 'teardown',
    },

    // ============================================
    // TEARDOWN PROJECT - Runs LAST
    // ============================================
    {
      name: 'teardown',
      testMatch: /.*\.teardown\.ts/,
    },

    // ============================================
    // TEST PROJECTS - Depend on setup
    // Note: Auth is handled by auth.fixture.ts via IndexedDB injection
    // ============================================

    // Chromium tests (primary browser)
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
      },
      dependencies: ['setup'],
    },

    // Desktop companion to `chromium`, dark palette. Identical device and
    // specs; only the palette differs, so a capture run gives light and dark
    // desktop shots of the same screens under
    // `e2e/screenshots/chromium{,-dark}/`. Both dark switches are set for the
    // reason spelled out on `mobile-chrome-dark` below.
    //
    // Absent from CI (which selects `--project=chromium` explicitly) and from
    // `test:e2e:matrix`: this is a design-review capture project, not a
    // second functional run of the suite.
    {
      name: 'chromium-dark',
      metadata: { docsVariant: 'dark' },
      use: {
        ...devices['Desktop Chrome'],
        colorScheme: 'dark',
      },
      dependencies: ['setup'],
    },

    // Chromium under a custom theme (receipt specs only). Pairs with the
    // default `chromium` project so each receipt test is captured twice - once
    // on the default palette, once on a community/AI-style theme - to verify the
    // receipts UI follows the theme's color roles. The auth fixture reads
    // `metadata.themeFile` and injects the theme before boot.
    {
      name: 'chromium-themed',
      testMatch: /receipt.*\.spec\.ts$/,
      metadata: {
        themeFile: resolve(
          PROJECT_ROOT,
          'test-data/Medieval_theme_2026-06-14.json',
        ),
      },
      use: {
        ...devices['Desktop Chrome'],
      },
      dependencies: ['setup'],
    },

    // Firefox tests (cross-browser). retries: 1 absorbs CPU-starvation
    // timeouts on a busy local machine, not code races (see retries note).
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
      },
      retries: 1,
      dependencies: ['setup'],
    },

    // WebKit tests (Safari). retries: 1 - slower engine, same rationale.
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
      },
      retries: 1,
      dependencies: ['setup'],
    },

    // Mobile Chrome (responsive)
    {
      name: 'mobile-chrome',
      use: {
        ...devices['Pixel 5'],
      },
      dependencies: ['setup'],
    },

    // Mobile Chrome, dark palette. Same specs and device as `mobile-chrome`
    // (it inherits the root testIgnore, so docs/perf/multi stay excluded);
    // only the palette differs, so a capture run gives light and dark shots
    // of the same screens side by side under
    // `e2e/screenshots/mobile-chrome{,-dark}/`.
    //
    // Dark mode has TWO independent inputs in this app and this project sets
    // both, because that is the combination a real dark-mode user is in:
    //   1. The app's own stored preference. `getInitialTheme()` in App.tsx
    //      reads `CapacitorStorage.budgetAppTheme` and defaults to light; it
    //      never consults `prefers-color-scheme`. `docsVariant: 'dark'` is the
    //      hook the auth fixture already uses to seed that key before load,
    //      so no new fixture code is needed. (The metadata key is named for
    //      the docs pipeline that introduced it; it is a general
    //      dark-mode switch, not docs-specific.)
    //   2. The OS media query. A handful of components (RadioSelector,
    //      CheckboxSelector, PlannerCalendar, ChartsPage) style themselves
    //      from `@media (prefers-color-scheme: dark)` directly, so they follow
    //      the browser rather than the stored preference and would render
    //      light here if `colorScheme` were left alone.
    //
    // Setting only one of the two is also a useful thing to capture, since it
    // is what surfaces the mismatch between those two mechanisms, but that is
    // a regression test rather than a design-review capture.
    {
      name: 'mobile-chrome-dark',
      metadata: { docsVariant: 'dark' },
      use: {
        ...devices['Pixel 5'],
        colorScheme: 'dark',
      },
      dependencies: ['setup'],
    },

    // Mobile Safari (responsive). retries: 1 - slowest engine (mobile WebKit
    // emulation), most prone to starvation timeouts under load; same rationale.
    {
      name: 'mobile-safari',
      use: {
        ...devices['iPhone 12'],
      },
      retries: 1,
      dependencies: ['setup'],
    },

    // Manually run help-documentation capture suite. This project is absent
    // from every CI and matrix script and only admits docs screenshot specs.
    {
      name: 'docs-mobile',
      testMatch: /docs-screenshots\/.*\.spec\.ts$/,
      testIgnore: /marketing\.spec\.ts$/,
      metadata: { docsVariant: 'light' },
      use: {
        ...devices['Pixel 5'],
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    {
      name: 'docs-mobile-dark',
      testMatch: /docs-screenshots\/.*\.spec\.ts$/,
      testIgnore: /marketing\.spec\.ts$/,
      metadata: { docsVariant: 'dark' },
      use: {
        ...devices['Pixel 5'],
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    // Desktop companions to the docs projects: same specs, a computer
    // viewport. captureDocShot writes `id-desktop(.png|-dark.png)` variants
    // and the apply step lays them out beside the phone shots.
    {
      name: 'docs-desktop',
      testMatch: /docs-screenshots\/.*\.spec\.ts$/,
      testIgnore: /marketing\.spec\.ts$/,
      metadata: { docsVariant: 'light', docsDevice: 'desktop' },
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    {
      name: 'docs-desktop-dark',
      testMatch: /docs-screenshots\/.*\.spec\.ts$/,
      testIgnore: /marketing\.spec\.ts$/,
      metadata: { docsVariant: 'dark', docsDevice: 'desktop' },
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
        colorScheme: 'dark',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    {
      name: 'marketing-desktop',
      testMatch: /docs-screenshots\/marketing\.spec\.ts$/,
      testIgnore: [],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 1000 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    {
      name: 'marketing-tablet',
      testMatch: /docs-screenshots\/marketing\.spec\.ts$/,
      testIgnore: [],
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 900, height: 1100 },
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
    {
      name: 'marketing-mobile',
      testMatch: /docs-screenshots\/marketing\.spec\.ts$/,
      testIgnore: [],
      use: {
        ...devices['Pixel 5'],
        colorScheme: 'light',
        reducedMotion: 'reduce',
      },
      dependencies: ['setup'],
    },
  ],

  // ============================================
  // WEB SERVERS - Started automatically
  // ============================================
  // Note: These are started by Playwright before tests run.
  // For multi-instance mode, all 3 backends + nginx are needed.

  webServer: [
    // Backend (single instance for E2E tests, on its OWN port: see
    // E2E_BACKEND_PORT. Sharing 3000 with local dev meant any other process
    // holding that port got silently adopted, because reuseExistingServer is
    // true outside CI.)
    {
      command: `PORT=${E2E_BACKEND_PORT} ${envToString(BACKEND_ENV)} bun run dev`,
      cwd: resolve(PROJECT_ROOT, 'apps/backend'),
      // /internal/health was removed from the backend in #99 (Dec 2025);
      // Playwright treats 404 as not-ready, so fresh-server boots hung for
      // 60s and failed. /api/health is the real unauthenticated probe.
      url: `${E2E_BACKEND_URL}/api/health`,
      reuseExistingServer: !isCI,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    },

    // Frontend (Vite dev server - HTTPS locally, HTTP in CI)
    // Uses --mode e2e to load .env.e2e (connects to Firebase Auth Emulator)
    //
    // VITE_BACKEND_PROXY_TARGET is set explicitly: vite.config.ts defaults the
    // proxy to :3000, which is the DEV backend. Without this the e2e frontend
    // would send every /api call to whatever is on 3000 instead of the e2e
    // backend, and the run would either fail confusingly or, worse, pass while
    // talking to the dev database.
    {
      command: `VITE_BACKEND_PROXY_TARGET=${E2E_BACKEND_URL} bun run dev -- --mode e2e --port ${E2E_FRONTEND_PORT} --strictPort`,
      cwd: resolve(PROJECT_ROOT, 'apps/mobile'),
      url: `${FRONTEND_PROTOCOL}://localhost:${E2E_FRONTEND_PORT}`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: !isCI,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],

  // Output directory for test artifacts
  outputDir: 'test-results',

  // Keep output for every test (not just failures) so the per-test screenshots
  // above are retained for passing tests too.
  preserveOutput: 'always',

  // Global timeout for the entire test run
  globalTimeout: 30 * 60 * 1000, // 30 minutes
});

/**
 * Convert environment object to shell-compatible string
 */
function envToString(env: Record<string, string>): string {
  return Object.entries(env)
    .map(([key, value]) => `${key}=${value}`)
    .join(' ');
}
