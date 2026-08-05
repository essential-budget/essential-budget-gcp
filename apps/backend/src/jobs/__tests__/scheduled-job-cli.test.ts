/**
 * The Cloud Run Job entrypoint for scheduled jobs (defect D-022).
 *
 * The exit code is the whole contract with Cloud Run: a non-zero exit is what
 * makes an execution "failed" in the console, in alerting, and to retries.
 * Exiting 0 on a failed run would hide precisely the outage the reaper exists
 * to prevent, which is why every failure path is asserted here.
 */
import { describe, expect, it, mock, beforeEach } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

// Dependencies are INJECTED, never module-mocked: bun's `mock.module` is
// process-global, so mocking `job-runner` here would replace it for every
// later test file in the same run and break them.
const executeJob = mock(
  async (jobName: string, jobFn: () => Promise<Record<string, unknown>>) => ({
    jobId: `${jobName}-1`,
    durationMs: 5,
    result: await jobFn(),
  }),
);

const reaper = mock(async () => ({ adopted: 0, reaped: 2 }));

const { main, EXIT_OK, EXIT_USAGE, EXIT_JOB_FAILED } = await import(
  '../scheduled-job-cli'
);

const deps = {
  executeJob,
  getScheduledJob: (name: string) =>
    name === 'plaid-lapsed-reaper' ? reaper : null,
  jobNames: ['plaid-lapsed-reaper'],
} as unknown as Parameters<typeof main>[1];

beforeEach(() => {
  executeJob.mockClear();
  reaper.mockClear();
});

describe('run-scheduled-job entrypoint', () => {
  it('runs the named job and exits 0', async () => {
    expect(await main(['plaid-lapsed-reaper'], deps)).toBe(EXIT_OK);
    expect(reaper).toHaveBeenCalledTimes(1);
  });

  it('logs the run through executeJob, so it lands in job_execution_log', async () => {
    // The HTTP path and this one must be indistinguishable in the log.
    await main(['plaid-lapsed-reaper'], deps);
    expect(executeJob).toHaveBeenCalledTimes(1);
    expect(executeJob.mock.calls[0][0]).toBe('plaid-lapsed-reaper');
  });

  it('exits non-zero when the job throws', async () => {
    reaper.mockImplementationOnce(() => {
      throw new Error('plaid unreachable');
    });
    expect(await main(['plaid-lapsed-reaper'], deps)).toBe(EXIT_JOB_FAILED);
  });

  it('exits non-zero for an unknown job name', async () => {
    // A typo in the Cloud Run Job's args would otherwise succeed nightly
    // while doing nothing at all.
    expect(await main(['plaid-lapsed-reeper'], deps)).toBe(EXIT_USAGE);
    expect(reaper).not.toHaveBeenCalled();
  });

  it('exits non-zero when no job name is given', async () => {
    expect(await main([], deps)).toBe(EXIT_USAGE);
    expect(reaper).not.toHaveBeenCalled();
  });

  it('never treats a prototype key as a job', async () => {
    expect(await main(['constructor'], deps)).toBe(EXIT_USAGE);
    expect(await main(['toString'], deps)).toBe(EXIT_USAGE);
  });

  it('resolves the REAL dependencies when none are injected', async () => {
    // The default path is what production runs. Exercised with an unknown job
    // name so it stops at the lookup: resolving the real deps loads
    // `job-runner`, and running a real job would need a database.
    expect(await main(['no-such-job'])).toBe(EXIT_USAGE);
  });
});
