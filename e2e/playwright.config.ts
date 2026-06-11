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
import { E2E_SYS_CHECK_API_KEY, E2E_CRON_AUTH_TOKEN } from './fixtures/test-env';

const isCI = !!process.env.CI;

// In CI, certs don't exist so Vite falls back to HTTP
// Locally, HTTPS is used for proper service worker and secure cookie testing
const FRONTEND_PROTOCOL = isCI ? 'http' : 'https';

// Project root directory (one level up from e2e/)
const PROJECT_ROOT = resolve(__dirname, '..');

// Get current username for database connection
const currentUser = process.env.USER || process.env.USERNAME || 'postgres';

// Environment variables for backend instances
// NOTE: Use 'your-firebase-app' to match Firebase Auth Emulator project ID
const BACKEND_ENV = {
  DATABASE_URL: `postgresql://${currentUser}@localhost:5432/my_eb_app_e2e`,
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
  FRONTEND_URL: 'http://localhost:5173',
  ALLOWED_ORIGINS: 'http://localhost:4000,https://localhost:4000,http://localhost:5173,https://localhost:5173',
};

export default defineConfig({
  // Test directory
  testDir: './tests',

  // perf-prod specs assert production chunk behavior and only run under
  // playwright.prod.config.ts (vite build + preview); against the dev
  // server they would fail for reasons unrelated to the code under test
  testIgnore: /perf-prod\//,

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

  // Retries - retry once to handle flaky browser interactions
  retries: 1,

  // Workers - use 2 in CI for parallelism (1 is too slow with 80+ tests)
  workers: isCI ? 2 : undefined,

  // Reporter
  reporter: [
    ['html', { outputFolder: 'playwright-report' }],
    ['list'],
    ...(isCI ? [['github' as const]] : []),
  ],

  // Shared settings for all projects
  use: {
    // Base URL for tests (HTTPS locally, HTTP in CI where certs don't exist)
    baseURL: `${FRONTEND_PROTOCOL}://localhost:4000`,

    // Ignore HTTPS errors for self-signed localhost certs
    ignoreHTTPSErrors: true,

    // Trace - only locally (adds overhead in CI)
    trace: isCI ? 'off' : 'on-first-retry',

    // Screenshot on failure
    screenshot: 'only-on-failure',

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

    // Firefox tests (cross-browser)
    {
      name: 'firefox',
      use: {
        ...devices['Desktop Firefox'],
      },
      dependencies: ['setup'],
    },

    // WebKit tests (Safari)
    {
      name: 'webkit',
      use: {
        ...devices['Desktop Safari'],
      },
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

    // Mobile Safari (responsive)
    {
      name: 'mobile-safari',
      use: {
        ...devices['iPhone 12'],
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
    // Backend (single instance for E2E tests - port 3000)
    {
      command: `PORT=3000 ${envToString(BACKEND_ENV)} bun run dev`,
      cwd: resolve(PROJECT_ROOT, 'apps/backend'),
      // /internal/health was removed from the backend in #99 (Dec 2025);
      // Playwright treats 404 as not-ready, so fresh-server boots hung for
      // 60s and failed. /api/health is the real unauthenticated probe.
      url: 'http://localhost:3000/api/health',
      reuseExistingServer: !isCI,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    },

    // Frontend (Vite dev server - HTTPS locally, HTTP in CI)
    // Proxies /api to backend on port 3000 by default
    // Uses --mode e2e to load .env.e2e (connects to Firebase Auth Emulator)
    {
      command: 'bun run dev -- --mode e2e',
      cwd: resolve(PROJECT_ROOT, 'apps/mobile'),
      url: `${FRONTEND_PROTOCOL}://localhost:4000`,
      ignoreHTTPSErrors: true,
      reuseExistingServer: !isCI,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    },
  ],

  // Output directory for test artifacts
  outputDir: 'test-results',

  // Preserve output on failure
  preserveOutput: 'failures-only',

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
