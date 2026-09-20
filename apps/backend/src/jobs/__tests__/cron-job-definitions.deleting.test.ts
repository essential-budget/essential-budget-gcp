/**
 * The eight scheduled jobs that DELETE rows (defect D-029).
 *
 * These run unattended every night against production. A change to one of
 * their predicates does not fail anything, does not raise an error, and does
 * not show up in `job_execution_log` as anything but a different number: it
 * just removes rows that should have been kept, permanently, once per night
 * until somebody notices. That is why this file comes first and why it
 * asserts the WHERE clause and the bound cutoff, not merely that a query ran.
 *
 * Collaborators arrive through each definition's `deps` argument. Deliberately
 * NOT `mock.module`: Bun's module mocks are process-global and would replace
 * `db/config` for every file loaded after this one in the run.
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

import {
  createFakeSql,
  fixedNow,
  FIXED_NOW,
  type RecordedQuery,
} from './helpers/fake-sql';

const {
  runRevokedResources,
  runTransactionHashes,
  runAiMetadata,
  runFrontendErrors,
  runStatsAggregates,
  runBudgetCreationLog,
  runStorageDeletionDrain,
  runCleanupJobLogs,
  REAL_DEPS,
} = await import('../cron-job-definitions');

const { SCHEDULED_JOBS } = await import('../scheduled-job-registry');

/** 30 days before the fixed clock, which is what a 30-day cutoff must equal. */
const THIRTY_DAYS_BEFORE_FIXED_NOW = new Date('2026-07-02T12:00:00.000Z');

/** The single query a job ran, failing loudly if it ran a different number. */
function onlyQuery(calls: RecordedQuery[]): RecordedQuery {
  expect(calls).toHaveLength(1);
  return calls[0];
}

describe('revoked-resources', () => {
  it('deletes revoked themes and icon sets that have been unreferenced for 30 days', async () => {
    const { sql, calls } = createFakeSql([
      [{ id: 't1', name: 'Theme One', user_id: 'u1' }],
      [
        { id: 'i1', name: 'Icons One', creator_id: 'u2' },
        { id: 'i2', name: 'Icons Two', creator_id: 'u3' },
      ],
    ]);

    const result = await runRevokedResources({ sql, now: fixedNow() });

    expect(calls).toHaveLength(2);
    expect(calls[0].text).toContain('DELETE FROM user_themes');
    expect(calls[1].text).toContain('DELETE FROM icon_sets');
    expect(result).toEqual({
      themesDeleted: 1,
      iconSetsDeleted: 2,
      cutoffDate: THIRTY_DAYS_BEFORE_FIXED_NOW.toISOString(),
    });
  });

  // Each clause below is the only thing standing between this job and a
  // category of row it must never touch. Dropping any one of them is a silent
  // widening, so they are pinned individually rather than as one query string.
  it.each([
    ['still-live resources', 'is_revoked = TRUE'],
    ['published resources someone else may be using', 'is_public = FALSE'],
    ['resources still referenced', 'unreferenced_at IS NOT NULL'],
    ['resources inside the 30-day grace window', 'unreferenced_at < ?'],
  ])('never deletes %s', async (_case, clause) => {
    const { sql, calls } = createFakeSql([[], []]);

    await runRevokedResources({ sql, now: fixedNow() });

    for (const call of calls) {
      expect(call.text).toContain(clause);
    }
  });

  it('binds the cutoff 30 days back, identically for both tables', async () => {
    const { sql, calls } = createFakeSql([[], []]);

    await runRevokedResources({ sql, now: fixedNow() });

    expect(calls[0].values).toEqual([THIRTY_DAYS_BEFORE_FIXED_NOW]);
    expect(calls[1].values).toEqual([THIRTY_DAYS_BEFORE_FIXED_NOW]);
  });

  it('does not mutate the clock it was handed', async () => {
    const shared = new Date(FIXED_NOW);
    const { sql } = createFakeSql([[], []]);

    await runRevokedResources({ sql, now: () => shared });

    expect(shared).toEqual(FIXED_NOW);
  });

  it('reports zero without claiming a cutoff it did not use', async () => {
    const { sql } = createFakeSql([[], []]);

    const result = await runRevokedResources({ sql, now: fixedNow() });

    expect(result).toEqual({
      themesDeleted: 0,
      iconSetsDeleted: 0,
      cutoffDate: THIRTY_DAYS_BEFORE_FIXED_NOW.toISOString(),
    });
  });
});

