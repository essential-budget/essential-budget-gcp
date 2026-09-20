/**
 * Every scheduled job's work, as a plain function.
 *
 * These bodies used to live inline inside the `/cron/*` route handlers, which
 * meant a job could only run by way of an HTTP request to the API. Scheduled
 * jobs are moving into their own GCP project and run as Cloud Run Jobs, so the
 * work has to be callable without a request, a Hono context, or a running web
 * server.
 *
 * Nothing here knows how it was triggered. `scheduled-job-registry.ts` is the
 * single place both triggers look a job up, so the HTTP route and the Cloud
 * Run Job entrypoint cannot drift apart.
 */

import { sql } from '../db/config';
import { statsAggregationService } from '../services/stats-aggregation';
import { gcloudLogsService } from '../services/gcloud-logs';
import { createGoogleFontsRepository } from '../repositories';
import { createJobExecutionRepository } from '../repositories/job-execution.repository';
import { runPaddleReconciliation } from './paddle-reconciliation.job';
import { runBudgetCreationLogCleanup } from './budget-creation-log-cleanup.job';
import { runBillDueDigestJob } from './bill-due-digest.job';
import { runReceiptRecapAnnounceJob } from './receipt-recap-announce.job';
import { runReceiptContributionJob } from './receipt-contribution.job';
import { runReceiptRollupJob } from './receipt-rollup.job';
import { runZipCodeSyncJob } from './zip-code-sync.job';

import type { JobResult } from '../utils/job-runner';
import type { Sql } from 'postgres';

// ============================================================================
// INJECTION SEAMS
// ============================================================================

/**
 * Every definition below takes its collaborators as an optional `deps`
 * argument defaulting to the real one, so production calls it with no
 * arguments and a test supplies a stub. `SCHEDULED_JOBS` still types these as
 * `() => Promise<JobResult>`: a function whose only parameter is optional is
 * assignable to one that takes none.
 *
 * Deliberately NOT `mock.module`. Bun's module mocks are process-global and
 * leak into every test file loaded after them in the run, which twice broke
 * suites unrelated to the one being written (see the warning in
 * `plaid-lapsed-reaper.job.test.ts`).
 */

/** A job whose only collaborator is the database. */
export interface SqlJobDeps {
  sql: Sql;
}

/**
 * A job whose delete predicate is relative to the current time. The clock is
 * injectable so a test can pin the cutoff exactly rather than assert around a
 * moving `new Date()`.
 */
export interface SqlClockJobDeps extends SqlJobDeps {
  now: () => Date;
}

/** The `cleanup` half of the job-execution repository, which is all this file uses. */
export interface JobLogCleaner {
  cleanup: (
    succeededRetentionDays: number,
    failedRetentionDays: number,
  ) => Promise<{ succeededDeleted: number; failedDeleted: number }>;
}

/** A job that prunes `job_execution_log` itself. */
export interface CleanupJobLogsDeps {
  createJobExecutionRepository: () => JobLogCleaner;
}

/** A job that delegates to the budget-creation-log cleanup. */
export interface BudgetCreationLogDeps {
  runBudgetCreationLogCleanup: typeof runBudgetCreationLogCleanup;
}

/** The aggregation entry points this file uses. Each stats job needs exactly one. */
export interface StatsAggregator {
  aggregateHourly: () => Promise<{ metrics: number; auditLogsDeleted: number }>;
  aggregateDaily: () => Promise<{ metrics: number; cleanedUp: number }>;
  aggregateWeekly: () => Promise<{ metrics: number; cleanedUp: number }>;
  aggregateMonthly: () => Promise<{ metrics: number; cleanedUp: number }>;
}

export interface StatsHourlyDeps extends SqlClockJobDeps {
  statsAggregationService: Pick<StatsAggregator, 'aggregateHourly'>;
  gcloudLogsService: {
    aggregateErrorCounts: (
      startTime: Date,
      endTime: Date,
    ) => Promise<{ count: number }>;
  };
}

export interface StatsDailyDeps {
  statsAggregationService: Pick<StatsAggregator, 'aggregateDaily'>;
}

export interface StatsWeeklyDeps {
  statsAggregationService: Pick<StatsAggregator, 'aggregateWeekly'>;
}

export interface StatsMonthlyDeps {
  statsAggregationService: Pick<StatsAggregator, 'aggregateMonthly'>;
}

/** A job that refreshes the cached Google Fonts catalogue. */
export interface GoogleFontsSyncDeps {
  createGoogleFontsRepository: () => {
    syncFromGoogleApi: (apiKey: string) => Promise<number>;
  };
}

