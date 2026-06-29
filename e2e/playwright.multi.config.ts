/**
 * Playwright config for cross-INSTANCE SSE verification (overhaul plan
 * Phase C item 11, second half).
 *
 * The default config boots one backend on :3000. This config adds a
 * SECOND backend process on :3001 sharing the same PostgreSQL database
 * and Redis instance. That is all the cross-instance test needs: a browser
 * client's SSE stream connects (through the Vite proxy) to :3000, while a
 * mutation is issued directly to :3001. If the client receives the update,
 * the Redis backplane fanned the event out across two distinct OS
 * processes - which a single-instance test cannot prove.
 *
 * Deterministic by construction: the publisher (:3001) and the subscriber
 * (:3000) are pinned, so no nginx round-robin or sticky-session control is
 * needed. Run via `bun run test:e2e:multi`. Only e2e/tests/multi/ runs.
 */

import { defineConfig } from '@playwright/test';
import { resolve } from 'path';
import baseConfig from './playwright.config';

const base = baseConfig as NonNullable<Parameters<typeof defineConfig>[0]>;
const baseWebServers = base.webServer as Array<Record<string, unknown>>;
const PROJECT_ROOT = resolve(__dirname, '..');

// Reuse the primary backend's full command, swapping the port to 3001.
// It points at the same DATABASE_URL and REDIS_URL, so the two processes
// share state and the Redis pub/sub backplane.
const primaryBackend = baseWebServers[0];
const secondBackendCommand = (primaryBackend.command as string).replace(
  'PORT=3000',
  'PORT=3001',
);

export default defineConfig({
  ...base,

  webServer: [
    primaryBackend as never,
    {
      command: secondBackendCommand,
      cwd: resolve(PROJECT_ROOT, 'apps/backend'),
      url: 'http://localhost:3001/api/health',
      reuseExistingServer: false,
      timeout: 60000,
      stdout: 'pipe',
      stderr: 'pipe',
    } as never,
    baseWebServers[1] as never, // frontend (proxies /api to :3000)
  ],

  projects: (base.projects ?? [])
    .filter((p) => ['setup', 'teardown', 'chromium'].includes(p.name ?? ''))
    .map((p) =>
      p.name === 'chromium' ? { ...p, testMatch: /multi\/.*\.spec\.ts/ } : p,
    ),

  testIgnore: [],
});