describe('transaction-hashes', () => {
  it('asks for the 90-day retention window explicitly', async () => {
    const { sql, calls } = createFakeSql([
      [{ fn_cleanup_old_transaction_hashes: 7 }],
    ]);

    await runTransactionHashes({ sql });

    // The argument is the retention period. The function defaults to 90, but
    // the job passing it means a change to the default cannot move the window
    // underneath this job without the number here changing too.
    expect(onlyQuery(calls).text).toBe(
      'SELECT fn_cleanup_old_transaction_hashes(90)',
    );
  });

  it('records the row count the cleanup function reports', async () => {
    const { sql } = createFakeSql([[{ fn_cleanup_old_transaction_hashes: 7 }]]);

    expect(await runTransactionHashes({ sql })).toEqual({ recordsDeleted: 7 });
  });
});

describe('ai-metadata', () => {
  it('snapshots unit economics then deletes ai_usage rows older than 30 days', async () => {
    const { sql, calls } = createFakeSql([
      [{ ai_months_upserted: 4, plaid_accounts_upserted: 2 }],
      [{ id: 'a1' }, { id: 'a2' }],
    ]);

    const result = await runAiMetadata({ sql, now: fixedNow() });

    expect(calls).toHaveLength(2);
    expect(calls[0].text).toContain('fn_snapshot_unit_economics()');
    expect(calls[1].text).toContain('DELETE FROM ai_usage');
    expect(calls[1].text).toContain('WHERE created_at < ?');
    expect(calls[1].values).toEqual([THIRTY_DAYS_BEFORE_FIXED_NOW]);
    expect(result).toEqual({
      recordsDeleted: 2,
      cutoffDate: THIRTY_DAYS_BEFORE_FIXED_NOW.toISOString(),
      aiMonthsUpserted: 4,
      plaidAccountsUpserted: 2,
    });
  });

  it('counts the returned rows, so the log cannot report a deletion that did not happen', async () => {
    const { sql } = createFakeSql([
      [{ ai_months_upserted: 0, plaid_accounts_upserted: 0 }],
      [],
    ]);

    const result = await runAiMetadata({ sql, now: fixedNow() });

    expect(result.recordsDeleted).toBe(0);
  });

  it('does not mutate the clock it was handed', async () => {
    const shared = new Date(FIXED_NOW);
    const { sql } = createFakeSql([
      [{ ai_months_upserted: 0, plaid_accounts_upserted: 0 }],
      [],
    ]);

    await runAiMetadata({ sql, now: () => shared });

    expect(shared).toEqual(FIXED_NOW);
  });
});

describe('frontend-errors', () => {
  it('delegates the retention window to the cleanup function', async () => {
    const { sql, calls } = createFakeSql([
      [{ fn_cleanup_old_frontend_errors: 12 }],
    ]);

    const result = await runFrontendErrors({ sql });

    expect(onlyQuery(calls).text).toBe(
      'SELECT fn_cleanup_old_frontend_errors()',
    );
    expect(result).toEqual({ recordsDeleted: 12 });
  });
});

