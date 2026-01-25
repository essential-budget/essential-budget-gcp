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
 */

import { Hono } from 'hono';
import { sql } from '../db/config';
import { statsAggregationService } from '../services/stats-aggregation';
import { gcloudLogsService } from '../services/gcloud-logs';
import { redisService } from '../services/redis';
import { createGoogleFontsRepository, createAppUpdateRepository } from '../repositories';
import { RegisterAppVersionRequestSchema } from '@my-eb-app/shared/schemas';
import { createAppUpdateChangeEvent } from '../types/events';
import { runPaddleReconciliation } from '../jobs/paddle-reconciliation.job';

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

  if (authHeader !== expectedAuth) {
    console.warn('[Cron Jobs] Unauthorized cron job attempt');
    return c.json({ error: 'Unauthorized' }, 401);
  }

  await next();
});

/**
 * Delete inactive accounts (12+ months without login, 30-day grace period)
 *
 * Process:
 * 1. Find accounts inactive for 12+ months
 * 2. Send warning email if not already sent (30 days before deletion)
 * 3. Delete accounts that received warning 30+ days ago
 *
 * Note: Accounts with active premium subscriptions or manual_premium_override are never deleted
 */
app.delete('/inactive-accounts', async (c) => {
  try {
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);

    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // Find accounts to warn (12 months inactive, no warning sent yet)
    // row-security-ignore: Cron job - system operation, protected by CRON_AUTH_TOKEN middleware
    const accountsToWarn = await sql`
      SELECT id, email, display_name, last_login
      FROM users
      WHERE last_login < ${twelveMonthsAgo}
        AND deletion_warning_sent_at IS NULL
        AND manual_premium_override = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions
          WHERE user_id = users.id
            AND status IN ('active')
        )
    `;

    // Mark warning as sent (actual email sending would happen here in production)
    if (accountsToWarn.length > 0) {
      const userIds = accountsToWarn.map((u) => u.id);
      // row-security-ignore: Cron job - updating users from filtered query results above
      await sql`
        UPDATE users
        SET deletion_warning_sent_at = NOW()
        WHERE id = ANY(${userIds}::UUID[])
      `;

      console.log(
        `[Cron] Marked ${accountsToWarn.length} accounts for deletion warning`,
      );
      // TODO: Send actual warning emails via email service
    }

    // Find accounts to delete (warned 30+ days ago)
    // row-security-ignore: Cron job - system operation, protected by CRON_AUTH_TOKEN middleware
    const accountsToDelete = await sql`
      SELECT id, email, display_name, last_login, deletion_warning_sent_at
      FROM users
      WHERE deletion_warning_sent_at < ${thirtyDaysAgo}
        AND manual_premium_override = FALSE
        AND NOT EXISTS (
          SELECT 1 FROM subscriptions
          WHERE user_id = users.id
            AND status IN ('active')
        )
    `;

    // Delete accounts and all associated data
    // Note: Foreign key constraints with ON DELETE CASCADE automatically delete:
    //   - budgets (and all child data: items, categories, accounts, item_event_changes, history)
    //   - ai_usage
    //   - user_settings
    //   - subscriptions
    //   - All other user-related tables with CASCADE configured
    let deletedCount = 0;
    for (const user of accountsToDelete) {
      await sql.begin(async (tx) => {
        await tx`DELETE FROM users WHERE id = ${user.id}`;

        deletedCount++;
        console.log(
          `[Cron] Deleted inactive account: ${user.email} (last login: ${user.last_login})`,
        );
      });
    }

    return c.json({
      success: true,
      accountsWarned: accountsToWarn.length,
      accountsDeleted: deletedCount,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error deleting inactive accounts:', error);
    return c.json(
      {
        error: 'Failed to delete inactive accounts',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Delete transaction hashes older than 90 days
 *
 * Removes old transaction hashes used for deduplication.
 * Schedule: Daily at 4:00 AM UTC
 *
 * Retention: 90 days (sufficient for re-upload detection within typical billing cycles)
 */
app.delete('/transaction-hashes', async (c) => {
  try {
    // row-security-ignore: Cron job - calling cleanup function, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`SELECT fn_cleanup_old_transaction_hashes(90)`;
    const deletedCount = result[0].fn_cleanup_old_transaction_hashes;

    console.log(
      `[Cron] Deleted ${deletedCount} transaction hashes older than 90 days`,
    );

    return c.json({
      success: true,
      recordsDeleted: deletedCount,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error deleting transaction hashes:', error);
    return c.json(
      {
        error: 'Failed to delete transaction hashes',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Delete AI usage metadata older than 30 days
 *
 * Deletes AI processing metadata (job IDs, timestamps, token counts, costs)
 * but never the AI inputs/outputs (those are never stored).
 *
 * Retention: 30 days per privacy policy
 */
app.delete('/ai-metadata', async (c) => {
  try {
    const thirtyDaysAgo = new Date();
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    // row-security-ignore: Cron job - system cleanup operation, protected by CRON_AUTH_TOKEN middleware
    const result = await sql`
      DELETE FROM ai_usage
      WHERE created_at < ${thirtyDaysAgo}
      RETURNING id
    `;

    const deletedCount = result.length;

    console.log(
      `[Cron] Deleted ${deletedCount} AI usage records older than 30 days`,
    );

    return c.json({
      success: true,
      recordsDeleted: deletedCount,
      cutoffDate: thirtyDaysAgo.toISOString(),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error deleting AI metadata:', error);
    return c.json(
      {
        error: 'Failed to delete AI metadata',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

// ============================================
// Stats Aggregation Cron Jobs
// ============================================

/**
 * Hourly stats aggregation
 *
 * - Aggregates audit_logs to hourly stats in stats_aggregates
 * - Cleans up old audit_logs (48h retention)
 * - Aggregates backend errors from GCloud Logs
 *
 * Schedule: Every hour at :05 (to allow current hour data to settle)
 */
app.post('/stats-hourly', async (c) => {
  try {
    console.log('[Cron] Starting hourly stats aggregation...');

    // Aggregate audit_logs and clean up old entries
    const { metrics, auditLogsDeleted } = await statsAggregationService.aggregateHourly();

    // Aggregate backend errors from GCloud Logs for the last hour
    const hourAgo = new Date(Date.now() - 60 * 60 * 1000);
    const twoHoursAgo = new Date(hourAgo.getTime() - 60 * 60 * 1000);
    const errorResult = await gcloudLogsService.aggregateErrorCounts(twoHoursAgo, hourAgo);

    // Store error count in stats_aggregates
    // row-security-ignore: Cron job - aggregating stats, protected by CRON_AUTH_TOKEN middleware
    await sql`
      INSERT INTO stats_aggregates (period_type, period_start, metric_type, count)
      VALUES ('hourly', ${twoHoursAgo.toISOString()}, 'backend_error', ${errorResult.count})
      ON CONFLICT (period_type, period_start, metric_type)
      DO UPDATE SET count = ${errorResult.count}, updated_at = now()
    `;

    console.log(`[Cron] Hourly aggregation complete: ${metrics} metrics, ${errorResult.count} errors, ${auditLogsDeleted} old audit logs deleted`);

    return c.json({
      success: true,
      metricsAggregated: metrics,
      errorsAggregated: errorResult.count,
      auditLogsDeleted,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error in hourly stats aggregation:', error);
    return c.json(
      {
        error: 'Failed to aggregate hourly stats',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Daily stats aggregation
 *
 * - Aggregates hourly stats to daily in stats_aggregates
 * - Cleans up hourly stats older than 7 days
 *
 * Schedule: Daily at 00:15 UTC
 */
app.post('/stats-daily', async (c) => {
  try {
    console.log('[Cron] Starting daily stats aggregation...');

    const { metrics, cleanedUp } = await statsAggregationService.aggregateDaily();

    console.log(`[Cron] Daily aggregation complete: ${metrics} metrics, ${cleanedUp} hourly records cleaned`);

    return c.json({
      success: true,
      metricsAggregated: metrics,
      hourlyRecordsCleaned: cleanedUp,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error in daily stats aggregation:', error);
    return c.json(
      {
        error: 'Failed to aggregate daily stats',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Weekly stats aggregation
 *
 * - Aggregates daily stats to weekly in stats_aggregates
 * - Cleans up daily stats older than 90 days
 *
 * Schedule: Monday at 01:00 UTC
 */
app.post('/stats-weekly', async (c) => {
  try {
    console.log('[Cron] Starting weekly stats aggregation...');

    const { metrics, cleanedUp } = await statsAggregationService.aggregateWeekly();

    console.log(`[Cron] Weekly aggregation complete: ${metrics} metrics, ${cleanedUp} daily records cleaned`);

    return c.json({
      success: true,
      metricsAggregated: metrics,
      dailyRecordsCleaned: cleanedUp,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error in weekly stats aggregation:', error);
    return c.json(
      {
        error: 'Failed to aggregate weekly stats',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Cleanup revoked themes and icon sets
 *
 * Deletes revoked, non-public themes and icon sets that have been
 * unreferenced (not used by any budget) for 30+ days.
 *
 * The unreferenced_at timestamp is automatically tracked by database triggers
 * when budgets are updated/deleted and no longer reference the theme/icon set.
 *
 * Schedule: Daily at 5:00 AM UTC
 */
app.delete('/revoked-resources', async (c) => {
  try {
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

    // Log summary
    console.log(
      `[Cron] Cleaned up revoked resources: ${deletedThemes.length} themes, ${deletedIconSets.length} icon sets`,
    );

    // Log details for audit purposes
    if (deletedThemes.length > 0) {
      console.log(
        `[Cron] Deleted themes: ${deletedThemes.map((t) => `${t.name} (${t.id})`).join(', ')}`,
      );
    }
    if (deletedIconSets.length > 0) {
      console.log(
        `[Cron] Deleted icon sets: ${deletedIconSets.map((s) => `${s.name} (${s.id})`).join(', ')}`,
      );
    }

    return c.json({
      success: true,
      themesDeleted: deletedThemes.length,
      iconSetsDeleted: deletedIconSets.length,
      cutoffDate: thirtyDaysAgo.toISOString(),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error cleaning up revoked resources:', error);
    return c.json(
      {
        error: 'Failed to clean up revoked resources',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Monthly stats aggregation
 *
 * - Aggregates daily stats to monthly in stats_aggregates
 * - Finalizes MAU/MAB from Redis HyperLogLog
 * - Cleans up weekly stats older than 1 year
 *
 * Schedule: 1st of month at 02:00 UTC
 */
app.post('/stats-monthly', async (c) => {
  try {
    console.log('[Cron] Starting monthly stats aggregation...');

    const { metrics, cleanedUp } = await statsAggregationService.aggregateMonthly();

    console.log(`[Cron] Monthly aggregation complete: ${metrics} metrics, ${cleanedUp} weekly records cleaned`);

    return c.json({
      success: true,
      metricsAggregated: metrics,
      weeklyRecordsCleaned: cleanedUp,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error in monthly stats aggregation:', error);
    return c.json(
      {
        error: 'Failed to aggregate monthly stats',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Sync Google Fonts cache
 *
 * Fetches the full list of Google Fonts from the Google Fonts API
 * and updates the local cache table for font name validation.
 *
 * Schedule: Daily at 6:00 AM UTC
 */
app.post('/sync-google-fonts', async (c) => {
  try {
    console.log('[Cron] Starting Google Fonts sync...');

    const apiKey = process.env.GOOGLE_FONTS_API_KEY;
    if (!apiKey) {
      console.error('[Cron] GOOGLE_FONTS_API_KEY not configured');
      return c.json({ error: 'GOOGLE_FONTS_API_KEY not configured' }, 500);
    }

    const googleFontsRepo = createGoogleFontsRepository();
    const fontCount = await googleFontsRepo.syncFromGoogleApi(apiKey);

    console.log(`[Cron] Google Fonts sync complete: ${fontCount} fonts cached`);

    return c.json({
      success: true,
      fontsCached: fontCount,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Error syncing Google Fonts:', error);
    return c.json(
      {
        error: 'Failed to sync Google Fonts',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

// ============================================
// Paddle Reconciliation
// ============================================

/**
 * Paddle transaction reconciliation
 *
 * Fetches all transactions from Paddle API that were updated since last sync
 * and processes any that were missed by webhooks.
 *
 * Schedule: Every hour at :30 (offset from other jobs)
 */
app.post('/paddle-reconciliation', async (c) => {
  try {
    console.log('[Cron] Starting Paddle reconciliation job...');

    const result = await runPaddleReconciliation();

    console.log(`[Cron] Paddle reconciliation complete: ${result.processed} processed, ${result.skipped} skipped, ${result.failed} failed`);

    return c.json({
      success: true,
      ...result,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Cron] Paddle reconciliation job failed:', error);
    return c.json(
      {
        error: 'Failed to run Paddle reconciliation',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

// ============================================
// CI/CD Hooks
// ============================================

/**
 * Register a new app version after deployment
 *
 * Called by CI/CD pipeline after successful deployment to notify users
 * of the new version. Creates an app_updates record that will be merged
 * with user notifications.
 *
 * Request body:
 * - version: Semantic version string (e.g., "1.2.3")
 * - releaseNotes: Optional release notes/changelog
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

    console.log(`[CI/CD] App version ${version} registered with ID: ${updateId}`);

    // Broadcast app-update event to ALL connected users via Redis Pub/Sub
    // This will be received by all backend instances and sent to all connected SSE clients
    const event = createAppUpdateChangeEvent(version, releaseNotes);
    try {
      await redisService.publish('data-changes', event);
      console.log(`[CI/CD] App update event published to Redis for version ${version}`);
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
