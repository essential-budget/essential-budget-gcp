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

const {
  main,
  EXIT_OK,
  EXIT_USAGE,
  EXIT_JOB_FAILED,
  EXIT_DEADLINE,
  DEFAULT_JOB_DEADLINE_MS,
  resolveJobDeadlineMs,
} = await import('../scheduled-job-cli');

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

/**
 * The 2026-08-05 outage: every job hung on an unreachable database and was
 * killed by Cloud Run's 900s task timeout, which reports
 * `exit code: 0, timeout reached`. Exit code ZERO, for five days, on a fleet
 * that ran nothing. These assertions are the regression guard for that.
 */
describe('the job deadline', () => {
  it('abandons a job that never settles, instead of hanging forever', async () => {
    const hangs = mock(() => new Promise<never>(() => {}));
    const hangingDeps = {
      ...deps,
      executeJob: hangs,
      deadlineMs: 5,
    } as unknown as Parameters<typeof main>[1];

    // If the deadline did not fire this test would never finish, which is the
    // production failure reproduced at millisecond scale.
    expect(await main(['plaid-lapsed-reaper'], hangingDeps)).toBe(
      EXIT_DEADLINE,
    );
  });

  it('reports the deadline as its OWN distinct failure, never as success', async () => {
    // The whole point: Cloud Run's timeout kill exits 0. This must not.
    expect(EXIT_DEADLINE).not.toBe(EXIT_OK);
    expect(EXIT_DEADLINE).not.toBe(EXIT_JOB_FAILED);
  });

  it('does not fire for a job that finishes inside its deadline', async () => {
    const quick = { ...deps, deadlineMs: 10_000 } as unknown as Parameters<
      typeof main
    >[1];
    expect(await main(['plaid-lapsed-reaper'], quick)).toBe(EXIT_OK);
  });

  it('leaves the ordinary failure path alone', async () => {
    // A job that throws must still be EXIT_JOB_FAILED, not the deadline code,
    // so the two triage separately.
    const boom = mock(async () => {
      throw new Error('boom');
    });
    const failing = {
      ...deps,
      executeJob: boom,
      deadlineMs: 10_000,
    } as unknown as Parameters<typeof main>[1];
    expect(await main(['plaid-lapsed-reaper'], failing)).toBe(EXIT_JOB_FAILED);
  });

  it('sits inside Cloud Run’s 900s task timeout, with room to report', () => {
    // A deadline at or past the platform timeout would never be reached, and
    // the process would be killed exactly as it was during the outage.
    expect(DEFAULT_JOB_DEADLINE_MS).toBeLessThan(900_000);
    expect(900_000 - DEFAULT_JOB_DEADLINE_MS).toBeGreaterThanOrEqual(30_000);
  });

  it('honours JOB_DEADLINE_MS, and ignores nonsense', () => {
    expect(resolveJobDeadlineMs({ JOB_DEADLINE_MS: '1234' })).toBe(1234);
    expect(resolveJobDeadlineMs({ JOB_DEADLINE_MS: '0' })).toBe(
      DEFAULT_JOB_DEADLINE_MS,
    );
    expect(resolveJobDeadlineMs({ JOB_DEADLINE_MS: '-5' })).toBe(
      DEFAULT_JOB_DEADLINE_MS,
    );
    expect(resolveJobDeadlineMs({ JOB_DEADLINE_MS: 'soon' })).toBe(
      DEFAULT_JOB_DEADLINE_MS,
    );
    expect(resolveJobDeadlineMs({})).toBe(DEFAULT_JOB_DEADLINE_MS);
  });
});
