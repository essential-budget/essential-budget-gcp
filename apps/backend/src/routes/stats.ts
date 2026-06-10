/**
 * Stats API Route
 *
 * Provides comprehensive analytics on user activity, budget usage, and backend errors.
 * Secured with the same API key as sys-check via requireSysCheckKey middleware.
 *
 * GET /api/stats-8k4m2n
 */

import { Hono } from 'hono';
import { sql } from '../db/config';
import {
  statsRedisService,
  type StatsResponse,
  type DatabaseHealth,
} from '../services/stats-redis';
import { statsAggregationService } from '../services/stats-aggregation';
import { gcloudLogsService } from '../services/gcloud-logs';
import { requireSysCheckKey } from '../middleware/auth';
import { sseManager } from '../services/sse-manager';

const app = new Hono();

/**
 * Stats endpoint - returns comprehensive analytics
 * Secured with requireSysCheckKey middleware (validates X-Sys-Check-Key header)
 *
 * Query params:
 * - skipStorage=true: Skip slow storage queries (pg_database_size, pg_total_relation_size)
 *                     Reduces response time from ~500ms to ~10ms
 */
app.get('/stats-8k4m2n', requireSysCheckKey, async (c) => {
  // Check for skipStorage query param
  const skipStorage = c.req.query('skipStorage') === 'true';

  try {
    // Check cache first (60s TTL) - only if not skipping storage
    // (skipStorage requests should always be fast, no need to cache)
    if (!skipStorage) {
      const cached = await statsRedisService.getCachedStatsResponse();
      if (cached) {
        return c.json(cached);
      }
    }

    // Build response from multiple sources
    const [users, budgets, errors, database, redis] = await Promise.all([
      getUserStats(),
      getBudgetStats(),
      getErrorStats(),
      getDatabaseHealth(skipStorage),
      statsRedisService.getRedisHealth(),
    ]);

    const response: StatsResponse = {
      timestamp: new Date().toISOString(),
      users,
      budgets,
      errors,
      infrastructure: {
        database,
        redis,
      },
    };

    // Cache the response
    await statsRedisService.cacheStatsResponse(response);

    return c.json(response);
  } catch (error) {
    console.error('[Stats] Error building stats response:', error);
    return c.json(
      {
        error: 'Failed to generate stats',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

/**
 * Get user activity stats
 */
async function getUserStats(): Promise<StatsResponse['users']> {
  // Get signups from users table (real-time for last hour, aggregates for older)
  const signups = await getSignupStats();

  // Get logins from Redis (real-time) + stats_aggregates (historical)
  const logins = await getLoginStats();

  // Get MAU from Redis HLL (current month) + stats_aggregates (past months)
  const monthlyActive = await getMAUStats();

  return {
    signups,
    logins,
    monthlyActive,
  };
}

/**
 * Get signup stats
 */
async function getSignupStats(): Promise<StatsResponse['users']['signups']> {
  const now = new Date();

  // Last hour - direct query from users table
  // row-security-ignore: Admin stats endpoint, protected by requireSysCheckKey middleware
  const hourResult = await sql<[{ count: string }]>`
    SELECT COUNT(*) as count
    FROM users
    WHERE created_at >= ${new Date(now.getTime() - 60 * 60 * 1000).toISOString()}
  `;

  // Last day
  // row-security-ignore: Admin stats endpoint, protected by requireSysCheckKey middleware
  const dayResult = await sql<[{ count: string }]>`
    SELECT COUNT(*) as count
    FROM users
    WHERE created_at >= ${new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()}
  `;

  // For week/month/year, use stats_aggregates
  const aggregates =
    await statsAggregationService.getAggregatedStats('user_signup');

  return {
    lastHour: parseInt(hourResult[0]?.count || '0', 10),
    lastDay: parseInt(dayResult[0]?.count || '0', 10),
    lastWeek:
      aggregates.lastWeek || parseInt(dayResult[0]?.count || '0', 10) * 7,
    lastMonth:
      aggregates.lastMonth || parseInt(dayResult[0]?.count || '0', 10) * 30,
    lastYear:
      aggregates.lastYear || parseInt(dayResult[0]?.count || '0', 10) * 365,
  };
}

/**
 * Get login stats
 */
async function getLoginStats(): Promise<StatsResponse['users']['logins']> {
  // Get real-time count from Redis minute buckets
  const lastHour = await statsRedisService.getRealtimeCount('user_login', 60);

  // Get historical from aggregates
  const aggregates =
    await statsAggregationService.getAggregatedStats('user_login');

  return {
    lastHour: lastHour || aggregates.lastHour,
    lastDay: aggregates.lastDay,
    lastWeek: aggregates.lastWeek,
    lastMonth: aggregates.lastMonth,
    lastYear: aggregates.lastYear,
  };
}

/**
 * Get MAU stats for last 12 months
 */
async function getMAUStats(): Promise<StatsResponse['users']['monthlyActive']> {
  // Get current month from Redis HLL
  const redisMAU = await statsRedisService.getMonthlyUniqueCounts('mau', 1);

  // Get past months from stats_aggregates
  const dbMAU = await statsAggregationService.getMonthlyStats('mau', 12);

  // Merge: use Redis for current month, DB for past months
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  const result: Array<{ year: number; month: number; count: number }> = [];

  // Add current month from Redis
  if (redisMAU.length > 0) {
    result.push(redisMAU[0]);
  }

  // Add past months from DB (skip current month if exists)
  for (const entry of dbMAU) {
    if (entry.year === currentYear && entry.month === currentMonth) {
      continue; // Skip - we already have Redis data
    }
    result.push(entry);
    if (result.length >= 12) break;
  }

  // Pad with zeros if we don't have 12 months of data
  while (result.length < 12) {
    const lastEntry = result[result.length - 1];
    let prevYear = lastEntry?.year || currentYear;
    let prevMonth = lastEntry?.month || currentMonth;

    prevMonth--;
    if (prevMonth === 0) {
      prevMonth = 12;
      prevYear--;
    }

    result.push({ year: prevYear, month: prevMonth, count: 0 });
  }

  return result.slice(0, 12);
}

/**
 * Get budget activity stats
 */
async function getBudgetStats(): Promise<StatsResponse['budgets']> {
  const created = await getBudgetCreatedStats();
  const accessed = await getBudgetAccessedStats();
  const monthlyActive = await getMABStats();

  return {
    created,
    accessed,
    monthlyActive,
  };
}

/**
 * Get budget created stats
 */
async function getBudgetCreatedStats(): Promise<
  StatsResponse['budgets']['created']
> {
  const now = new Date();

  // Last hour - direct query from budgets table
  // row-security-ignore: Admin stats endpoint, protected by requireSysCheckKey middleware
  const hourResult = await sql<[{ count: string }]>`
    SELECT COUNT(*) as count
    FROM budgets
    WHERE created_at >= ${new Date(now.getTime() - 60 * 60 * 1000).toISOString()}
  `;

  // Last day
  // row-security-ignore: Admin stats endpoint, protected by requireSysCheckKey middleware
  const dayResult = await sql<[{ count: string }]>`
    SELECT COUNT(*) as count
    FROM budgets
    WHERE created_at >= ${new Date(now.getTime() - 24 * 60 * 60 * 1000).toISOString()}
  `;

  // For week/month/year, use stats_aggregates
  const aggregates =
    await statsAggregationService.getAggregatedStats('budget_created');

  return {
    lastHour: parseInt(hourResult[0]?.count || '0', 10),
    lastDay: parseInt(dayResult[0]?.count || '0', 10),
    lastWeek:
      aggregates.lastWeek || parseInt(dayResult[0]?.count || '0', 10) * 7,
    lastMonth:
      aggregates.lastMonth || parseInt(dayResult[0]?.count || '0', 10) * 30,
    lastYear:
      aggregates.lastYear || parseInt(dayResult[0]?.count || '0', 10) * 365,
  };
}

/**
 * Get budget accessed stats
 */
async function getBudgetAccessedStats(): Promise<
  StatsResponse['budgets']['accessed']
> {
  // Get real-time count from Redis minute buckets
  const lastHour = await statsRedisService.getRealtimeCount(
    'budget_accessed',
    60,
  );

  // Get historical from aggregates
  const aggregates =
    await statsAggregationService.getAggregatedStats('budget_accessed');

  return {
    lastHour: lastHour || aggregates.lastHour,
    lastDay: aggregates.lastDay,
    lastWeek: aggregates.lastWeek,
    lastMonth: aggregates.lastMonth,
    lastYear: aggregates.lastYear,
  };
}

/**
 * Get MAB stats for last 12 months
 */
async function getMABStats(): Promise<
  StatsResponse['budgets']['monthlyActive']
> {
  // Get current month from Redis HLL
  const redisMAB = await statsRedisService.getMonthlyUniqueCounts('mab', 1);

  // Get past months from stats_aggregates
  const dbMAB = await statsAggregationService.getMonthlyStats('mab', 12);

  // Merge: use Redis for current month, DB for past months
  const now = new Date();
  const currentYear = now.getUTCFullYear();
  const currentMonth = now.getUTCMonth() + 1;

  const result: Array<{ year: number; month: number; count: number }> = [];

  // Add current month from Redis
  if (redisMAB.length > 0) {
    result.push(redisMAB[0]);
  }

  // Add past months from DB (skip current month if exists)
  for (const entry of dbMAB) {
    if (entry.year === currentYear && entry.month === currentMonth) {
      continue;
    }
    result.push(entry);
    if (result.length >= 12) break;
  }

  // Pad with zeros if we don't have 12 months of data
  while (result.length < 12) {
    const lastEntry = result[result.length - 1];
    let prevYear = lastEntry?.year || currentYear;
    let prevMonth = lastEntry?.month || currentMonth;

    prevMonth--;
    if (prevMonth === 0) {
      prevMonth = 12;
      prevYear--;
    }

    result.push({ year: prevYear, month: prevMonth, count: 0 });
  }

  return result.slice(0, 12);
}

/**
 * Get error stats
 */
async function getErrorStats(): Promise<StatsResponse['errors']> {
  // Get real-time counts from GCloud Logs (last hour)
  const realtimeCounts = await gcloudLogsService.getErrorCounts();

  // Get historical from aggregates
  const aggregates =
    await statsAggregationService.getAggregatedStats('backend_error');

  // Get weekly and monthly totals from aggregates
  const weeklyTotals = await statsAggregationService.getWeeklyErrorTotals(4);

  // Get monthly totals from stats_aggregates
  const monthlyTotals = await getMonthlyErrorTotals();

  // Get recent errors and top errors from GCloud Logs
  const [recent, topErrors] = await Promise.all([
    gcloudLogsService.getRecentErrors(20),
    gcloudLogsService.getTopErrors(24, 10),
  ]);

  return {
    counts: {
      last10mins: realtimeCounts.last10mins,
      last30mins: realtimeCounts.last30mins,
      lastHour: realtimeCounts.lastHour || aggregates.lastHour,
      lastDay: aggregates.lastDay,
      lastWeek: aggregates.lastWeek,
      lastMonth: aggregates.lastMonth,
      lastYear: aggregates.lastYear,
    },
    weeklyTotals,
    monthlyTotals,
    recent,
    topErrors,
  };
}

/**
 * Get monthly error totals
 */
async function getMonthlyErrorTotals(): Promise<
  Array<{ year: number; month: number; count: number }>
> {
  // row-security-ignore: Admin stats endpoint, protected by requireSysCheckKey middleware
  const result = await sql<Array<{ period_start: string; count: string }>>`
    SELECT period_start, count
    FROM stats_aggregates
    WHERE metric_type = 'backend_error'
      AND period_type = 'monthly'
    ORDER BY period_start DESC
    LIMIT 12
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
 * Get PostgreSQL database health metrics
 *
 * Performance notes:
 * - Fast queries (~1-2ms): pg_stat_activity, pg_settings, pg_stat_database, pg_stat_user_tables
 * - Slow queries (~50-500ms): pg_database_size(), pg_total_relation_size()
 *
 * The slow queries scan the filesystem. Since stats are cached for 60s,
 * this only runs once per minute maximum.
 *
 * @param skipStorage - If true, skip slow storage queries (pg_database_size, pg_total_relation_size)
 */
async function getDatabaseHealth(
  skipStorage: boolean = false,
): Promise<DatabaseHealth> {
  try {
    // Run fast queries in parallel, slow queries sequentially
    // row-security-ignore: Admin stats endpoint querying pg_catalog views, protected by requireSysCheckKey middleware
    const [
      connectionStats,
      maxConnectionsResult,
      cacheStats,
      vacuumStats,
      longQueries,
    ] = await Promise.all([
      // Fast: Connection stats from in-memory view
      sql<Array<{ state: string; count: string }>>`
        SELECT state, COUNT(*) as count
        FROM pg_stat_activity
        WHERE datname = current_database()
        GROUP BY state
      `,
      // Fast: Static config
      sql<[{ setting: string }]>`
        SELECT setting FROM pg_settings WHERE name = 'max_connections'
      `,
      // Fast: In-memory statistics
      sql<[{ hit_ratio: string; xact_commit: string; xact_rollback: string }]>`
        SELECT
          ROUND(
            CASE WHEN blks_hit + blks_read = 0 THEN 0
            ELSE (blks_hit::numeric / (blks_hit + blks_read) * 100)
            END, 2
          ) as hit_ratio,
          xact_commit,
          xact_rollback
        FROM pg_stat_database
        WHERE datname = current_database()
      `,
      // Fast: In-memory statistics
      sql<Array<{ table: string; dead_tuples: string }>>`
        SELECT
          schemaname || '.' || relname as table,
          n_dead_tup as dead_tuples
        FROM pg_stat_user_tables
        WHERE n_dead_tup > 10000
        ORDER BY n_dead_tup DESC
        LIMIT 5
      `,
      // Fast: In-memory view
      sql<
        Array<{ pid: number; duration: string; state: string; query: string }>
      >`
        SELECT
          pid,
          EXTRACT(EPOCH FROM (now() - query_start))::integer as duration,
          state,
          LEFT(query, 200) as query
        FROM pg_stat_activity
        WHERE datname = current_database()
          AND state != 'idle'
          AND query_start < now() - interval '30 seconds'
          AND pid != pg_backend_pid()
        ORDER BY query_start ASC
        LIMIT 5
      `,
    ]);

    const maxConnections = parseInt(
      maxConnectionsResult[0]?.setting || '100',
      10,
    );
    const currentConnections = connectionStats.reduce(
      (sum, row) => sum + parseInt(row.count, 10),
      0,
    );
    const byState: Record<string, number> = {};
    for (const row of connectionStats) {
      byState[row.state || 'null'] = parseInt(row.count, 10);
    }

    // Process results from parallel queries
    const totalDeadTuples = vacuumStats.reduce(
      (sum, row) => sum + parseInt(row.dead_tuples, 10),
      0,
    );
    const tablesNeedingVacuum = vacuumStats.map((row) => row.table);

    // Storage stats - either fetch (slow) or return zeros
    let databaseSizeBytes = 0;
    let largestTables: Array<{ table: string; size: string; rows: string }> =
      [];

    if (!skipStorage) {
      // Slow queries: These scan the filesystem and can take 50-500ms on large databases

      // Get database size (slow - filesystem scan)
      // row-security-ignore: Admin stats endpoint querying database size, protected by requireSysCheckKey middleware
      const dbSizeResult = await sql<[{ size: string }]>`
        SELECT pg_database_size(current_database()) as size
      `;
      databaseSizeBytes = parseInt(dbSizeResult[0]?.size || '0', 10);

      // Get largest tables (slow - filesystem scan per table)
      // row-security-ignore: Admin stats endpoint querying pg_catalog views, protected by requireSysCheckKey middleware
      largestTables = await sql<
        Array<{ table: string; size: string; rows: string }>
      >`
        SELECT
          schemaname || '.' || relname as table,
          pg_total_relation_size(relid) as size,
          n_live_tup as rows
        FROM pg_stat_user_tables
        ORDER BY pg_total_relation_size(relid) DESC
        LIMIT 10
      `;
    }

    return {
      connections: {
        current: currentConnections,
        max: maxConnections,
        percentUsed:
          Math.round((currentConnections / maxConnections) * 100 * 100) / 100,
        byState,
      },
      storage: {
        databaseSizeBytes,
        databaseSizeMB:
          Math.round((databaseSizeBytes / 1024 / 1024) * 100) / 100,
        largestTables: largestTables.map((t) => ({
          table: t.table,
          sizeBytes: parseInt(t.size, 10),
          sizeMB: Math.round((parseInt(t.size, 10) / 1024 / 1024) * 100) / 100,
          rowEstimate: parseInt(t.rows, 10),
        })),
        skipped: skipStorage, // Indicate if storage stats were skipped
      },
      performance: {
        cacheHitRatio: parseFloat(cacheStats[0]?.hit_ratio || '0'),
        transactionsCommitted: parseInt(cacheStats[0]?.xact_commit || '0', 10),
        transactionsRolledBack: parseInt(
          cacheStats[0]?.xact_rollback || '0',
          10,
        ),
        deadTuples: totalDeadTuples,
        tablesNeedingVacuum,
      },
      queries: {
        longRunning: longQueries.map((q) => ({
          pid: q.pid,
          durationSeconds: parseInt(q.duration, 10),
          state: q.state,
          query: q.query,
        })),
      },
    };
  } catch (error) {
    console.error('[Stats] Error getting database health:', error);
    // Return safe defaults on error
    return {
      connections: { current: 0, max: 0, percentUsed: 0, byState: {} },
      storage: { databaseSizeBytes: 0, databaseSizeMB: 0, largestTables: [] },
      performance: {
        cacheHitRatio: 0,
        transactionsCommitted: 0,
        transactionsRolledBack: 0,
        deadTuples: 0,
        tablesNeedingVacuum: [],
      },
      queries: { longRunning: [] },
    };
  }
}

/**
 * SSE connection stats endpoint
 * Returns real-time connection statistics for monitoring SSE connection health
 * Secured with requireSysCheckKey middleware
 *
 * GET /api/sse-stats-8k4m2n
 */
app.get('/sse-stats-8k4m2n', requireSysCheckKey, async (c) => {
  try {
    // Get local instance stats
    const localStats = sseManager.getStats();

    // Get global stats from Redis (across all instances)
    const globalStats = await sseManager.getGlobalStats();

    // Get per-instance breakdown from Redis
    const instanceStats = await sseManager.getInstanceStats();

    // Convert Map to object for JSON serialization
    const connectionsByUser: Record<string, number> = {};
    for (const [userId, count] of localStats.connectionsByUser) {
      connectionsByUser[userId] = count;
    }

    return c.json({
      timestamp: new Date().toISOString(),
      local: {
        totalConnections: localStats.totalConnections,
        uniqueUsers: localStats.uniqueUsers,
        connectionsByUser,
      },
      global: {
        totalConnections: globalStats.total,
        uniqueUsers: globalStats.uniqueUsers,
      },
      instances: instanceStats,
    });
  } catch (error) {
    console.error('[Stats] Error getting SSE stats:', error);
    return c.json(
      {
        error: 'Failed to get SSE stats',
        message: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});

export default app;
