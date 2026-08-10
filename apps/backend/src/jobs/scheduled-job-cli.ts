/**
 * Entrypoint for a scheduled job that runs as its own Cloud Run Job execution,
 * with no HTTP trigger and no dependency on the API service (D-022).
 *
 *   bun run src/scripts/run-scheduled-job.ts <job-name>
 *
 * Cloud Scheduler starts the Cloud Run Job directly through the Cloud Run
 * Admin API; this process does the work and exits. Compare the HTTP path in
 * `routes/cron-jobs.ts`, where a job's execution depends on the API being
 * reachable and finishing inside the scheduler's attempt deadline.
 *
 * The exit code is the contract. Cloud Run treats a non-zero exit as a failed
 * execution, which is what surfaces the failure in the console, in alerting,
 * and to any configured retries. Reporting success on a failed job would
 * hide exactly the outage this job exists to prevent, so every failure path
 * below exits non-zero.
 *
 * Work and logging are shared with the HTTP path: the job function comes from
 * `SCHEDULED_JOBS`, and `executeJob` writes the same `job_execution_log` rows,
 * so a run started here is indistinguishable from one started over HTTP when
 * you are reading the log.
 */

// Type-only, plus the dependency-free registry. Nothing here opens a database
// pool or touches global state at import: `db/config` builds a postgres client
// the moment it is imported, so pulling it in eagerly made merely IMPORTING
// this module a side effect, which leaked into unrelated test files.
// `job-runner` and `db/config` are loaded lazily, at the point they are used.
import type { executeJob as ExecuteJob } from '../utils/job-runner';
import { SCHEDULED_JOB_NAMES, getScheduledJob } from './scheduled-job-registry';

/** Exit codes, distinguished so a failed run can be triaged from the code. */
export const EXIT_OK = 0;
export const EXIT_USAGE = 2;
export const EXIT_JOB_FAILED = 1;
/** The job overran its own deadline. Distinct so it triages differently. */
export const EXIT_DEADLINE = 3;

/**
 * How long a job may run before THIS process gives up on it, rather than
 * waiting to be killed by Cloud Run's task timeout.
 *
 * The task timeout is 900s. Being killed by it produces
 * `exit code: 0 and message: The configured timeout was reached`, which names
 * the symptom, hides the cause, and reports SUCCESS as the exit code. During
 * the 2026-08-05 outage every job in the fleet died that way for five days
 * (docs/production-incidents/2026-08-10-scheduled-jobs-total-outage.md).
 *
 * A shorter internal deadline means the process reports its OWN failure, with
 * the job name and the elapsed time, and exits non-zero. The 60s of headroom
 * is for that reporting to happen before the platform intervenes.
 *
 * Why a deadline is needed at all when the pool already sets
 * `connect_timeout: 60`: the database is reached over a unix socket to the
 * Cloud SQL Auth proxy. When the proxy cannot reach the instance, the SOCKET
 * still connects, so the connect timeout never fires and the client waits on a
 * wire that will never answer. A connect timeout cannot see that; only a
 * wall-clock deadline can.
 */
export const DEFAULT_JOB_DEADLINE_MS = 840_000;

/** Resolved from `JOB_DEADLINE_MS` when set to a positive number. */
export function resolveJobDeadlineMs(
  env: Record<string, string | undefined> = process.env,
): number {
  const parsed = Number(env.JOB_DEADLINE_MS);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_JOB_DEADLINE_MS;
}

/** Race marker. A unique object, so no job result can be mistaken for it. */
const DEADLINE_REACHED = Symbol('job-deadline-reached');

/**
 * Dependencies, injectable for tests. They are parameters rather than module
 * mocks on purpose: bun's `mock.module` is process-global, so mocking
 * `job-runner` here would replace it for every later test file in the same
 * run. `plaid-lapsed-reaper.job.ts` carries the same note for the same reason.
 */
export interface RunScheduledJobDeps {
  executeJob: typeof ExecuteJob;
  getScheduledJob: typeof getScheduledJob;
  jobNames: string[];
  /** Overrides the wall-clock deadline; tests pass a few milliseconds. */
  deadlineMs?: number;
}

/** The real dependencies, loaded only when none were injected. */
async function resolveDeps(
  deps?: RunScheduledJobDeps,
): Promise<RunScheduledJobDeps> {
  if (deps) return deps;
  const { executeJob } = await import('../utils/job-runner');
  return { executeJob, getScheduledJob, jobNames: SCHEDULED_JOB_NAMES };
}

export async function main(
  argv: string[],
  injected?: RunScheduledJobDeps,
): Promise<number> {
  const deps = await resolveDeps(injected);
  const jobName = argv[0];

  if (!jobName) {
    console.error(
      `Usage: bun run src/scripts/run-scheduled-job.ts <job-name>\n` +
        `Known jobs: ${deps.jobNames.join(', ')}`,
    );
    return EXIT_USAGE;
  }

  const job = deps.getScheduledJob(jobName);
  if (!job) {
    // A typo in the Cloud Run Job's args would otherwise "succeed" nightly
    // while doing nothing at all.
    console.error(
      `Unknown scheduled job: ${jobName}\n` +
        `Known jobs: ${deps.jobNames.join(', ')}`,
    );
    return EXIT_USAGE;
  }

  const deadlineMs = deps.deadlineMs ?? resolveJobDeadlineMs();
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const startedAt = Date.now();

  try {
    // The deadline is reported by THIS process, deliberately without touching
    // the database: the failure it exists to catch is the database being
    // unreachable, so a deadline that tried to record itself in
    // job_execution_log would hang in exactly the case it is meant to report.
    const outcome = await Promise.race([
      deps.executeJob(jobName, job),
      new Promise<typeof DEADLINE_REACHED>((resolve) => {
        deadlineTimer = setTimeout(() => resolve(DEADLINE_REACHED), deadlineMs);
      }),
    ]);

    if (outcome === DEADLINE_REACHED) {
      console.error(
        `[${jobName}] exceeded its ${deadlineMs}ms deadline after ` +
          `${Date.now() - startedAt}ms and was abandoned by the runner. ` +
          `The job may be blocked on an unreachable dependency; a socket that ` +
          `connects and never answers cannot be caught by a connect timeout.`,
      );
      return EXIT_DEADLINE;
    }

    const { jobId, durationMs, result } = outcome;
    console.log(
      `[${jobName}] ${jobId} finished in ${durationMs}ms: ${JSON.stringify(result)}`,
    );
    return EXIT_OK;
  } catch (error) {
    // executeJob has already written the failure to job_execution_log and
    // logged it; the non-zero exit is what makes Cloud Run call the execution
    // failed rather than complete.
    console.error(`[${jobName}] failed:`, error);
    return EXIT_JOB_FAILED;
  } finally {
    // Without this a short-lived test process would idle until the timer
    // fired, and a fast job would hold an unnecessary handle.
    if (deadlineTimer) clearTimeout(deadlineTimer);
  }
}
