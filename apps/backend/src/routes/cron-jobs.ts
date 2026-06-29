/**
 * Cron Job Routes
 *
 * These routes are triggered by Google Cloud Scheduler for automated maintenance tasks.
 *
 * ## SECURITY
 *
 * These endpoints are protected by:
 * 1. Cloud Armor IP allowlist (only Cloud Scheduler can call them)
 * 2. Custom authentication header verification
 *
 * ## JOB EXECUTION LOGGING
 *
 * All jobs are automatically logged to the job_execution_log table with:
 * - Job name and unique run ID
 * - Start/end timestamps and duration
 * - Success/failure status
 * - Result data or error details
 *
 * ## JOBS
 *
 * ### DELETE /cron/inactive-accounts
 * Delete accounts inactive for 12+ months with 30-day grace period.
 * Schedule: Daily at 2:00 AM UTC
 *
 * ### DELETE /cron/ai-metadata
 * Delete AI usage metadata older than 30 days.
 * Schedule: Daily at 3:00 AM UTC
 *
 * ### DELETE /cron/transaction-hashes
 * Delete transaction hashes older than 90 days.
 * Schedule: Daily at 4:00 AM UTC
 *
 * ### DELETE /cron/revoked-resources
 * Delete revoked themes/icon sets unreferenced for 30+ days.
 * Schedule: Daily at 5:00 AM UTC
 *
 * ### POST /cron/stats-hourly
 * Aggregate audit_logs to stats_aggregates, manage partitions.
 * Schedule: Every hour at :05
 *
 * ### POST /cron/stats-daily
 * Aggregate hourly stats to daily, clean up old hourly records.
 * Schedule: Daily at 00:15 UTC
 *
 * ### POST /cron/stats-weekly
 * Aggregate daily stats to weekly, clean up old daily records.
 * Schedule: Monday at 01:00 UTC
 *
 * ### POST /cron/stats-monthly
 * Aggregate daily stats to monthly, finalize MAU/MAB, clean up old records.
 * Schedule: 1st of month at 02:00 UTC
 *
 * ### POST /cron/sync-google-fonts
 * Sync Google Fonts cache from Google Fonts API for font name validation.
 * Schedule: Daily at 6:00 AM UTC
 *
 * ### POST /cron/paddle-reconciliation
 * Reconcile transactions from Paddle API to catch missed webhooks.
 * Schedule: Every hour at :30
 *
 * ### DELETE /cron/frontend-errors
 * Delete frontend error logs older than 90 days.
 * Schedule: Daily at 3:30 AM UTC
 *
 * ### DELETE /cron/stats-aggregates
 * Delete old stats aggregates (7d hourly, 90d daily, 1y weekly).
 * Schedule: Daily at 4:00 AM UTC
 *
 * ### DELETE /cron/user-behavior-analytics
 * Delete user behavior analytics older than 180 days.
 * Schedule: Daily at 4:30 AM UTC
 *
 * ### POST /cron/cleanup-job-logs
 * Clean up old job execution logs.
 * Schedule: Daily at 1:00 AM UTC
 *
 * ### DELETE /cron/budget-creation-log
 * Delete budget creation log entries older than 2 months.
 * Schedule: Daily at 1:30 AM UTC
 *
 * ### POST /cron/plaid-partition-management
 * Create future partitions and drop expired ones for plaid_synced_transactions.
 * Schedule: 1st of month at 3:00 AM UTC
 *
 * ### POST /cron/bill-due-digests
 * Create one bill_due_digest notification per user whose local time matches
 * their delivery hour (timezone cohorts; default 09:00 local). Evaluated
 * hourly; idempotent per user per local day (partial unique index).
 * Schedule: Hourly at :10
 *
 * ### POST /cron/receipt-recap-announce
 * Create one opt-in receipt_recap_annual notification per user with eligible
 * receipts in the year that just ended. Idempotent per user per year.
 * Schedule: Once in early January (e.g. Jan 2 at 17:00 UTC)
 *
 * ### POST /cron/zip-code-sync
 * Sync the server-side US ZIP lookup used for Community Prices ZIP ->
 * city/state fallback from the public postal-code dataset.
 * Schedule: Monthly (e.g. 1st at 02:30 UTC)
 *
 * ### POST /cron/storage-deletion-drain
 * Drain the pending_storage_deletions outbox: delete queued receipt objects from
 * Storage and remove the row only once Storage confirms; failures stay queued
 * with backoff. The no-permanent-orphans guarantee for budget/receipt/account
 * deletes (Fix A). Schedule: every few minutes.
 */

