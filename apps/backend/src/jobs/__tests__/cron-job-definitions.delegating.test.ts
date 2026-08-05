/**
 * The scheduled jobs that delegate to a sibling job module (defect D-029).
 *
 * These definitions hold no logic of their own, so what is worth testing is
 * the delegation itself and the shape it hands back. Two things go wrong here
 * in practice:
 *
 *  - the field list drifts from the job it wraps, so a counter the job
 *    reports never reaches `job_execution_log` and the nightly evidence is
 *    quietly incomplete;
 *  - a delegate stops being called at all, which looks identical to a job
 *    with nothing to do.
 *
 * The underlying jobs are covered by the integration suites (infra-gated,
 * `loop-gate.sh --full`), not here. These are unit tests: no database, no
 * network, collaborators injected rather than `mock.module`'d.
 */

import { describe, expect, it } from 'bun:test';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';

const {
  runReceiptParseReaper,
  runReceiptOrphanSweep,
  runBillDueDigests,
  runReceiptRecapAnnounce,
  runReceiptPriceContribution,
  runReceiptPriceContributionBackstop,
  runReceiptPriceRollup,
  runZipCodeSync,
  runInactiveAccountRemoval,
  runPlaidPartitionManagement,
} = await import('../cron-job-definitions');

const { SCHEDULED_JOBS } = await import('../scheduled-job-registry');

describe('receipt-parse-reaper', () => {
  it('forwards the reaper result verbatim', async () => {
    let called = 0;

    const result = await runReceiptParseReaper({
      runReceiptParseReaper: async () => {
        called += 1;
        return { reapedCount: 3, budgetsAffected: 2 };
      },
    });

    expect(called).toBe(1);
    expect(result).toEqual({ reapedCount: 3, budgetsAffected: 2 });
  });

  it('propagates a failure so the execution is marked failed', async () => {
    await expect(
      runReceiptParseReaper({
        runReceiptParseReaper: async () => {
          throw new Error('receipt repository unavailable');
        },
      }),
    ).rejects.toThrow('receipt repository unavailable');
  });
});

describe('receipt-orphan-sweep', () => {
  it('runs ALL THREE passes and forwards every set of counters', async () => {
    // One scheduled job, three independent passes. A pass whose counters are
    // dropped here never reaches job_execution_log, so the job reads healthy
    // while part of it is unobservable (the D-031 class of bug).
    const ran: string[] = [];
    const result = await runReceiptOrphanSweep({
      runReceiptOrphanSweep: async () => {
        ran.push('receipts');
        return { scannedObjects: 40, orphansDeleted: 4 };
      },
      runRecipePhotoOrphanSweep: async () => {
        ran.push('recipes');
        return { scannedObjects: 12, orphansDeleted: 1 };
      },
      runPublishedPhotoOrphanSweep: async () => {
        ran.push('published');
        return { scannedObjects: 7, orphansDeleted: 2 };
      },
    });

    expect(ran).toEqual(['receipts', 'recipes', 'published']);
    expect(result).toEqual({
      scannedObjects: 40,
      orphansDeleted: 4,
      recipePhotosScanned: 12,
      recipePhotoOrphansDeleted: 1,
      publishedPhotosScanned: 7,
      publishedPhotoOrphansDeleted: 2,
    });
  });
});

describe('bill-due-digests', () => {
  it('records every counter the digest run reports', async () => {
    let called = 0;

    const result = await runBillDueDigests({
      runBillDueDigestJob: async () => {
        called += 1;
        return {
          processed: 10,
          digestsCreated: 6,
          skipped: 3,
          failed: 1,
          hasMore: true,
        };
      },
    });

    expect(called).toBe(1);
    expect(result).toEqual({
      processed: 10,
      digestsCreated: 6,
      skipped: 3,
      failed: 1,
      hasMore: true,
    });
  });

  // hasMore is how a batched job says it did not finish. Dropping it from the
  // forwarded shape would make a run that stopped half way through look
  // complete in the log.
  it('carries hasMore through, so an unfinished batch is visible', async () => {
    const result = await runBillDueDigests({
      runBillDueDigestJob: async () => ({
        processed: 500,
        digestsCreated: 500,
        skipped: 0,
        failed: 0,
        hasMore: true,
      }),
    });

    expect(result.hasMore).toBe(true);
  });
});