/** A job that reconciles Paddle transactions. */
export interface PaddleReconciliationDeps {
  runPaddleReconciliation: typeof runPaddleReconciliation;
}

/**
 * The three receipt-maintenance entry points. Like the storage drain, each is
 * loaded on demand rather than at module load, so the deps are optional and
 * the real dynamic import is the fallback.
 */
export interface ReceiptOrphanSweepJobDeps {
  runReceiptOrphanSweep: typeof import('./receipt-maintenance.job').runReceiptOrphanSweep;
  runRecipePhotoOrphanSweep: typeof import('./receipt-maintenance.job').runRecipePhotoOrphanSweep;
  runPublishedPhotoOrphanSweep: typeof import('./receipt-maintenance.job').runPublishedPhotoOrphanSweep;
}

export interface ReceiptContributionBackstopDeps {
  runReceiptContributionBackstop: typeof import('./receipt-maintenance.job').runReceiptContributionBackstop;
}

/** The jobs that delegate to a sibling job module loaded up front. */
export interface BillDueDigestsDeps {
  runBillDueDigestJob: typeof runBillDueDigestJob;
}

export interface ReceiptRecapAnnounceDeps {
  runReceiptRecapAnnounceJob: typeof runReceiptRecapAnnounceJob;
}

export interface ReceiptPriceContributionDeps {
  runReceiptContributionJob: typeof runReceiptContributionJob;
}

export interface ReceiptPriceRollupDeps {
  runReceiptRollupJob: typeof runReceiptRollupJob;
}

export interface ZipCodeSyncDeps {
  runZipCodeSyncJob: typeof runZipCodeSyncJob;
}

/**
 * The real collaborators, built once when this module loads.
 *
 * Every definition's `deps` default points at this one object instead of
 * constructing its own. A per-job default is only ever evaluated on a no-arg
 * call, which is the production path and the one path a unit test must not
 * take, so those defaults would be the single piece of wiring no test could
 * reach. Resolved here, the wiring production runs is built by importing the
 * module, and a job's default is a bare reference to it.
 *
 * Each entry stays a one-liner for that reason: an expression that wraps onto
 * its own line is evaluated only when called, not when this object is built.
 *
 * Exported for its own test. Every job suite injects a stub, so without one
 * assertion on this object nothing would notice if an entry here went
 * undefined, and the failure would surface only on the nightly run.
 */
export const REAL_DEPS = {
  sql,
  now: () => new Date(),
  createJobExecutionRepository,
  runBudgetCreationLogCleanup,
  statsAggregationService,
  gcloudLogsService,
  createGoogleFontsRepository,
  runPaddleReconciliation,
  runBillDueDigestJob,
  runReceiptRecapAnnounceJob,
  runReceiptContributionJob,
  runReceiptRollupJob,
  runZipCodeSyncJob,
};

/**
 * The instant `days` before `now`, copied first so an injected clock handing
 * back a shared Date is never mutated under the caller.
 */
const daysBefore = (now: Date, days: number): Date => {
  const cutoff = new Date(now);
  cutoff.setDate(cutoff.getDate() - days);
  return cutoff;
};

/**
 * `inactive-account-removal`. Notice-first, rescindable, capped; every removal
 * runs the guarded account-deletion flow. The job function needs no wrapping,
 * so it is re-exported rather than re-declared.
 */
export { runInactiveAccountRemoval } from './inactive-account-removal.job';

/** `transaction-hashes` */
export const runTransactionHashes = async (
  deps: SqlJobDeps = REAL_DEPS,
): Promise<JobResult> => {
  // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
  const result = await deps.sql<
    Array<{ fn_cleanup_old_transaction_hashes: number }>
  >`SELECT fn_cleanup_old_transaction_hashes(90)`;
  const deletedCount = result[0].fn_cleanup_old_transaction_hashes;

  return { recordsDeleted: deletedCount };
};

