/**
 * The scheduled jobs that run inline SQL or reshape a collaborator's result
 * (defect D-029).
 *
 * These do not delete anything, so a mistake here is not destructive. It is
 * still silent: every one of them writes its return value straight into
 * `job_execution_log`, which is the only record that the nightly run did
 * anything at all. A field renamed, a window shifted by an hour, or a count
 * summed from the wrong parts produces a perfectly healthy-looking log row.
 *
 * Collaborators arrive through each definition's `deps` argument, never
 * `mock.module` (process-global, leaks into every later file in the run).
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import { createFakeSql, fixedNow, FIXED_NOW } from './helpers/fake-sql';

const {
  runStatsHourly,
  runStatsDaily,
  runStatsWeekly,
  runStatsMonthly,
  runSyncGoogleFonts,
  runPaddleReconciliationJob,
} = await import('../cron-job-definitions');

const { SCHEDULED_JOBS } = await import('../scheduled-job-registry');

/** The window stats-hourly reads errors for, given FIXED_NOW of 12:00. */
const WINDOW_START = new Date('2026-08-01T10:00:00.000Z');
const WINDOW_END = new Date('2026-08-01T11:00:00.000Z');

describe('stats-hourly', () => {
  function hourlyDeps(overrides: { errorCount?: number } = {}) {
    const { sql, calls } = createFakeSql();
    const errorWindows: Date[][] = [];
    return {
      calls,
      errorWindows,
      deps: {
        sql,
        now: fixedNow(),
        statsAggregationService: {
          aggregateHourly: async () => ({ metrics: 12, auditLogsDeleted: 34 }),
        },
        gcloudLogsService: {
          aggregateErrorCounts: async (startTime: Date, endTime: Date) => {
            errorWindows.push([startTime, endTime]);
            return { count: overrides.errorCount ?? 5 };
          },
        },
      },
    };
  }

  it('reports the aggregation, the error count and the audit rows it cleaned', async () => {
    const { deps } = hourlyDeps();

    expect(await runStatsHourly(deps)).toEqual({
      metricsAggregated: 12,
      errorsAggregated: 5,
      auditLogsDeleted: 34,
    });
  });

  // The window is the hour BEFORE the last one, not the last one. Cloud
  // Logging entries arrive late, so reading [now-1h, now] would undercount
  // errors that had not landed yet and record the undercount permanently.
  it('reads the hour before last, not the hour just gone', async () => {
    const { deps, errorWindows } = hourlyDeps();

    await runStatsHourly(deps);

    expect(errorWindows).toEqual([[WINDOW_START, WINDOW_END]]);
  });

  it('stamps the row with the start of the window it counted, not the time it ran', async () => {
    const { deps, calls } = hourlyDeps({ errorCount: 7 });

    await runStatsHourly(deps);

    expect(calls).toHaveLength(1);
    expect(calls[0].text).toContain('INSERT INTO stats_aggregates');
    expect(calls[0].values[0]).toBe(WINDOW_START.toISOString());
  });

  // Cloud Run Jobs retry a failed execution, and the scheduler can fire a
  // catch-up run. Without the upsert a second pass over the same hour would
  // either duplicate the row or fail on the unique constraint.
  it('upserts, so a retried execution cannot double-count an hour', async () => {
    const { deps, calls } = hourlyDeps({ errorCount: 7 });

    await runStatsHourly(deps);

    expect(calls[0].text).toContain(
      'ON CONFLICT (period_type, period_start, metric_type) DO UPDATE SET',
    );
    // The count is bound twice: once for the insert, once for the update.
    expect(calls[0].values).toEqual([WINDOW_START.toISOString(), 7, 7]);
  });

  it('does not mutate the clock it was handed', async () => {
    const shared = new Date(FIXED_NOW);
    const { deps } = hourlyDeps();

    await runStatsHourly({ ...deps, now: () => shared });

    expect(shared).toEqual(FIXED_NOW);
  });
});

/**
 * Each tier rolls up the tier below it and deletes what it consumed, so the
 * field naming is not cosmetic: `hourlyRecordsCleaned` on the DAILY job is the
 * count of hourly rows it collapsed. Copying one of these blocks and leaving
 * the wrong tier in the field name is the obvious mistake, and it would make
 * the log claim a tier was cleaned that never was.
 */
describe('stats rollup tiers', () => {
  it('daily reports the hourly records it collapsed', async () => {
    const result = await runStatsDaily({
      statsAggregationService: {
        aggregateDaily: async () => ({ metrics: 3, cleanedUp: 48 }),
      },
    });

    expect(result).toEqual({ metricsAggregated: 3, hourlyRecordsCleaned: 48 });
  });

  it('weekly reports the daily records it collapsed', async () => {
    const result = await runStatsWeekly({
      statsAggregationService: {
        aggregateWeekly: async () => ({ metrics: 2, cleanedUp: 7 }),
      },
    });

    expect(result).toEqual({ metricsAggregated: 2, dailyRecordsCleaned: 7 });
  });

  it('monthly reports the weekly records it collapsed', async () => {
    const result = await runStatsMonthly({
      statsAggregationService: {
        aggregateMonthly: async () => ({ metrics: 1, cleanedUp: 4 }),
      },
    });

    expect(result).toEqual({ metricsAggregated: 1, weeklyRecordsCleaned: 4 });
  });
});

