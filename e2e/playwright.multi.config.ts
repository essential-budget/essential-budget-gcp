/**
 * Playwright config for cross-INSTANCE SSE verification (overhaul plan
 * Phase C item 11, second half).
 *
 * The default config boots one backend on E2E_BACKEND_PORT (3100). This config
 * adds a SECOND backend process on the port above it, sharing the same
 * PostgreSQL database and Redis instance. That is all the cross-instance test
 * needs: a browser client's SSE stream connects (through the Vite proxy) to the
 * primary, while a mutation is issued directly to the second. If the client
 * receives the update, the Redis backplane fanned the event out across two
 * distinct OS processes - which a single-instance test cannot prove.
 *
 * Deterministic by construction: the publisher (second) and the subscriber
 * (primary) are pinned, so no nginx round-robin or sticky-session control is
 * needed. Run via `bun run test:e2e:multi`. Only e2e/tests/multi/ runs.
 */

import { defineConfig } from '@playwright/test';
import { resolve } from 'path';
import baseConfig from './playwright.config';
import { E2E_BACKEND_PORT } from './fixtures/test-env';

const base = baseConfig as NonNullable<Parameters<typeof defineConfig>[0]>;
const baseWebServers = base.webServer as Array<Record<string, unknown>>;
const PROJECT_ROOT = resolve(__dirname, '..');

// The second instance sits one port above the primary, so the pair moves
// together if E2E_BACKEND_PORT ever changes again.
const SECOND_BACKEND_PORT = String(Number(E2E_BACKEND_PORT) + 1);

// Reuse the primary backend's full command, swapping only the port. It points
// at the same DATABASE_URL and REDIS_URL, so the two processes share state and
// the Redis pub/sub backplane.
const primaryBackend = baseWebServers[0];
const primaryCommand = primaryBackend.command as string;
const secondBackendCommand = primaryCommand.replace(
  `PORT=${E2E_BACKEND_PORT}`,
  `PORT=${SECOND_BACKEND_PORT}`,
);

// A silent no-op replace would boot TWO servers on the same port, and the test
// would then "prove" cross-instance fan-out using one process. Fail loudly.
if (secondBackendCommand === primaryCommand) {
  throw new Error(
    `Could not swap PORT=${E2E_BACKEND_PORT} in the primary backend command; ` +
      'the multi-instance test would run both servers on one port and prove nothing.',
  );
}

export default defineConfig({
  ...base,

  webServer: [
    primaryBackend as never,
    {
      command: secondBackendCommand,
      cwd: resolve(PROJECT_ROOT, 'apps/backend'),
      url: `http://localhost:${SECOND_BACKEND_PORT}/api/health`,
      reuseExistingServer: false,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    } as never,
    baseWebServers[1] as never, // frontend (proxies /api to the primary)
  ],

  projects: (base.projects ?? [])
    .filter((p) => ['setup', 'teardown', 'chromium'].includes(p.name ?? ''))
    .map((p) =>
      p.name === 'chromium' ? { ...p, testMatch: /multi\/.*\.spec\.ts/ } : p,
    ),

  testIgnore: [],
});