describe('stats-aggregates', () => {
  it('reports each tier of aggregate it cleaned up', async () => {
    const { sql, calls } = createFakeSql([
      [{ hourly_deleted: 10, daily_deleted: 4, weekly_deleted: 1 }],
    ]);

    const result = await runStatsAggregates({ sql });

    expect(onlyQuery(calls).text).toBe(
      'SELECT * FROM fn_cleanup_old_stats_aggregates()',
    );
    expect(result).toEqual({
      hourlyDeleted: 10,
      dailyDeleted: 4,
      weeklyDeleted: 1,
    });
  });

  // fn_cleanup_old_stats_aggregates RETURNS TABLE(... bigint), and the driver
  // hands bigint back as a string. Without the Number() coercion the job would
  // write "10" into job_execution_log instead of 10, and every consumer that
  // sums or compares those counts would be silently wrong.
  it('coerces the bigint counts the driver returns as strings', async () => {
    const { sql } = createFakeSql([
      [{ hourly_deleted: '10', daily_deleted: '4', weekly_deleted: '1' }],
    ]);

    const result = await runStatsAggregates({ sql });

    expect(result).toEqual({
      hourlyDeleted: 10,
      dailyDeleted: 4,
      weeklyDeleted: 1,
    });
    for (const value of Object.values(result)) {
      expect(typeof value).toBe('number');
    }
  });
});

describe('budget-creation-log', () => {
  it('renames the cleanup count to the field job_execution_log records', async () => {
    let called = 0;

    const result = await runBudgetCreationLog({
      runBudgetCreationLogCleanup: async () => {
        called += 1;
        return { deletedCount: 31 };
      },
    });

    expect(called).toBe(1);
    expect(result).toEqual({ recordsDeleted: 31 });
  });

  it('propagates a cleanup failure so the execution is marked failed', async () => {
    const boom = new Error('deadlock detected');

    await expect(
      runBudgetCreationLog({
        runBudgetCreationLogCleanup: async () => {
          throw boom;
        },
      }),
    ).rejects.toThrow('deadlock detected');
  });
});

describe('storage-deletion-drain', () => {
  const drainResult = {
    processed: 9,
    deleted: 7,
    failed: 1,
    poisoned: 1,
    hasMore: true,
  };

  it('records every counter the drain reports', async () => {
    let called = 0;

    const result = await runStorageDeletionDrain({
      runStorageDeletionDrain: async () => {
        called += 1;
        return drainResult;
      },
    });

    expect(called).toBe(1);
    expect(result).toEqual(drainResult);
  });

  // The definition lists its fields rather than spreading the drain's result,
  // so a new internal counter cannot start appearing in job_execution_log.
  it('records exactly those counters and no others', async () => {
    const result = await runStorageDeletionDrain({
      runStorageDeletionDrain: async () => ({
        ...drainResult,
        internalCursor: 'should-not-be-logged',
      }),
    });

    expect(Object.keys(result).sort()).toEqual([
      'deleted',
      'failed',
      'hasMore',
      'poisoned',
      'processed',
    ]);
  });

  it('propagates a drain failure so the execution is marked failed', async () => {
    await expect(
      runStorageDeletionDrain({
        runStorageDeletionDrain: async () => {
          throw new Error('storage unavailable');
        },
      }),
    ).rejects.toThrow('storage unavailable');
  });
});

describe('cleanup-job-logs', () => {
  it('keeps succeeded logs 90 days and failed logs 180', async () => {
    const retentionArgs: number[][] = [];

    const result = await runCleanupJobLogs({
      createJobExecutionRepository: () => ({
        cleanup: async (succeeded, failed) => {
          retentionArgs.push([succeeded, failed]);
          return { succeededDeleted: 120, failedDeleted: 3 };
        },
      }),
    });

    // Failed logs outlive succeeded ones on purpose: they are the record used
    // to investigate a job that broke, and 90 days is not long enough to spot
    // a job that only fails seasonally.
    expect(retentionArgs).toEqual([[90, 180]]);
    expect(result).toEqual({
      succeededLogsDeleted: 120,
      failedLogsDeleted: 3,
    });
  });
});