describe('sync-google-fonts', () => {
  const originalApiKey = process.env.GOOGLE_FONTS_API_KEY;

  beforeEach(() => {
    process.env.GOOGLE_FONTS_API_KEY = 'test-fonts-key';
  });

  afterEach(() => {
    if (originalApiKey === undefined) {
      delete process.env.GOOGLE_FONTS_API_KEY;
    } else {
      process.env.GOOGLE_FONTS_API_KEY = originalApiKey;
    }
  });

  it('passes the configured key through to the sync', async () => {
    const keysUsed: string[] = [];

    const result = await runSyncGoogleFonts({
      createGoogleFontsRepository: () => ({
        syncFromGoogleApi: async (apiKey: string) => {
          keysUsed.push(apiKey);
          return 1462;
        },
      }),
    });

    expect(keysUsed).toEqual(['test-fonts-key']);
    expect(result).toEqual({ fontsCached: 1462 });
  });

  // Failing loudly matters: the job would otherwise call the Google API with
  // an undefined key, and a rejected sync recorded as a succeeded execution
  // leaves the cached catalogue silently stale.
  it('fails the execution when the key is not configured', async () => {
    delete process.env.GOOGLE_FONTS_API_KEY;
    let repositoryCreated = false;

    await expect(
      runSyncGoogleFonts({
        createGoogleFontsRepository: () => {
          repositoryCreated = true;
          return { syncFromGoogleApi: async () => 0 };
        },
      }),
    ).rejects.toThrow('GOOGLE_FONTS_API_KEY not configured');

    expect(repositoryCreated).toBe(false);
  });

  it('fails the execution when the key is set to an empty string', async () => {
    process.env.GOOGLE_FONTS_API_KEY = '';

    await expect(
      runSyncGoogleFonts({
        createGoogleFontsRepository: () => ({
          syncFromGoogleApi: async () => 0,
        }),
      }),
    ).rejects.toThrow('GOOGLE_FONTS_API_KEY not configured');
  });
});

describe('paddle-reconciliation', () => {
  const reconciliation = (
    overrides: Partial<{
      processed: number;
      skipped: number;
      failed: number;
      errors: string[];
      subscriptionsChecked: number;
      subscriptionsConverged: number;
      subscriptionsFailed: number;
    }> = {},
  ) => ({
    runPaddleReconciliation: async () => ({
      processed: 4,
      skipped: 2,
      failed: 1,
      errors: [] as string[],
      subscriptionsChecked: 10,
      subscriptionsConverged: 1,
      subscriptionsFailed: 0,
      ...overrides,
    }),
  });

  it('reports transactionsFound as every transaction it looked at', async () => {
    const result = await runPaddleReconciliationJob(reconciliation());

    // 4 processed + 2 skipped + 1 failed. Reporting only the processed ones
    // would make a run that skipped everything look like a quiet night.
    expect(result).toEqual({
      transactionsFound: 7,
      transactionsProcessed: 4,
      transactionsSkipped: 2,
      transactionsFailed: 1,
      subscriptionsChecked: 10,
      subscriptionsConverged: 1,
      subscriptionsFailed: 0,
      errors: undefined,
    });
  });

  it('reports the subscription recovery leg separately (D-059)', async () => {
    // A repaired cancellation is a different event from a replayed purchase,
    // and job_execution_log is where that difference is read back.
    const result = await runPaddleReconciliationJob(
      reconciliation({
        subscriptionsChecked: 100,
        subscriptionsConverged: 3,
        subscriptionsFailed: 2,
      }),
    );

    expect(result).toMatchObject({
      subscriptionsChecked: 100,
      subscriptionsConverged: 3,
      subscriptionsFailed: 2,
    });
  });

  it('omits errors entirely on a clean run', async () => {
    const result = await runPaddleReconciliationJob(reconciliation());

    expect(result.errors).toBeUndefined();
  });

  it('records the errors when there are any', async () => {
    const result = await runPaddleReconciliationJob(
      reconciliation({ errors: ['txn_1 mismatch', 'txn_2 missing price'] }),
    );

    expect(result.errors).toEqual(['txn_1 mismatch', 'txn_2 missing price']);
  });

  it('counts zero of everything without inventing a transaction', async () => {
    const result = await runPaddleReconciliationJob(
      reconciliation({ processed: 0, skipped: 0, failed: 0 }),
    );

    expect(result.transactionsFound).toBe(0);
  });
});

// The default wiring (`REAL_DEPS`) is asserted once for the whole file, in
// cron-job-definitions.deleting.test.ts.

describe('registry wiring', () => {
  it.each([
    ['stats-hourly', runStatsHourly],
    ['stats-daily', runStatsDaily],
    ['stats-weekly', runStatsWeekly],
    ['stats-monthly', runStatsMonthly],
    ['sync-google-fonts', runSyncGoogleFonts],
    ['paddle-reconciliation', runPaddleReconciliationJob],
  ])('%s runs the definition tested here', (name, definition) => {
    expect(SCHEDULED_JOBS[name as string]).toBe(definition);
  });
});