describe('receipt-recap-announce', () => {
  it('records the year it announced along with the counters', async () => {
    const result = await runReceiptRecapAnnounce({
      runReceiptRecapAnnounceJob: async () => ({
        year: '2026',
        processed: 9,
        announced: 7,
        skipped: 2,
        failed: 0,
        hasMore: false,
      }),
    });

    // The year is what makes the log row interpretable at all: the same job
    // runs every year and the counters alone would not say which recap it was.
    expect(result).toEqual({
      year: '2026',
      processed: 9,
      announced: 7,
      skipped: 2,
      failed: 0,
      hasMore: false,
    });
  });
});

describe('receipt-price-contribution', () => {
  it('records facts inserted and deleted separately', async () => {
    const result = await runReceiptPriceContribution({
      runReceiptContributionJob: async () => ({
        processed: 12,
        factsInserted: 30,
        factsDeleted: 4,
        failed: 1,
        hasMore: false,
      }),
    });

    // Netting these into one number would hide a run that churned the price
    // corpus without adding to it.
    expect(result).toEqual({
      processed: 12,
      factsInserted: 30,
      factsDeleted: 4,
      failed: 1,
      hasMore: false,
    });
  });
});

describe('receipt-price-contribution-backstop', () => {
  it('records what it scanned and what it swept', async () => {
    let called = 0;

    const result = await runReceiptPriceContributionBackstop({
      runReceiptContributionBackstop: async () => {
        called += 1;
        return { usersScanned: 120, factsSwept: 8 };
      },
    });

    expect(called).toBe(1);
    expect(result).toEqual({ usersScanned: 120, factsSwept: 8 });
  });
});

describe('receipt-price-rollup', () => {
  it('records the rollup counters it forwards', async () => {
    const result = await runReceiptPriceRollup({
      runReceiptRollupJob: async () => ({
        factsRead: 900,
        cellsPublished: 42,
        contributorsStruck: 2,
        areasRefreshed: 5,
        quarantineThreshold: 3,
      }),
    });

    // Every counter the rollup reports reaches job_execution_log. The two at
    // the end were dropped until D-031: areasRefreshed is the only record of
    // how much of the price surface a run touched, and quarantineThreshold is
    // what makes contributorsStruck interpretable later, once the threshold
    // has moved.
    expect(result).toEqual({
      factsRead: 900,
      cellsPublished: 42,
      contributorsStruck: 2,
      areasRefreshed: 5,
      quarantineThreshold: 3,
    });
  });

  // The definition still lists its fields rather than spreading the result,
  // so a new internal counter cannot start appearing in the log unreviewed.
  it('does not forward a counter it was not asked to', async () => {
    const result = await runReceiptPriceRollup({
      runReceiptRollupJob: async () => ({
        factsRead: 1,
        cellsPublished: 1,
        contributorsStruck: 0,
        areasRefreshed: 1,
        quarantineThreshold: 3,
        internalCursor: 'should-not-be-logged',
      }),
    });

    expect(result).not.toHaveProperty('internalCursor');
  });
});

describe('zip-code-sync', () => {
  const syncResult = {
    checked: true,
    skipped: false,
    imported: true,
    sourceUrl: 'https://example.test/zips.csv',
    sourceVersion: '2026-07',
    reason: undefined,
    rowsParsed: 41000,
    rowsImported: 41000,
    etag: 'W/"abc"',
    lastModified: 'Tue, 01 Jul 2026 00:00:00 GMT',
    contentHash: 'sha256:beef',
  };

  it('records the provenance of an import, not just the counts', async () => {
    const result = await runZipCodeSync({
      runZipCodeSyncJob: async () => syncResult,
    });

    // etag/lastModified/contentHash are how the next run decides whether the
    // upstream file changed, so they belong in the log of the run that set them.
    expect(result).toEqual({
      checked: true,
      skipped: false,
      imported: true,
      reason: undefined,
      sourceUrl: 'https://example.test/zips.csv',
      sourceVersion: '2026-07',
      rowsParsed: 41000,
      rowsImported: 41000,
      etag: 'W/"abc"',
      lastModified: 'Tue, 01 Jul 2026 00:00:00 GMT',
      contentHash: 'sha256:beef',
    });
  });

  it('records which upstream file it read', async () => {
    const result = await runZipCodeSync({
      runZipCodeSyncJob: async () => syncResult,
    });

    // Dropped until D-031. The URL is what says WHICH file a version and hash
    // describe, so without it the provenance fields identify nothing.
    expect(result.sourceUrl).toBe('https://example.test/zips.csv');
  });

  it('records why it skipped when nothing was imported', async () => {
    const result = await runZipCodeSync({
      runZipCodeSyncJob: async () => ({
        ...syncResult,
        skipped: true,
        imported: false,
        reason: 'etag unchanged',
        rowsParsed: 0,
        rowsImported: 0,
      }),
    });

    // A skipped run and a broken run are otherwise indistinguishable in the log.
    expect(result.skipped).toBe(true);
    expect(result.reason).toBe('etag unchanged');
  });
});