import { Hono } from 'hono';
import { timingSafeEqual } from 'crypto';
import { sql } from '../db/config';
import { statsAggregationService } from '../services/stats-aggregation';
import { gcloudLogsService } from '../services/gcloud-logs';
import { redisService } from '../services/redis';
import {
  createGoogleFontsRepository,
  createAppUpdateRepository,
} from '../repositories';
import { createJobExecutionRepository } from '../repositories/job-execution.repository';
import { RegisterAppVersionRequestSchema } from '@my-eb-app/shared/schemas';
import { createAppUpdateChangeEvent } from '../types/events';
import { runPaddleReconciliation } from '../jobs/paddle-reconciliation.job';
import { runBudgetCreationLogCleanup } from '../jobs/budget-creation-log-cleanup.job';
import { runPlaidPartitionManagement } from '../jobs/plaid-partition-management.job';
import { runBillDueDigestJob } from '../jobs/bill-due-digest.job';
import { runReceiptRecapAnnounceJob } from '../jobs/receipt-recap-announce.job';
import { runReceiptContributionJob } from '../jobs/receipt-contribution.job';
import { runReceiptRollupJob } from '../jobs/receipt-rollup.job';
import { runZipCodeSyncJob } from '../jobs/zip-code-sync.job';
import { runJob } from '../utils/job-runner';

const app = new Hono();

/**
 * Authentication middleware for cron jobs
 * Verifies the request is from Cloud Scheduler using a secret token
 */
