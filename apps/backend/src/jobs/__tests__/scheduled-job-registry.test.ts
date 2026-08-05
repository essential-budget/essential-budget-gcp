/**
 * The scheduled-job registry (defect D-022).
 *
 * The registry is the single definition each job is reached through, by the
 * Cloud Run Job entrypoint and by the HTTP route. Its NAMES are also
 * infrastructure: they are the `--args` on the Cloud Run Job, the id Cloud
 * Scheduler targets, and the `job_name` written to `job_execution_log`.
 * Renaming one silently breaks the nightly run, so the names are pinned here.
 */
import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const { SCHEDULED_JOBS, SCHEDULED_JOB_NAMES, getScheduledJob } = await import(
  '../scheduled-job-registry'
);

/**
 * The `JOB_TABLE` in `.github/workflows/deploy-backend.yml`, mirrored: every
 * job CI deploys a Cloud Run Job and a Cloud Scheduler trigger for. A rename
 * here without renaming the infrastructure silently breaks that job's run, and
 * nothing else would catch it.
 *
 * A name lands here when its schedule line lands in `JOB_TABLE`, which is one
 * deploy AHEAD of the trigger existing in `your-jobs-project`;
 * cloud-scheduler.md's table is the record of what is actually running.
 *
 * NOTE the scheduler job ids for the delete jobs still carry a `delete-`
 * prefix (`delete-ai-metadata` and friends) from before this registry
 * existed. The names below are the REGISTRY names, which are what the Cloud
 * Run Job `--args` and the `job_name` column use; the cutover renames the
 * triggers to match.
 */
const SCHEDULED_IN_PRODUCTION = [
  'ai-metadata',
  'bill-due-digests',
  'budget-creation-log',
  'cleanup-job-logs',
  'frontend-errors',
  'inactive-account-removal',
  'paddle-reconciliation',
  'plaid-lapsed-reaper',
  'plaid-partition-management',
  'receipt-orphan-sweep',
  'receipt-parse-reaper',
  'receipt-price-contribution',
  'receipt-price-contribution-backstop',
  'receipt-price-rollup',
  'receipt-recap-announce',
  'revoked-resources',
  'stats-aggregates',
  'stats-daily',
  'stats-hourly',
  'stats-monthly',
  'stats-weekly',
  'storage-deletion-drain',
  'sync-google-fonts',
  'transaction-hashes',
  'zip-code-sync',
];

/**
 * Registered on purpose with NO trigger. Empty today: the last entry,
 * `inactive-account-removal`, moved into the list above on 2026-08-01 when the
 * owner directed that its schedule line land in `JOB_TABLE` (D-023, which
 * closes once the deploy is verified). Kept as the declared escape hatch, so a
 * job that is deliberately registered ahead of its trigger is recorded here
 * rather than weakening the orphan check below.
 */
const REGISTERED_BUT_UNSCHEDULED: string[] = [];

describe('coverage of the production schedule', () => {
  it('registers every job Cloud Scheduler triggers', () => {
    const missing = SCHEDULED_IN_PRODUCTION.filter(
      (name) => !SCHEDULED_JOB_NAMES.includes(name),
    );
    expect(missing).toEqual([]);
  });

  it('registers nothing that is not scheduled', () => {
    // An entry with no trigger is dead weight that reads as covered.
    const orphans = SCHEDULED_JOB_NAMES.filter(
      (name) =>
        !SCHEDULED_IN_PRODUCTION.includes(name) &&
        !REGISTERED_BUT_UNSCHEDULED.includes(name),
    );
    expect(orphans).toEqual([]);
  });

  it('every registered name resolves to a callable', () => {
    for (const name of SCHEDULED_JOB_NAMES) {
      expect(typeof SCHEDULED_JOBS[name]).toBe('function');
    }
  });
});

describe('SCHEDULED_JOBS', () => {
  it('registers the Plaid lapsed reaper under its infrastructure name', () => {
    // This exact string is the Cloud Run Job argument and the Cloud Scheduler
    // job id. Changing it requires changing the infrastructure with it.
    expect(SCHEDULED_JOB_NAMES).toContain('plaid-lapsed-reaper');
    expect(typeof SCHEDULED_JOBS['plaid-lapsed-reaper']).toBe('function');
  });

  it('exposes names sorted, with no duplicates', () => {
    expect(SCHEDULED_JOB_NAMES).toEqual([...SCHEDULED_JOB_NAMES].sort());
    expect(new Set(SCHEDULED_JOB_NAMES).size).toBe(SCHEDULED_JOB_NAMES.length);
  });

  it('every registered name resolves to its function', () => {
    for (const name of SCHEDULED_JOB_NAMES) {
      expect(getScheduledJob(name)).toBe(SCHEDULED_JOBS[name]);
    }
  });
});

describe('getScheduledJob', () => {
  it('returns null for an unknown name instead of throwing', () => {
    // The caller reports the valid names; a throw here would surface as an
    // opaque crash in a Cloud Run execution.
    expect(getScheduledJob('nope')).toBeNull();
  });

  it('does not resolve prototype keys to something callable', () => {
    expect(getScheduledJob('constructor')).toBeNull();
    expect(getScheduledJob('toString')).toBeNull();
    expect(getScheduledJob('__proto__')).toBeNull();
  });
});
