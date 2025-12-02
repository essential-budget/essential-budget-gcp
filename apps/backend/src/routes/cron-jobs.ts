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
 */

import { Hono } from 'hono';
import { sql } from '../db/config';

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

export default app;