/** `ai-metadata` */
export const runAiMetadata = async (
  deps: SqlClockJobDeps = REAL_DEPS,
): Promise<JobResult> => {
  const thirtyDaysAgo = daysBefore(deps.now(), 30);

  // Persist monthly AI cost (no prompts) and current Plaid occupancy
  // before the request-level ai_usage rows are deleted.
  // row-security-ignore: Cron job - system snapshot, protected by CRON_AUTH_TOKEN middleware
  const snapshot = await deps.sql<
    Array<{ ai_months_upserted: number; plaid_accounts_upserted: number }>
  >`SELECT * FROM fn_snapshot_unit_economics()`;

  // row-security-ignore: Cron job - system cleanup operation, protected by CRON_AUTH_TOKEN middleware
  const result = await deps.sql<Array<{ id: string }>>`
      DELETE FROM ai_usage
      WHERE created_at < ${thirtyDaysAgo}
      RETURNING id
    `;

  return {
    recordsDeleted: result.length,
    cutoffDate: thirtyDaysAgo.toISOString(),
    aiMonthsUpserted: snapshot[0]?.ai_months_upserted ?? 0,
    plaidAccountsUpserted: snapshot[0]?.plaid_accounts_upserted ?? 0,
  };
};

/** `revoked-resources` */
export const runRevokedResources = async (
  deps: SqlClockJobDeps = REAL_DEPS,
): Promise<JobResult> => {
  const thirtyDaysAgo = daysBefore(deps.now(), 30);

  // Delete eligible revoked themes
  // row-security-ignore: Cron job - cleanup revoked resources, protected by CRON_AUTH_TOKEN middleware
  const deletedThemes = await deps.sql<
    Array<{ id: string; name: string; user_id: string }>
  >`
      DELETE FROM user_themes
      WHERE is_revoked = TRUE
        AND is_public = FALSE
        AND unreferenced_at IS NOT NULL
        AND unreferenced_at < ${thirtyDaysAgo}
      RETURNING id, name, user_id
    `;

  // Delete eligible revoked icon sets
  // row-security-ignore: Cron job - cleanup revoked resources, protected by CRON_AUTH_TOKEN middleware
  const deletedIconSets = await deps.sql<
    Array<{ id: string; name: string; creator_id: string }>
  >`
      DELETE FROM icon_sets
      WHERE is_revoked = TRUE
        AND is_public = FALSE
        AND unreferenced_at IS NOT NULL
        AND unreferenced_at < ${thirtyDaysAgo}
      RETURNING id, name, creator_id
    `;

  // Log details for audit purposes
  if (deletedThemes.length > 0) {
    console.log(
      `[revoked-resources] Deleted themes: ${deletedThemes.map((t) => `${t.name} (${t.id})`).join(', ')}`,
    );
  }
  if (deletedIconSets.length > 0) {
    console.log(
      `[revoked-resources] Deleted icon sets: ${deletedIconSets.map((s) => `${s.name} (${s.id})`).join(', ')}`,
    );
  }

  return {
    themesDeleted: deletedThemes.length,
    iconSetsDeleted: deletedIconSets.length,
    cutoffDate: thirtyDaysAgo.toISOString(),
  };
};

/** `frontend-errors` */
export const runFrontendErrors = async (
  deps: SqlJobDeps = REAL_DEPS,
): Promise<JobResult> => {
  // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
  const result = await deps.sql<
    Array<{ fn_cleanup_old_frontend_errors: number }>
  >`SELECT fn_cleanup_old_frontend_errors()`;
  const deletedCount = result[0].fn_cleanup_old_frontend_errors;

  return { recordsDeleted: deletedCount };
};

/** `stats-aggregates` */
export const runStatsAggregates = async (
  deps: SqlJobDeps = REAL_DEPS,
): Promise<JobResult> => {
  // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
  const result = await deps.sql<
    Array<{
      hourly_deleted: number;
      daily_deleted: number;
      weekly_deleted: number;
    }>
  >`SELECT * FROM fn_cleanup_old_stats_aggregates()`;
  const { hourly_deleted, daily_deleted, weekly_deleted } = result[0];

  return {
    hourlyDeleted: Number(hourly_deleted),
    dailyDeleted: Number(daily_deleted),
    weeklyDeleted: Number(weekly_deleted),
  };
};

/**
 * `receipt-orphan-sweep`
 *
 * Runs ALL THREE object-storage sweeps: receipts, recipe photos, and the
 * published copies of recipe photos. They are one scheduled job because they
 * share a weekly cadence and a purpose, but three separate passes with their own
 * prefix, pattern and table, because each pass deletes whatever under its prefix
 * fails its pattern.
 *
 * Every pass's counts are forwarded explicitly. A pass whose numbers are
 * dropped here never reaches `job_execution_log`, which is the D-031 class of
 * bug: the job looks healthy while part of it is unobservable.
 */
