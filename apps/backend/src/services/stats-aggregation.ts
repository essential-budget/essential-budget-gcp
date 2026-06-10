/**
 * Stats Aggregation Service
 *
 * Handles periodic aggregation of audit data into stats_aggregates table.
 * Called by cron jobs to maintain pre-aggregated statistics.
 *
 * Aggregation levels:
 * - Hourly: audit_logs → stats_aggregates (retained 7 days)
 * - Daily: hourly → daily (retained 90 days)
 * - Weekly: daily → weekly (retained 1 year)
 * - Monthly: daily → monthly (retained forever)
 */

import { sql } from '../db/config';
import { statsRedisService } from './stats-redis';

// Metric types for aggregation
type MetricType =
  | 'user_login'
  | 'user_signup'
  | 'budget_created'
  | 'budget_accessed'
  | 'mau'
  | 'mab'
  | 'backend_error';

/**
 * Stats Aggregation Service
 */
export class StatsAggregationService {
  /**
   * Aggregate the last hour's data from audit_logs to stats_aggregates
   * Should run every hour at :05
   */
  public async aggregateHourly(): Promise<{
    metrics: number;
    auditLogsDeleted: number;
  }> {
    console.log('[StatsAggregation] Starting hourly aggregation...');

    // Calculate the hour to aggregate (previous hour)
    const now = new Date();
    const hourStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        now.getUTCHours() - 1,
        0,
        0,
        0,
      ),
    );
    const hourEnd = new Date(hourStart.getTime() + 60 * 60 * 1000);

    // Aggregate each metric type from audit_logs
    const metricsToAggregate: Array<{
      action: string;
      metricType: MetricType;
    }> = [
      { action: 'user_login', metricType: 'user_login' },
      { action: 'user_signup', metricType: 'user_signup' },
      { action: 'budget_created', metricType: 'budget_created' },
      { action: 'budget_accessed', metricType: 'budget_accessed' },
    ];

    let metricsAggregated = 0;

    for (const { action, metricType } of metricsToAggregate) {
      // Count events in the hour
      // row-security-ignore: Internal service called by cron jobs, aggregating stats across all users
      const result = await sql<[{ count: string; unique_count: string }]>`
        SELECT
          COUNT(*) as count,
          COUNT(DISTINCT user_id) as unique_count
        FROM audit_logs
        WHERE action = ${action}
          AND created_at >= ${hourStart.toISOString()}
          AND created_at < ${hourEnd.toISOString()}
      `;

      const count = parseInt(result[0]?.count || '0', 10);
      const uniqueCount = parseInt(result[0]?.unique_count || '0', 10);

      // Upsert into stats_aggregates
      // row-security-ignore: Internal service called by cron jobs, writing to stats_aggregates
      await sql`
        INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
        VALUES ('hourly', ${hourStart.toISOString()}, ${metricType}, ${count}, ${uniqueCount})
        ON CONFLICT (period_type, period_start, metric_type)
        DO UPDATE SET count = ${count}, unique_count = ${uniqueCount}, updated_at = now()
      `;

      metricsAggregated++;
    }

    // Clean up old audit_logs (48h retention)
    // row-security-ignore: Internal service called by cron jobs, cleanup function
    const cleanupResult = await sql<[{ fn_cleanup_old_audit_logs: string }]>`
      SELECT fn_cleanup_old_audit_logs(48)
    `;
    const auditLogsDeleted = parseInt(
      cleanupResult[0]?.fn_cleanup_old_audit_logs || '0',
      10,
    );

    console.log(
      `[StatsAggregation] Hourly aggregation complete: ${metricsAggregated} metrics, ${auditLogsDeleted} old audit logs deleted`,
    );

    return { metrics: metricsAggregated, auditLogsDeleted };
  }

  /**
   * Aggregate hourly data into daily stats
   * Should run daily at 00:15 UTC
   */
  public async aggregateDaily(): Promise<{
    metrics: number;
    cleanedUp: number;
  }> {
    console.log('[StatsAggregation] Starting daily aggregation...');

    // Calculate yesterday's date range
    const now = new Date();
    const dayStart = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - 1,
        0,
        0,
        0,
        0,
      ),
    );
    const dayEnd = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate(),
        0,
        0,
        0,
        0,
      ),
    );

    // Aggregate hourly → daily for each metric type
    const metricTypes: MetricType[] = [
      'user_login',
      'user_signup',
      'budget_created',
      'budget_accessed',
    ];

    let metricsAggregated = 0;

    for (const metricType of metricTypes) {
      // row-security-ignore: Internal service called by cron jobs, aggregating stats
      const result = await sql<[{ total_count: string; max_unique: string }]>`
        SELECT
          COALESCE(SUM(count), 0) as total_count,
          COALESCE(MAX(unique_count), 0) as max_unique
        FROM stats_aggregates
        WHERE period_type = 'hourly'
          AND metric_type = ${metricType}
          AND period_start >= ${dayStart.toISOString()}
          AND period_start < ${dayEnd.toISOString()}
      `;

      const count = parseInt(result[0]?.total_count || '0', 10);
      const uniqueCount = parseInt(result[0]?.max_unique || '0', 10);

      // row-security-ignore: Internal service called by cron jobs, writing to stats_aggregates
      await sql`
        INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
        VALUES ('daily', ${dayStart.toISOString()}, ${metricType}, ${count}, ${uniqueCount})
        ON CONFLICT (period_type, period_start, metric_type)
        DO UPDATE SET count = ${count}, unique_count = ${uniqueCount}, updated_at = now()
      `;

      metricsAggregated++;
    }

    // Clean up old hourly aggregates (> 7 days)
    // row-security-ignore: Internal service called by cron jobs, cleanup operation
    const cleanupResult = await sql<[{ count: string }]>`
      WITH deleted AS (
        DELETE FROM stats_aggregates
        WHERE period_type = 'hourly'
          AND period_start < now() - interval '7 days'
        RETURNING 1
      )
      SELECT COUNT(*) as count FROM deleted
    `;

    const cleanedUp = parseInt(cleanupResult[0]?.count || '0', 10);

    console.log(
      `[StatsAggregation] Daily aggregation complete: ${metricsAggregated} metrics, ${cleanedUp} hourly records cleaned`,
    );

    return { metrics: metricsAggregated, cleanedUp };
  }

  /**
   * Aggregate daily data into weekly stats
   * Should run Monday at 01:00 UTC
   */
  public async aggregateWeekly(): Promise<{
    metrics: number;
    cleanedUp: number;
  }> {
    console.log('[StatsAggregation] Starting weekly aggregation...');

    // Calculate last week's date range (Monday to Sunday)
    const now = new Date();
    const dayOfWeek = now.getUTCDay();
    const daysToLastMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const lastMonday = new Date(
      Date.UTC(
        now.getUTCFullYear(),
        now.getUTCMonth(),
        now.getUTCDate() - daysToLastMonday - 7,
        0,
        0,
        0,
        0,
      ),
    );
    const thisSunday = new Date(lastMonday.getTime() + 7 * 24 * 60 * 60 * 1000);

    const metricTypes: MetricType[] = [
      'user_login',
      'user_signup',
      'budget_created',
      'budget_accessed',
    ];

    let metricsAggregated = 0;

    for (const metricType of metricTypes) {
      // row-security-ignore: Internal service called by cron jobs, aggregating stats
      const result = await sql<[{ total_count: string; max_unique: string }]>`
        SELECT
          COALESCE(SUM(count), 0) as total_count,
          COALESCE(MAX(unique_count), 0) as max_unique
        FROM stats_aggregates
        WHERE period_type = 'daily'
          AND metric_type = ${metricType}
          AND period_start >= ${lastMonday.toISOString()}
          AND period_start < ${thisSunday.toISOString()}
      `;

      const count = parseInt(result[0]?.total_count || '0', 10);
      const uniqueCount = parseInt(result[0]?.max_unique || '0', 10);

      // row-security-ignore: Internal service called by cron jobs, writing to stats_aggregates
      await sql`
        INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
        VALUES ('weekly', ${lastMonday.toISOString()}, ${metricType}, ${count}, ${uniqueCount})
        ON CONFLICT (period_type, period_start, metric_type)
        DO UPDATE SET count = ${count}, unique_count = ${uniqueCount}, updated_at = now()
      `;

      metricsAggregated++;
    }

    // Clean up old daily aggregates (> 90 days)
    // row-security-ignore: Internal service called by cron jobs, cleanup operation
    const cleanupResult = await sql<[{ count: string }]>`
      WITH deleted AS (
        DELETE FROM stats_aggregates
        WHERE period_type = 'daily'
          AND period_start < now() - interval '90 days'
        RETURNING 1
      )
      SELECT COUNT(*) as count FROM deleted
    `;

    const cleanedUp = parseInt(cleanupResult[0]?.count || '0', 10);

    console.log(
      `[StatsAggregation] Weekly aggregation complete: ${metricsAggregated} metrics, ${cleanedUp} daily records cleaned`,
    );

    return { metrics: metricsAggregated, cleanedUp };
  }

  /**
   * Aggregate daily data into monthly stats and finalize MAU/MAB from Redis HLL
   * Should run on 1st of month at 02:00 UTC
   */
  public async aggregateMonthly(): Promise<{
    metrics: number;
    cleanedUp: number;
  }> {
    console.log('[StatsAggregation] Starting monthly aggregation...');

    // Calculate last month's date range
    const now = new Date();
    const monthStart = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1, 0, 0, 0, 0),
    );
    const monthEnd = new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
    );

    const metricTypes: MetricType[] = [
      'user_login',
      'user_signup',
      'budget_created',
      'budget_accessed',
    ];

    let metricsAggregated = 0;

    for (const metricType of metricTypes) {
      // row-security-ignore: Internal service called by cron jobs, aggregating stats
      const result = await sql<[{ total_count: string; max_unique: string }]>`
        SELECT
          COALESCE(SUM(count), 0) as total_count,
          COALESCE(MAX(unique_count), 0) as max_unique
        FROM stats_aggregates
        WHERE period_type = 'daily'
          AND metric_type = ${metricType}
          AND period_start >= ${monthStart.toISOString()}
          AND period_start < ${monthEnd.toISOString()}
      `;

      const count = parseInt(result[0]?.total_count || '0', 10);
      const uniqueCount = parseInt(result[0]?.max_unique || '0', 10);

      // row-security-ignore: Internal service called by cron jobs, writing to stats_aggregates
      await sql`
        INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
        VALUES ('monthly', ${monthStart.toISOString()}, ${metricType}, ${count}, ${uniqueCount})
        ON CONFLICT (period_type, period_start, metric_type)
        DO UPDATE SET count = ${count}, unique_count = ${uniqueCount}, updated_at = now()
      `;

      metricsAggregated++;
    }

    // Finalize MAU from Redis HLL
    const yearMonth = `${monthStart.getUTCFullYear()}${String(monthStart.getUTCMonth() + 1).padStart(2, '0')}`;
    const mau = await statsRedisService.getUniqueCount('mau', yearMonth);
    const mab = await statsRedisService.getUniqueCount('mab', yearMonth);

    // row-security-ignore: Internal service called by cron jobs, writing MAU/MAB stats
    await sql`
      INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
      VALUES ('monthly', ${monthStart.toISOString()}, 'mau', ${mau}, ${mau})
      ON CONFLICT (period_type, period_start, metric_type)
      DO UPDATE SET count = ${mau}, unique_count = ${mau}, updated_at = now()
    `;

    // row-security-ignore: Internal service called by cron jobs, writing MAU/MAB stats
    await sql`
      INSERT INTO stats_aggregates (period_type, period_start, metric_type, count, unique_count)
      VALUES ('monthly', ${monthStart.toISOString()}, 'mab', ${mab}, ${mab})
      ON CONFLICT (period_type, period_start, metric_type)
      DO UPDATE SET count = ${mab}, unique_count = ${mab}, updated_at = now()
    `;

    metricsAggregated += 2;

    // Clean up old weekly aggregates (> 1 year)
    // row-security-ignore: Internal service called by cron jobs, cleanup operation
    const cleanupResult = await sql<[{ count: string }]>`
      WITH deleted AS (
        DELETE FROM stats_aggregates
        WHERE period_type = 'weekly'
          AND period_start < now() - interval '1 year'
        RETURNING 1
      )
      SELECT COUNT(*) as count FROM deleted
    `;

    const cleanedUp = parseInt(cleanupResult[0]?.count || '0', 10);

    console.log(
      `[StatsAggregation] Monthly aggregation complete: ${metricsAggregated} metrics (incl MAU=${mau}, MAB=${mab}), ${cleanedUp} weekly records cleaned`,
    );

    return { metrics: metricsAggregated, cleanedUp };
  }

  /**
   * Get aggregated stats for a metric type and time ranges
   */
  public async getAggregatedStats(metricType: MetricType): Promise<{
    lastHour: number;
    lastDay: number;
    lastWeek: number;
    lastMonth: number;
    lastYear: number;
  }> {
    const now = new Date();

    // Last hour - sum of last 2 hourly aggregates (to ensure we have data)
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const hourResult = await sql<[{ count: string }]>`
      SELECT COALESCE(SUM(count), 0) as count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND period_type = 'hourly'
        AND period_start >= ${new Date(now.getTime() - 2 * 60 * 60 * 1000).toISOString()}
    `;

    // Last day - sum of hourly or most recent daily
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const dayResult = await sql<[{ count: string }]>`
      SELECT COALESCE(SUM(count), 0) as count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND period_type = 'hourly'
        AND period_start >= ${new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()}
    `;

    // Last week - sum of last 7 daily aggregates
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const weekResult = await sql<[{ count: string }]>`
      SELECT COALESCE(SUM(count), 0) as count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND period_type = 'daily'
        AND period_start >= ${new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString()}
    `;

    // Last month - sum of last 30 daily aggregates
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const monthResult = await sql<[{ count: string }]>`
      SELECT COALESCE(SUM(count), 0) as count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND period_type = 'daily'
        AND period_start >= ${new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString()}
    `;

    // Last year - sum of weekly + remaining daily aggregates
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const yearResult = await sql<[{ count: string }]>`
      SELECT COALESCE(SUM(count), 0) as count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND (
          (period_type = 'weekly' AND period_start >= ${new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()})
          OR
          (period_type = 'monthly' AND period_start >= ${new Date(now.getTime() - 365 * 24 * 60 * 60 * 1000).toISOString()})
        )
    `;

    return {
      lastHour: parseInt(hourResult[0]?.count || '0', 10),
      lastDay: parseInt(dayResult[0]?.count || '0', 10),
      lastWeek: parseInt(weekResult[0]?.count || '0', 10),
      lastMonth: parseInt(monthResult[0]?.count || '0', 10),
      lastYear: parseInt(yearResult[0]?.count || '0', 10),
    };
  }

  /**
   * Get monthly active stats for the last N months
   */
  public async getMonthlyStats(
    metricType: 'mau' | 'mab',
    months: number = 12,
  ): Promise<Array<{ year: number; month: number; count: number }>> {
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const result = await sql<Array<{ period_start: string; count: string }>>`
      SELECT period_start, count
      FROM stats_aggregates
      WHERE metric_type = ${metricType}
        AND period_type = 'monthly'
      ORDER BY period_start DESC
      LIMIT ${months}
    `;

    return result.map((row) => {
      const date = new Date(row.period_start);
      return {
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        count: parseInt(row.count, 10),
      };
    });
  }

  /**
   * Get weekly totals for errors (last N weeks)
   */
  public async getWeeklyErrorTotals(
    weeks: number = 4,
  ): Promise<Array<{ weekStart: string; count: number }>> {
    // row-security-ignore: Internal service called by admin stats endpoint, reading aggregated data
    const result = await sql<Array<{ period_start: string; count: string }>>`
      SELECT period_start, count
      FROM stats_aggregates
      WHERE metric_type = 'backend_error'
        AND period_type = 'weekly'
      ORDER BY period_start DESC
      LIMIT ${weeks}
    `;

    return result.map((row) => ({
      weekStart: new Date(row.period_start).toISOString().split('T')[0],
      count: parseInt(row.count, 10),
    }));
  }
}

export const statsAggregationService = new StatsAggregationService();