app.use('*', async (c, next) => {
  const authHeader = c.req.header('X-Cron-Auth');
  const expectedAuth = process.env.CRON_AUTH_TOKEN;

  if (!expectedAuth) {
    console.error('[Cron Jobs] CRON_AUTH_TOKEN not configured');
    return c.json({ error: 'Server misconfiguration' }, 500);
  }

  if (
    !authHeader ||
    authHeader.length !== expectedAuth.length ||
    !timingSafeEqual(
      new TextEncoder().encode(authHeader),
      new TextEncoder().encode(expectedAuth),
    )
  ) {
    console.warn('[Cron Jobs] Unauthorized cron job attempt');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
});

// ============================================================================
// CLEANUP JOBS
// ============================================================================

/**
 * Delete inactive accounts (12+ months without login, 30-day grace period)
 */
app.delete('/inactive-accounts', async (c) => {
  return runJob(c, 'inactive-accounts', async () => {
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // Find accounts to warn (12 months inactive, no warning sent yet).
    // disabled_at IS NULL: deleting a disabled user's row would erase the ban
    // while their Firebase account survives, so banned accounts are exempt
    // from inactive cleanup. (Also fixed here: this query referenced a
    // nonexistent users.display_name column, so the job errored on every run.)
    // row-security-ignore: Cron job - system operation, protected by CRON_AUTH_TOKEN middleware
    const accountsToWarn = await sql`
      SELECT id, email, last_login
      FROM users
      WHERE last_login < ${twelveMonthsAgo}
        AND deletion_warning_sent_at IS NULL
        AND manual_premium_override = FALSE
        AND disabled_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions
          WHERE user_id = users.id
            AND status IN ('active')
        )
    `;

    // Mark warning as sent
    if (accountsToWarn.length > 0) {
      const userIds = accountsToWarn.map((u) => u.id);
      // row-security-ignore: Cron job - updating users from filtered query results above
      await sql`
        UPDATE users
        SET deletion_warning_sent_at = NOW()
        WHERE id = ANY(${userIds}::UUID[])
      `;
      // TODO: Send actual warning emails via email service
    }

    // Find accounts to delete (warned 30+ days ago). disabled_at IS NULL for
    // the same ban-preservation reason as above.
    // row-security-ignore: Cron job - system operation, protected by CRON_AUTH_TOKEN middleware
    const accountsToDelete = await sql`
      SELECT id, email, last_login, deletion_warning_sent_at
      FROM users
      WHERE deletion_warning_sent_at < ${thirtyDaysAgo}
        AND manual_premium_override = FALSE
        AND disabled_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions
          WHERE user_id = users.id
            AND status IN ('active')
        )
    `;

    // Delete accounts and all associated data
    let deletedCount = 0;
    for (const user of accountsToDelete) {
      await sql.begin(async (tx) => {
        await tx`DELETE FROM users WHERE id = ${user.id}`;
        deletedCount++;
        console.log(
          `[inactive-accounts] Deleted: ${user.email} (last login: ${user.last_login})`,
        );
      });
    }

    return {
      accountsWarned: accountsToWarn.length,
      accountsDeleted: deletedCount,
    };
  });
});

/**
 * Delete transaction hashes older than 90 days
 */
app.delete('/transaction-hashes', async (c) => {
  return runJob(c, 'transaction-hashes', async () => {
    // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`SELECT fn_cleanup_old_transaction_hashes(90)`;
    const deletedCount = result[0].fn_cleanup_old_transaction_hashes;

    return { recordsDeleted: deletedCount };
  });
});

/**
 * Delete AI usage metadata older than 30 days
 */
app.delete('/ai-metadata', async (c) => {
  return runJob(c, 'ai-metadata', async () => {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // row-security-ignore: Cron job - system cleanup operation, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`
      DELETE FROM ai_usage
      WHERE created_at < ${thirtyDaysAgo}
      RETURNING id
    `;

    return {
      recordsDeleted: result.length,
      cutoffDate: thirtyDaysAgo.toISOString(),
    };
  });
});

/**
 * Cleanup revoked themes and icon sets
 */
app.delete('/revoked-resources', async (c) => {
  return runJob(c, 'revoked-resources', async () => {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // Delete eligible revoked themes
    // row-security-ignore: Cron job - cleanup revoked resources, protected by CRON_AUTH_TOKEN middleware
    const deletedThemes = await sql`
      DELETE FROM user_themes
      WHERE is_revoked = TRUE
        AND is_public = FALSE
        AND unreferenced_at IS NOT NULL
        AND unreferenced_at < ${thirtyDaysAgo}
      RETURNING id, name, user_id
    `;

    // Delete eligible revoked icon sets
    // row-security-ignore: Cron job - cleanup revoked resources, protected by CRON_AUTH_TOKEN middleware
    const deletedIconSets = await sql`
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
  });
});

/**
 * Delete frontend error logs older than 90 days
 */
app.delete('/frontend-errors', async (c) => {
  return runJob(c, 'frontend-errors', async () => {
    // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`SELECT fn_cleanup_old_frontend_errors()`;
    const deletedCount = result[0].fn_cleanup_old_frontend_errors;

    return { recordsDeleted: deletedCount };
  });
});

/**
 * Delete old stats aggregates (7d hourly, 90d daily, 1y weekly)
 */
app.delete('/stats-aggregates', async (c) => {
  return runJob(c, 'stats-aggregates', async () => {
    // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`SELECT * FROM fn_cleanup_old_stats_aggregates()`;
    const { hourly_deleted, daily_deleted, weekly_deleted } = result[0];

    return {
      hourlyDeleted: Number(hourly_deleted),
      dailyDeleted: Number(daily_deleted),
      weeklyDeleted: Number(weekly_deleted),
    };
  });
});

/**
 * Delete user behavior analytics older than 180 days
 */
app.delete('/user-behavior-analytics', async (c) => {
  return runJob(c, 'user-behavior-analytics', async () => {
    // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
    const result =
      await sql`SELECT fn_cleanup_old_user_behavior_analytics(180)`;
    const deletedCount = result[0].fn_cleanup_old_user_behavior_analytics;

    return { recordsDeleted: deletedCount };
  });
});

/**
 * Receipt stuck-parse reaper (receipt plan 1, 7.11): flip rows stuck in
 * 'P' past the timeout to 'F' so clients never show an eternal spinner.
 * Run every few minutes; the list route's lazy check is the fast path.
 */
app.post('/receipt-parse-reaper', async (c) => {
  return runJob(c, 'receipt-parse-reaper', async () => {
    const { runReceiptParseReaper } = await import(
      '../jobs/receipt-maintenance.job'
    );
    const result = await runReceiptParseReaper();
    return { ...result };
  });
});

/**
 * Receipt orphaned-object sweep (receipt plan 1, 7.11): weekly backstop
 * deleting Storage objects whose receipt row no longer exists.
 */
app.post('/receipt-orphan-sweep', async (c) => {
  return runJob(c, 'receipt-orphan-sweep', async () => {
    const { runReceiptOrphanSweep } = await import(
      '../jobs/receipt-maintenance.job'
    );
    const result = await runReceiptOrphanSweep();
    return { ...result };
  });
});

/**
 * Durable storage-deletion drain (Fix A, receipt storage + contribution
 * integrity): delete queued receipt objects from Storage and remove the outbox
 * row only once Storage confirms; failed deletes stay queued with backoff and a
 * poison-pill cap. The no-permanent-orphans guarantee for budget / receipt /
 * account deletes. Run every few minutes; the weekly orphan sweep is the
 * defense-in-depth backstop.
 */
app.post('/storage-deletion-drain', async (c) => {
  return runJob(c, 'storage-deletion-drain', async () => {
    const { runStorageDeletionDrain } = await import(
      '../jobs/storage-deletion.job'
    );
    const result = await runStorageDeletionDrain();
    return {
      processed: result.processed,
      deleted: result.deleted,
      failed: result.failed,
      poisoned: result.poisoned,
      hasMore: result.hasMore,
    };
  });
});

/**
 * Cleanup old job execution logs
 */
app.post('/cleanup-job-logs', async (c) => {
  return runJob(c, 'cleanup-job-logs', async () => {
    const repo = createJobExecutionRepository();
    const result = await repo.cleanup(90, 180);

    return {
      succeededLogsDeleted: result.succeededDeleted,
      failedLogsDeleted: result.failedDeleted,
    };
  });
});

/**
 * Create bill-due digest notifications for the matching timezone cohort.
 * Hourly; only users whose current local hour equals their delivery hour
 * do any work, and the partial unique index (migration 068) makes reruns
 * and retries no-ops. Stats land in job_execution_log via runJob.
 */
app.post('/bill-due-digests', async (c) => {
  return runJob(c, 'bill-due-digests', async () => {
    const result = await runBillDueDigestJob();
    return {
      processed: result.processed,
      digestsCreated: result.digestsCreated,
      skipped: result.skipped,
      failed: result.failed,
      hasMore: result.hasMore,
    };
  });
});

/**
 * Year in Receipts announcement (Plan 2 2.0c, decision 5): one opt-in
 * receipt_recap_annual notification per user who has eligible receipts in the
 * year that just ended (current UTC year - 1). Idempotent per user per year.
 * The recaps themselves are generated on demand when opened; this only nudges.
 * Schedule: once in early January (e.g. Jan 2 at 17:00 UTC).
 */
app.post('/receipt-recap-announce', async (c) => {
  return runJob(c, 'receipt-recap-announce', async () => {
    const result = await runReceiptRecapAnnounceJob();
    return {
      year: result.year,
      processed: result.processed,
      announced: result.announced,
      skipped: result.skipped,
      failed: result.failed,
      hasMore: result.hasMore,
    };
  });
});

/**
 * Community price contribution (Plan 2 phase 2.5; incremental model, migration
 * 086): drain the shared_price_contribution_queue outbox, upserting/deleting
 * each changed receipt's eligible line-item facts in shared_price_facts. Work
 * scales with changed receipts, not the whole pool. Read only by the rollup
 * job. Schedule: off-peak daily (before the rollup job).
 */
app.post('/receipt-price-contribution', async (c) => {
  return runJob(c, 'receipt-price-contribution', async () => {
    const result = await runReceiptContributionJob();
    return {
      processed: result.processed,
      factsInserted: result.factsInserted,
      factsDeleted: result.factsDeleted,
      failed: result.failed,
      hasMore: result.hasMore,
    };
  });
});

/**
 * Community price contribution backstop (Plan 2.5 incremental model): weekly
 * safety net that drops facts whose contributor no longer exists (a deleted
 * account whose synchronous purge was missed). Keyed on user existence, not
 * sharing state. Schedule: weekly, off-peak.
 */
app.post('/receipt-price-contribution-backstop', async (c) => {
  return runJob(c, 'receipt-price-contribution-backstop', async () => {
    const { runReceiptContributionBackstop } = await import(
      '../jobs/receipt-maintenance.job'
    );
    const result = await runReceiptContributionBackstop();
    return {
      usersScanned: result.usersScanned,
      factsSwept: result.factsSwept,
    };
  });
});

/**
 * Community price rollup (Plan 2 phase 2.5; decisions 1/2/8): aggregate the
 * staging shared_price_facts into the published, k-anonymized
 * community_price_rollups (>= 20 distinct contributors per cell at every geo
 * level, MAD outlier trim, contributor quarantine, sticky atomic publish). The
 * ONLY reader of shared_price_facts. Schedule: off-peak daily, after the
 * contribution job.
 */
app.post('/receipt-price-rollup', async (c) => {
  return runJob(c, 'receipt-price-rollup', async () => {
    const result = await runReceiptRollupJob();
    return {
      factsRead: result.factsRead,
      cellsPublished: result.cellsPublished,
      contributorsStruck: result.contributorsStruck,
    };
  });
});

/**
 * US ZIP lookup sync for Community Prices: refreshes the static ZIP ->
 * city/state lookup table. The user only enters ZIP; the settings row stores
 * only ZIP, and read paths resolve city/state from this table when chart lookups
 * need fallback levels.
 * Schedule: monthly, before normal Community Prices jobs.
 */
app.post('/zip-code-sync', async (c) => {
  return runJob(c, 'zip-code-sync', async () => {
    const result = await runZipCodeSyncJob();
    return {
      checked: result.checked,
      skipped: result.skipped,
      imported: result.imported,
      reason: result.reason,
      sourceVersion: result.sourceVersion,
      rowsParsed: result.rowsParsed,
      rowsImported: result.rowsImported,
      etag: result.etag,
      lastModified: result.lastModified,
      contentHash: result.contentHash,
    };
  });
});

/**
 * Delete budget creation log entries older than 2 months
 * Since limits are monthly, older entries serve no purpose
 */
app.delete('/budget-creation-log', async (c) => {
  return runJob(c, 'budget-creation-log', async () => {
    const result = await runBudgetCreationLogCleanup();

    return { recordsDeleted: result.deletedCount };
  });
});

/**
 * Manage plaid_synced_transactions partitions
 * Creates future monthly partitions and drops partitions older than 12 months
 */
app.post('/plaid-partition-management', async (c) => {
  return runJob(c, 'plaid-partition-management', async () => {
    return await runPlaidPartitionManagement();
  });
});

// ============================================================================
// STATS AGGREGATION JOBS
// ============================================================================

/**
 * Hourly stats aggregation
 */
app.post('/stats-hourly', async (c) => {
  return runJob(c, 'stats-hourly', async () => {
    // Aggregate audit_logs and clean up old entries
    const { metrics, auditLogsDeleted } =
      await statsAggregationService.aggregateHourly();

    // Aggregate backend errors from GCloud Logs for the last hour
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const twoHoursAgo = new Date(hourAgo.getTime() - 60 * 60 * 1000);
    const errorResult = await gcloudLogsService.aggregateErrorCounts(
      twoHoursAgo,
      hourAgo,
    );

    // Store error count in stats_aggregates
    // row-security-ignore: Cron job - aggregating stats, protected by CRON_AUTH_TOKEN middleware
    await sql`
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
  });
});

/**
 * Daily stats aggregation
 */
app.post('/stats-daily', async (c) => {
  return runJob(c, 'stats-daily', async () => {
    const { metrics, cleanedUp } =
      await statsAggregationService.aggregateDaily();

    return {
      metricsAggregated: metrics,
      hourlyRecordsCleaned: cleanedUp,
    };
  });
});

/**
 * Weekly stats aggregation
 */
app.post('/stats-weekly', async (c) => {
  return runJob(c, 'stats-weekly', async () => {
    const { metrics, cleanedUp } =
      await statsAggregationService.aggregateWeekly();

    return {
      metricsAggregated: metrics,
      dailyRecordsCleaned: cleanedUp,
    };
  });
});

/**
 * Monthly stats aggregation
 */
app.post('/stats-monthly', async (c) => {
  return runJob(c, 'stats-monthly', async () => {
    const { metrics, cleanedUp } =
      await statsAggregationService.aggregateMonthly();

    return {
      metricsAggregated: metrics,
      weeklyRecordsCleaned: cleanedUp,
    };
  });
});

// ============================================================================
// SYNC JOBS
// ============================================================================

/**
 * Sync Google Fonts cache
 */
app.post('/sync-google-fonts', async (c) => {
  return runJob(c, 'sync-google-fonts', async () => {
    const apiKey = process.env.GOOGLE_FONTS_API_KEY;
    if (!apiKey) {
      throw new Error('GOOGLE_FONTS_API_KEY not configured');
    }

    const googleFontsRepo = createGoogleFontsRepository();
    const fontCount = await googleFontsRepo.syncFromGoogleApi(apiKey);

    return { fontsCached: fontCount };
  });
});

// ============================================================================
// PADDLE RECONCILIATION
// ============================================================================

/**
 * Paddle transaction reconciliation
 */
app.post('/paddle-reconciliation', async (c) => {
  return runJob(c, 'paddle-reconciliation', async () => {
    const result = await runPaddleReconciliation();

    return {
      transactionsFound: result.processed + result.skipped + result.failed,
      transactionsProcessed: result.processed,
      transactionsSkipped: result.skipped,
      transactionsFailed: result.failed,
      errors: result.errors.length > 0 ? result.errors : undefined,
    };
  });
});

// ============================================================================
// CI/CD HOOKS
// ============================================================================

/**
 * Register a new app version after deployment
 *
 * Note: This is a CI/CD hook, not a scheduled job, so it doesn't use runJob.
 * It's called once per deployment, not on a schedule.
 */
app.post('/register-app-version', async (c) => {
  try {
    const body = await c.req.json();
    const parsed = RegisterAppVersionRequestSchema.safeParse(body);

    if (!parsed.success) {
      return c.json(
        { error: 'Invalid request', details: parsed.error.flatten() },
        400,
      );
    }

    const { version, releaseNotes } = parsed.data;

    console.log(`[CI/CD] Registering app version: ${version}`);

    const appUpdateRepo = createAppUpdateRepository();
    const updateId = await appUpdateRepo.registerVersion(version, releaseNotes);

    console.log(
      `[CI/CD] App version ${version} registered with ID: ${updateId}`,
    );

    // Broadcast app-update event to ALL connected users via Redis Pub/Sub
    const event = createAppUpdateChangeEvent(version, releaseNotes);
    try {
      await redisService.publish('data-changes', event);
      console.log(
        `[CI/CD] App update event published to Redis for version ${version}`,
      );
    } catch (error) {
      console.error('[CI/CD] Failed to publish app update event:', error);
      // Don't fail the request - version was registered successfully
    }

    return c.json({
      success: true,
      version,
      updateId,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[CI/CD] Error registering app version:', error);
    return c.json(
      {
        error: 'Failed to register app version',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default app;
