// coverage-ignore-file: process shim, no unit-testable logic of its own.
/**
 * Process shim for the scheduled-job Cloud Run Job (D-022).
 *
 *   bun run src/scripts/run-scheduled-job.ts <job-name>
 *
 * All of the logic lives in `jobs/scheduled-job-cli.ts`, which is unit
 * tested. What is left here is the part that cannot run inside a test: read
 * argv, release the database pool, and set the process exit code. Cloud Run
 * treats a non-zero exit as a failed execution, which is what surfaces a
 * failed reaper run instead of hiding it.
 */

import { main } from '../jobs/scheduled-job-cli';

const code = await main(process.argv.slice(2));

// Release the pool explicitly: a Cloud Run Job execution is not finished
// while a handle is open, and a lingering pool would keep the container alive
// until the task timeout.
const { closeConnection } = await import('../db/config');
await closeConnection().catch((error) => {
  console.error('Failed to close the database pool:', error);
});

process.exit(code);