/**
 * Every job suite injects a stub, so `REAL_DEPS` is the one piece of wiring no
 * job test exercises, and it is the only wiring production uses. Tested once,
 * here, for the whole file.
 *
 * These assert presence and kind, NOT identity against a freshly imported
 * module. An earlier draft compared `REAL_DEPS.sql` to
 * `(await import('../../db/config')).sql` and failed intermittently depending
 * on test-file order: `plaid-lapsed-reaper.job.test.ts` calls
 * `mock.module('../../db/config', ...)`, which is process-global, so whether
 * that import returns the real client or the mock depends on which file ran
 * first. Identity was the wrong instrument anyway. TypeScript already pins
 * WHICH function each entry holds (the deps interfaces are typed with
 * `typeof`), so the only failure left to catch at runtime is an entry that is
 * missing or undefined, which is what these check.
 */
describe('default collaborators', () => {
  it('wires every collaborator the definitions rely on, and nothing else', () => {
    expect(Object.keys(REAL_DEPS).sort()).toEqual([
      'createGoogleFontsRepository',
      'createJobExecutionRepository',
      'gcloudLogsService',
      'now',
      'runBillDueDigestJob',
      'runBudgetCreationLogCleanup',
      'runPaddleReconciliation',
      'runReceiptContributionJob',
      'runReceiptRecapAnnounceJob',
      'runReceiptRollupJob',
      'runZipCodeSyncJob',
      'sql',
      'statsAggregationService',
    ]);
  });

  it.each([
    'sql',
    'now',
    'createJobExecutionRepository',
    'runBudgetCreationLogCleanup',
    'createGoogleFontsRepository',
    'runPaddleReconciliation',
    'runBillDueDigestJob',
    'runReceiptRecapAnnounceJob',
    'runReceiptContributionJob',
    'runReceiptRollupJob',
    'runZipCodeSyncJob',
  ])('resolves %s to something callable', (key) => {
    expect(typeof (REAL_DEPS as Record<string, unknown>)[key]).toBe('function');
  });

  it('resolves the aggregation service to the methods the stats jobs call', () => {
    expect(typeof REAL_DEPS.statsAggregationService.aggregateHourly).toBe(
      'function',
    );
    expect(typeof REAL_DEPS.statsAggregationService.aggregateDaily).toBe(
      'function',
    );
    expect(typeof REAL_DEPS.statsAggregationService.aggregateWeekly).toBe(
      'function',
    );
    expect(typeof REAL_DEPS.statsAggregationService.aggregateMonthly).toBe(
      'function',
    );
  });

  it('resolves the log service to the method stats-hourly calls', () => {
    expect(typeof REAL_DEPS.gcloudLogsService.aggregateErrorCounts).toBe(
      'function',
    );
  });

  it('wires a clock that reads the current time', () => {
    const before = Date.now();

    const now = REAL_DEPS.now();

    expect(now).toBeInstanceOf(Date);
    expect(now.getTime()).toBeGreaterThanOrEqual(before);
    expect(now.getTime()).toBeLessThanOrEqual(Date.now());
  });
});

/**
 * The registry name is what Cloud Scheduler triggers and what lands in
 * `job_execution_log.job_name`. Binding it to the function under test here
 * means a definition cannot be tested while the schedule quietly runs a
 * different one.
 */
describe('registry wiring', () => {
  it.each([
    ['revoked-resources', runRevokedResources],
    ['transaction-hashes', runTransactionHashes],
    ['ai-metadata', runAiMetadata],
    ['frontend-errors', runFrontendErrors],
    ['stats-aggregates', runStatsAggregates],
    ['budget-creation-log', runBudgetCreationLog],
    ['storage-deletion-drain', runStorageDeletionDrain],
    ['cleanup-job-logs', runCleanupJobLogs],
  ])('%s runs the definition tested here', (name, definition) => {
    expect(SCHEDULED_JOBS[name as string]).toBe(definition);
  });
});