export const runReceiptOrphanSweep = async (
  deps?: ReceiptOrphanSweepJobDeps,
): Promise<JobResult> => {
  const {
    runReceiptOrphanSweep,
    runRecipePhotoOrphanSweep,
    runPublishedPhotoOrphanSweep,
  } = deps ?? (await import('./receipt-maintenance.job'));
  const receipts = await runReceiptOrphanSweep();
  const recipePhotos = await runRecipePhotoOrphanSweep();
  const publishedPhotos = await runPublishedPhotoOrphanSweep();
  return {
    scannedObjects: receipts.scannedObjects,
    orphansDeleted: receipts.orphansDeleted,
    recipePhotosScanned: recipePhotos.scannedObjects,
    recipePhotoOrphansDeleted: recipePhotos.orphansDeleted,
    publishedPhotosScanned: publishedPhotos.scannedObjects,
    publishedPhotoOrphansDeleted: publishedPhotos.orphansDeleted,
  };
};

/** `storage-deletion-drain` */
export interface StorageDeletionDrainJobDeps {
  runStorageDeletionDrain: typeof import('./storage-deletion.job').runStorageDeletionDrain;
}

export const runStorageDeletionDrain = async (
  deps?: StorageDeletionDrainJobDeps,
): Promise<JobResult> => {
  // Loaded on demand when no stub is injected, preserving the original lazy
  // import: the drain pulls in the Storage client, which the other 23 jobs
  // have no use for.
  const { runStorageDeletionDrain } =
    deps ?? (await import('./storage-deletion.job'));
  const result = await runStorageDeletionDrain();
  return {
    processed: result.processed,
    deleted: result.deleted,
    failed: result.failed,
    poisoned: result.poisoned,
    hasMore: result.hasMore,
  };
};

/** `cleanup-job-logs` */
export const runCleanupJobLogs = async (
  deps: CleanupJobLogsDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.createJobExecutionRepository().cleanup(90, 180);

  return {
    succeededLogsDeleted: result.succeededDeleted,
    failedLogsDeleted: result.failedDeleted,
  };
};

/** `bill-due-digests` */
export const runBillDueDigests = async (
  deps: BillDueDigestsDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runBillDueDigestJob();
  return {
    processed: result.processed,
    digestsCreated: result.digestsCreated,
    skipped: result.skipped,
    failed: result.failed,
    hasMore: result.hasMore,
  };
};

/** `receipt-recap-announce` */
export const runReceiptRecapAnnounce = async (
  deps: ReceiptRecapAnnounceDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runReceiptRecapAnnounceJob();
  return {
    year: result.year,
    processed: result.processed,
    announced: result.announced,
    skipped: result.skipped,
    failed: result.failed,
    hasMore: result.hasMore,
  };
};

/** `receipt-price-contribution` */
export const runReceiptPriceContribution = async (
  deps: ReceiptPriceContributionDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runReceiptContributionJob();
  return {
    processed: result.processed,
    factsInserted: result.factsInserted,
    factsDeleted: result.factsDeleted,
    failed: result.failed,
    hasMore: result.hasMore,
  };
};

/** `receipt-price-contribution-backstop` */
export const runReceiptPriceContributionBackstop = async (
  deps?: ReceiptContributionBackstopDeps,
): Promise<JobResult> => {
  const { runReceiptContributionBackstop } =
    deps ?? (await import('./receipt-maintenance.job'));
  const result = await runReceiptContributionBackstop();
  return {
    usersScanned: result.usersScanned,
    factsSwept: result.factsSwept,
  };
};

/** `receipt-price-rollup` */
export const runReceiptPriceRollup = async (
  deps: ReceiptPriceRollupDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runReceiptRollupJob();
  return {
    factsRead: result.factsRead,
    cellsPublished: result.cellsPublished,
    contributorsStruck: result.contributorsStruck,
    // areasRefreshed is the only record of how much of the price surface a
    // run actually touched, and quarantineThreshold is the threshold that run
    // applied, which is what makes contributorsStruck interpretable later
    // against a threshold that has since changed (D-031).
    areasRefreshed: result.areasRefreshed,
    quarantineThreshold: result.quarantineThreshold,
  };
};

/** `zip-code-sync` */
export const runZipCodeSync = async (
  deps: ZipCodeSyncDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runZipCodeSyncJob();
  return {
    checked: result.checked,
    skipped: result.skipped,
    imported: result.imported,
    reason: result.reason,
    // The URL belongs beside the version and the hash: together they are what
    // identifies WHICH upstream file a run imported (D-031).
    sourceUrl: result.sourceUrl,
    sourceVersion: result.sourceVersion,
    rowsParsed: result.rowsParsed,
    rowsImported: result.rowsImported,
    etag: result.etag,
    lastModified: result.lastModified,
    contentHash: result.contentHash,
  };
};

