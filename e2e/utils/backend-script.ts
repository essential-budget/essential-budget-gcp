/**
 * Run a backend script (`apps/backend/src/scripts/*.ts`) from an e2e spec as a
 * `bun` child process, against the e2e database, and hand back its stdout.
 *
 * Two callers share this: `scheduled-jobs.ts` (a Cloud Run Job's entrypoint,
 * where the exit code IS the result) and the R16 staff-routes security spec
 * (`print-staff-routes.ts`, whose last stdout line is the staff router's live
 * route list). The e2e tree cannot import a backend runtime module directly:
 * `middleware/auth` initialises firebase-admin and `db/config` the postgres
 * client at import, so anything that needs one runs in a child process.
 *
 * The environment is passed explicitly rather than inherited, and the values
 * come from `fixtures/test-env.ts`, the one module the playwright config also
 * reads. A script reading an ambient `DATABASE_URL` would quietly operate on
 * the developer's dev database instead of the e2e one.
 */

import { execFile } from 'child_process';
import { promisify } from 'util';
import { resolve } from 'path';
import {
  E2E_DATABASE_URL,
  E2E_CONTRIBUTOR_KEY_SECRET,
  E2E_RECEIPT_STORAGE_DIR,
} from '../fixtures/test-env';

const execFileAsync = promisify(execFile);

export const BACKEND_DIR = resolve(__dirname, '..', '..', 'apps', 'backend');

/** The slice of the backend env a script needs, from the one place that defines it. */
const SCRIPT_ENV: Record<string, string> = {
  DATABASE_URL: E2E_DATABASE_URL,
  REDIS_URL: 'redis://localhost:6379',
  NODE_ENV: 'test',
  FIREBASE_PROJECT_ID: 'your-firebase-app',
  GOOGLE_CLOUD_PROJECT: 'your-firebase-app',
  RECEIPT_CONTRIBUTOR_KEY_SECRET: E2E_CONTRIBUTOR_KEY_SECRET,
  RECEIPT_STORAGE_DIR: E2E_RECEIPT_STORAGE_DIR,
};

/**
 * Run `bun run <script> <args>` in `apps/backend` and resolve with its stdout.
 *
 * THROWS on a non-zero exit, carrying the script's own stdout and stderr under
 * `label`. That is the whole point of surfacing it: a bare `expect(ok)` on a
 * failed child says "expected true, received false" and nothing about why.
 */
export async function runBackendScript(
  script: string,
  args: string[],
  label: string,
): Promise<string> {
  try {
    const { stdout } = await execFileAsync('bun', ['run', script, ...args], {
      cwd: BACKEND_DIR,
      env: { ...process.env, ...SCRIPT_ENV },
      timeout: 120_000,
    });
    return stdout;
  } catch (error) {
    const e = error as { stdout?: string; stderr?: string; message?: string };
    throw new Error(
      `${label} failed.\n` +
        `stdout: ${e.stdout ?? ''}\n` +
        `stderr: ${e.stderr ?? e.message ?? ''}`,
    );
  }
}