/**
 * Two jobs need no wrapping and are re-exported straight from their own
 * modules. There is no logic to test, so what is pinned is that the re-export
 * still resolves to the real function: a re-export that silently detaches
 * would leave the schedule running something else.
 */
describe('re-exported definitions', () => {
  it('inactive-account-removal re-exports the real job', async () => {
    const { runInactiveAccountRemoval: real } = await import(
      '../inactive-account-removal.job'
    );

    expect(runInactiveAccountRemoval).toBe(real);
  });

  it('plaid-partition-management re-exports the real job', async () => {
    const { runPlaidPartitionManagement: real } = await import(
      '../plaid-partition-management.job'
    );

    expect(runPlaidPartitionManagement).toBe(real);
  });
});

// The default wiring (`REAL_DEPS`) is asserted once for the whole file, in
// cron-job-definitions.deleting.test.ts.

describe('registry wiring', () => {
  it.each([
    ['receipt-parse-reaper', runReceiptParseReaper],
    ['receipt-orphan-sweep', runReceiptOrphanSweep],
    ['bill-due-digests', runBillDueDigests],
    ['receipt-recap-announce', runReceiptRecapAnnounce],
    ['receipt-price-contribution', runReceiptPriceContribution],
    [
      'receipt-price-contribution-backstop',
      runReceiptPriceContributionBackstop,
    ],
    ['receipt-price-rollup', runReceiptPriceRollup],
    ['zip-code-sync', runZipCodeSync],
    ['inactive-account-removal', runInactiveAccountRemoval],
    ['plaid-partition-management', runPlaidPartitionManagement],
  ])('%s runs the definition tested here', (name, definition) => {
    expect(SCHEDULED_JOBS[name as string]).toBe(definition);
  });
});

/**
 * The whole point of D-029: every name Cloud Scheduler can trigger resolves to
 * a definition, and no definition is left without a suite. If a job is added
 * to the registry without one, this fails rather than the gap going unnoticed
 * until the job misbehaves in production.
 */
describe('every scheduled job is covered', () => {
  const COVERED_BY_SUITE = [
    // cron-job-definitions.deleting.test.ts
    'revoked-resources',
    'transaction-hashes',
    'ai-metadata',
    'frontend-errors',
    'stats-aggregates',
    'budget-creation-log',
    'storage-deletion-drain',
    'cleanup-job-logs',
    // cron-job-definitions.aggregating.test.ts
    'stats-hourly',
    'stats-daily',
    'stats-weekly',
    'stats-monthly',
    'sync-google-fonts',
    'paddle-reconciliation',
    // this file
    'receipt-parse-reaper',
    'receipt-orphan-sweep',
    'bill-due-digests',
    'receipt-recap-announce',
    'receipt-price-contribution',
    'receipt-price-contribution-backstop',
    'receipt-price-rollup',
    'zip-code-sync',
    'inactive-account-removal',
    'plaid-partition-management',
    // its own suite, predating this work (plaid-lapsed-reaper.job.test.ts)
    'plaid-lapsed-reaper',
  ];

  it('leaves no registered job without a suite', () => {
    expect(Object.keys(SCHEDULED_JOBS).sort()).toEqual(
      [...COVERED_BY_SUITE].sort(),
    );
  });
});
