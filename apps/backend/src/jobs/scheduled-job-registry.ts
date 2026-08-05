/**
 * The jobs Cloud Scheduler can run WITHOUT going through the API.
 *
 * Every other scheduled job in this app is an authenticated HTTP POST from
 * Cloud Scheduler to `https://api.eb.app/cron/<name>`, which makes the job's
 * execution depend on the API service being up, in the request path, and
 * within its request deadline. The jobs registered here run as their own
 * Cloud Run Job execution instead: Cloud Scheduler starts the container, the
 * container does the work and exits. Nothing routes through the API.
 *
 * That matters most for `plaid-lapsed-reaper`, which exists to stop Plaid
 * billing for connections belonging to users who stopped paying. A missed run
 * costs real money every night, so its execution should not be able to fail
 * because the API was rolling, saturated, or briefly unreachable (D-022).
 *
 * This registry is the SINGLE definition of each job. The HTTP route in
 * `routes/cron-jobs.ts` and the CLI entrypoint in
 * `scripts/run-scheduled-job.ts` both read it, so a job can be triggered
 * either way without its behaviour forking.
 */

import type { JobResult } from '../utils/job-runner';
import { runPlaidLapsedReaper } from './plaid-lapsed-reaper.job';
import {
  runInactiveAccountRemoval,
  runTransactionHashes,
  runAiMetadata,
  runRevokedResources,
  runFrontendErrors,
  runStatsAggregates,
  runReceiptParseReaper,
  runReceiptOrphanSweep,
  runStorageDeletionDrain,
  runCleanupJobLogs,
  runBillDueDigests,
  runReceiptRecapAnnounce,
  runReceiptPriceContribution,
  runReceiptPriceContributionBackstop,
  runReceiptPriceRollup,
  runZipCodeSync,
  runBudgetCreationLog,
  runPlaidPartitionManagement,
  runStatsHourly,
  runStatsDaily,
  runStatsWeekly,
  runStatsMonthly,
  runSyncGoogleFonts,
  runPaddleReconciliationJob,
} from './cron-job-definitions';

export type ScheduledJob = () => Promise<JobResult>;

/**
 * Job name (as used by Cloud Scheduler, the Cloud Run Job, and the
 * `job_execution_log` table) to the function that performs it.
 */
export const SCHEDULED_JOBS: Record<string, ScheduledJob> = {
  'plaid-lapsed-reaper': runPlaidLapsedReaper,
  'inactive-account-removal': runInactiveAccountRemoval,
  'transaction-hashes': runTransactionHashes,
  'ai-metadata': runAiMetadata,
  'revoked-resources': runRevokedResources,
  'frontend-errors': runFrontendErrors,
  'stats-aggregates': runStatsAggregates,
  'receipt-parse-reaper': runReceiptParseReaper,
  'receipt-orphan-sweep': runReceiptOrphanSweep,
  'storage-deletion-drain': runStorageDeletionDrain,
  'cleanup-job-logs': runCleanupJobLogs,
  'bill-due-digests': runBillDueDigests,
  'receipt-recap-announce': runReceiptRecapAnnounce,
  'receipt-price-contribution': runReceiptPriceContribution,
  'receipt-price-contribution-backstop': runReceiptPriceContributionBackstop,
  'receipt-price-rollup': runReceiptPriceRollup,
  'zip-code-sync': runZipCodeSync,
  'budget-creation-log': runBudgetCreationLog,
  'plaid-partition-management': runPlaidPartitionManagement,
  'stats-hourly': runStatsHourly,
  'stats-daily': runStatsDaily,
  'stats-weekly': runStatsWeekly,
  'stats-monthly': runStatsMonthly,
  'sync-google-fonts': runSyncGoogleFonts,
  'paddle-reconciliation': runPaddleReconciliationJob,
};

/** Every registered job name, for CLI help and tests. */
export const SCHEDULED_JOB_NAMES = Object.keys(SCHEDULED_JOBS).sort();

/**
 * Look a job up by name. Returns null for an unknown name rather than
 * throwing, so the caller can report the valid names.
 */
export function getScheduledJob(name: string): ScheduledJob | null {
  // hasOwn, not a bare lookup: a job named 'constructor' must not resolve to
  // something off Object.prototype and then be "run".
  if (!Object.hasOwn(SCHEDULED_JOBS, name)) return null;
  return SCHEDULED_JOBS[name];
}
