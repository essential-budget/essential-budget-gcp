/**
 * Playwright configuration for PRODUCTION-BUILD perf specs (Phase D items
 * 1 and 7 of the e2e overhaul plan).
 *
 * Bundle-laziness assertions (which chunks load when) are meaningless
 * against the dev server: dev serves unbundled modules. This config builds
 * the app (`vite build --mode e2e`) and serves it with `vite preview`,
 * which inherits the e2e-mode proxy and HTTPS settings, so chunk requests
 * look exactly like production.
 *
 * Run via `bun run test:e2e:perf`. Only `e2e/tests/perf-prod/` specs run
 * here; everything else stays on the dev-server config.
 */

import { defineConfig } from '@playwright/test';
import { E2E_FRONTEND_PORT } from './fixtures/test-env';
import baseConfig from './playwright.config';

const base = baseConfig as NonNullable<Parameters<typeof defineConfig>[0]>;
const baseWebServers = base.webServer as Array<Record<string, unknown>>;

export default defineConfig({
  ...base,

  // The base config ignores perf-prod (those specs are dev-server-hostile);
  // THIS config exists to run them
  testIgnore: [],

  webServer: [
    // Backend: identical to the dev-server config
    baseWebServers[0] as never,

    // Frontend: production build + preview instead of the dev server.
    // reuseExistingServer is OFF: an already-running server on the e2e port
    // would silently invalidate every chunk assertion. Stop it first.
    {
      ...(baseWebServers[1] as object),
      command: `npx vite build --mode e2e && npx vite preview --mode e2e --port ${E2E_FRONTEND_PORT} --strictPort`,
      reuseExistingServer: false,
      timeout: 300000, // the build takes a couple of minutes
    } as never,
  ],

  projects: (base.projects ?? [])
    .filter((p) => ['setup', 'teardown', 'chromium'].includes(p.name ?? ''))
    .map((p) =>
      p.name === 'chromium'
        ? { ...p, testMatch: /perf-prod\/.*\.spec\.ts/ }
        : p,
    ),
});