/** `budget-creation-log` */
export const runBudgetCreationLog = async (
  deps: BudgetCreationLogDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runBudgetCreationLogCleanup();

  return { recordsDeleted: result.deletedCount };
};

/** `plaid-partition-management`. No wrapping needed. */
export { runPlaidPartitionManagement } from './plaid-partition-management.job';

/** `stats-hourly` */
export const runStatsHourly = async (
  deps: StatsHourlyDeps = REAL_DEPS,
): Promise<JobResult> => {
  // Aggregate audit_logs and clean up old entries
  const { metrics, auditLogsDeleted } =
    await deps.statsAggregationService.aggregateHourly();

  // Aggregate backend errors from GCloud Logs for the last hour
  const hourAgo = new Date(deps.now().getTime() - 60 * 60 * 1000);
  const twoHoursAgo = new Date(hourAgo.getTime() - 60 * 60 * 1000);
  const errorResult = await deps.gcloudLogsService.aggregateErrorCounts(
    twoHoursAgo,
    hourAgo,
  );

  // Store error count in stats_aggregates
  // row-security-ignore: Cron job - aggregating stats, protected by CRON_AUTH_TOKEN middleware
  await deps.sql`
      INSERT INTO stats_aggregates (period_type, period_start, metric_type, count)
      VALUES ('hourly', ${twoHoursAgo.toISOString()}, 'backend_error', ${errorResult.count})
      ON CONFLICT (period_type, period_start, metric_type)
      DO UPDATE SET count = ${errorResult.count}, updated_at = now()
    `;

  return {
    metricsAggregated: metrics,
    errorsAggregated: errorResult.count,
    auditLogsDeleted,
  };
};

/** `stats-daily` */
export const runStatsDaily = async (
  deps: StatsDailyDeps = REAL_DEPS,
): Promise<JobResult> => {
  const { metrics, cleanedUp } =
    await deps.statsAggregationService.aggregateDaily();

  return {
    metricsAggregated: metrics,
    hourlyRecordsCleaned: cleanedUp,
  };
};

/** `stats-weekly` */
export const runStatsWeekly = async (
  deps: StatsWeeklyDeps = REAL_DEPS,
): Promise<JobResult> => {
  const { metrics, cleanedUp } =
    await deps.statsAggregationService.aggregateWeekly();

  return {
    metricsAggregated: metrics,
    dailyRecordsCleaned: cleanedUp,
  };
};

/** `stats-monthly` */
export const runStatsMonthly = async (
  deps: StatsMonthlyDeps = REAL_DEPS,
): Promise<JobResult> => {
  const { metrics, cleanedUp } =
    await deps.statsAggregationService.aggregateMonthly();

  return {
    metricsAggregated: metrics,
    weeklyRecordsCleaned: cleanedUp,
  };
};

/** `sync-google-fonts` */
export const runSyncGoogleFonts = async (
  deps: GoogleFontsSyncDeps = REAL_DEPS,
): Promise<JobResult> => {
  const apiKey = process.env.GOOGLE_FONTS_API_KEY;
  if (!apiKey) {
    throw new Error('GOOGLE_FONTS_API_KEY not configured');
  }

  const googleFontsRepo = deps.createGoogleFontsRepository();
  const fontCount = await googleFontsRepo.syncFromGoogleApi(apiKey);

  return { fontsCached: fontCount };
};

/** `paddle-reconciliation` */
export const runPaddleReconciliationJob = async (
  deps: PaddleReconciliationDeps = REAL_DEPS,
): Promise<JobResult> => {
  const result = await deps.runPaddleReconciliation();

  return {
    transactionsFound: result.processed + result.skipped + result.failed,
    transactionsProcessed: result.processed,
    transactionsSkipped: result.skipped,
    transactionsFailed: result.failed,
    // The subscription leg (D-059) is reported separately: a run that
    // repaired a missed cancellation is not the same event as one that
    // replayed a missed purchase, and job_execution_log is where that is
    // read back.
    subscriptionsChecked: result.subscriptionsChecked,
    subscriptionsConverged: result.subscriptionsConverged,
    subscriptionsFailed: result.subscriptionsFailed,
    errors: result.errors.length > 0 ? result.errors : undefined,
  };
};
