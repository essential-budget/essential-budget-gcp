/**
 * Stats Redis Service
 *
 * Manages real-time analytics counters using Redis:
 * - Minute-bucket counters for real-time stats
 * - HyperLogLog for unique counts (MAU/MAB)
 * - Audit event buffer for batch inserts
 * - Stats response caching
 */

import { redisService } from './redis';

// Redis key prefixes
const COUNTER_PREFIX = 'stats:counter';
const HLL_PREFIX = 'stats:hll';
const BUFFER_KEY = 'stats:buffer:audit_events';
const CACHE_KEY = 'stats:cache:response';

// TTLs in seconds
const COUNTER_TTL = 7200; // 2 hours for minute buckets
const HLL_TTL = 90 * 24 * 3600; // 90 days for HLL
const CACHE_TTL = 60; // 60 seconds for response cache

// Metric types
export type CounterMetric =
  | 'user_login'
  | 'user_signup'
  | 'account_deleted'
  | 'budget_created'
  | 'budget_deleted'
  | 'budget_accessed'
  | 'backend_error';

export type UniqueMetric = 'mau' | 'mab';

// Audit event structure
export interface AuditEvent {
  id: string;
  userId: string | null;
  action: string;
  resource?: string;
  resourceId?: string;
  ipAddress?: string;
  userAgent?: string;
  correlationId?: string;
  metadata?: Record<string, unknown>;
  createdAt: string;
}

// Database health metrics
export interface DatabaseHealth {
  connections: {
    current: number;
    max: number;
    percentUsed: number;
    byState: Record<string, number>;
  };
  storage: {
    databaseSizeBytes: number;
    databaseSizeMB: number;
    largestTables: Array<{
      table: string;
      sizeBytes: number;
      sizeMB: number;
      rowEstimate: number;
    }>;
    skipped?: boolean; // True if storage queries were skipped for performance
  };
  performance: {
    cacheHitRatio: number;
    transactionsCommitted: number;
    transactionsRolledBack: number;
    deadTuples: number;
    tablesNeedingVacuum: string[];
  };
  queries: {
    longRunning: Array<{
      pid: number;
      durationSeconds: number;
      state: string;
      query: string;
    }>;
  };
}

// Redis health metrics
export interface RedisHealth {
  connected: boolean;
  memoryUsedBytes: number;
  memoryUsedMB: number;
  connectedClients: number;
  auditBufferLength: number;
  uptimeSeconds: number;
}

// Stats response structure (for caching)
export interface StatsResponse {
  timestamp: string;
  users: {
    signups: TimeRangeCounts;
    logins: TimeRangeCounts;
    monthlyActive: MonthlyCount[];
  };
  budgets: {
    created: TimeRangeCounts;
    accessed: TimeRangeCounts;
    monthlyActive: MonthlyCount[];
  };
  errors: {
    counts: ErrorCounts;
    weeklyTotals: WeeklyCount[];
    monthlyTotals: MonthlyCount[];
    recent: RecentError[];
    topErrors: TopError[];
  };
  infrastructure: {
    database: DatabaseHealth;
    redis: RedisHealth;
  };
}

interface TimeRangeCounts {
  lastHour: number;
  lastDay: number;
  lastWeek: number;
  lastMonth: number;
  lastYear: number;
}

interface ErrorCounts extends TimeRangeCounts {
  last10mins: number;
  last30mins: number;
}

interface MonthlyCount {
  year: number;
  month: number;
  count: number;
}

interface WeeklyCount {
  weekStart: string;
  count: number;
}

interface RecentError {
  id: string;
  userId: string | null;
  errorName: string;
  errorMessage: string;
  url: string;
  userAgent: string;
  appVersion: string;
  createdAt: string;
  logUrl: string;
}

interface TopError {
  errorName: string;
  errorMessage: string;
  count: number;
  lastSeen: string;
  firstSeen: string;
  lastLogUrl: string;
}

/**
 * Format a date to minute bucket key (YYYYMMDDHHMM)
 */
function formatMinuteBucket(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const hour = String(date.getUTCHours()).padStart(2, '0');
  const minute = String(date.getUTCMinutes()).padStart(2, '0');
  return `${year}${month}${day}${hour}${minute}`;
}

/**
 * Format a date to year-month key (YYYYMM)
 */
function formatYearMonth(date: Date): string {
  const year = date.getUTCFullYear();
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${year}${month}`;
}

/**
 * Get minute bucket keys for the last N minutes
 */
function getLastNMinuteBuckets(minutes: number): string[] {
  const buckets: string[] = [];
  const now = new Date();

  for (let i = 0; i < minutes; i++) {
    const date = new Date(now.getTime() - i * 60 * 1000);
    buckets.push(formatMinuteBucket(date));
  }

  return buckets;
}

/**
 * Stats Redis Service singleton
 */
class StatsRedisService {
  private static instance: StatsRedisService;

  private constructor() {
    // Singleton - use getInstance()
  }

  public static getInstance(): StatsRedisService {
    if (!StatsRedisService.instance) {
      StatsRedisService.instance = new StatsRedisService();
    }
    return StatsRedisService.instance;
  }

  // ============================================
  // Minute-Bucket Counters
  // ============================================

  /**
   * Increment a minute-bucket counter (fire-and-forget)
   * Call this on each event (login, budget access, etc.)
   */
  public async incrementCounter(metric: CounterMetric): Promise<void> {
    const bucket = formatMinuteBucket(new Date());
    const key = `${COUNTER_PREFIX}:${metric}:${bucket}`;

    const redis = redisService.getPublisher();
    await redis.incr(key);
    await redis.expire(key, COUNTER_TTL);
  }

  /**
   * Get real-time count for the last N minutes
   */
  public async getRealtimeCount(
    metric: CounterMetric,
    minutes: number,
  ): Promise<number> {
    const buckets = getLastNMinuteBuckets(minutes);
    const keys = buckets.map((b) => `${COUNTER_PREFIX}:${metric}:${b}`);

    if (keys.length === 0) return 0;

    const redis = redisService.getPublisher();
    const values = await redis.mget(...keys);

    return values.reduce(
      (sum, val) => sum + (parseInt(val || '0', 10) || 0),
      0,
    );
  }

  // ============================================
  // HyperLogLog for Unique Counts
  // ============================================

  /**
   * Add an ID to the monthly unique set (MAU or MAB)
   * Uses HyperLogLog for memory-efficient unique counts
   */
  public async addToUniqueSet(metric: UniqueMetric, id: string): Promise<void> {
    const yearMonth = formatYearMonth(new Date());
    const key = `${HLL_PREFIX}:${metric}:${yearMonth}`;

    const redis = redisService.getPublisher();
    await redis.pfadd(key, id);
    await redis.expire(key, HLL_TTL);
  }

  /**
   * Get unique count for a specific month
   */
  public async getUniqueCount(
    metric: UniqueMetric,
    yearMonth: string,
  ): Promise<number> {
    const key = `${HLL_PREFIX}:${metric}:${yearMonth}`;
    const redis = redisService.getPublisher();
    return await redis.pfcount(key);
  }

  /**
   * Get unique counts for the last N months
   */
  public async getMonthlyUniqueCounts(
    metric: UniqueMetric,
    months: number,
  ): Promise<MonthlyCount[]> {
    const results: MonthlyCount[] = [];
    const now = new Date();

    for (let i = 0; i < months; i++) {
      const date = new Date(now.getUTCFullYear(), now.getUTCMonth() - i, 1);
      const yearMonth = formatYearMonth(date);
      const count = await this.getUniqueCount(metric, yearMonth);

      results.push({
        year: date.getUTCFullYear(),
        month: date.getUTCMonth() + 1,
        count,
      });
    }

    return results;
  }

  // ============================================
  // Audit Event Buffer
  // ============================================

  /**
   * Buffer an audit event for batch insert
   * Events are stored in a Redis list and flushed periodically
   */
  public async bufferAuditEvent(event: AuditEvent): Promise<void> {
    const redis = redisService.getPublisher();
    await redis.lpush(BUFFER_KEY, JSON.stringify(event));
  }

  /**
   * Get buffered events (up to limit) for batch insert
   * Returns events in FIFO order
   */
  public async getBufferedEvents(limit: number = 100): Promise<AuditEvent[]> {
    const redis = redisService.getPublisher();

    // Get the oldest N events from the end of the list
    const items = await redis.lrange(BUFFER_KEY, -limit, -1);

    if (items.length === 0) return [];

    // Parse events
    const events: AuditEvent[] = [];
    for (const item of items) {
      try {
        events.push(JSON.parse(item) as AuditEvent);
      } catch {
        console.error('Failed to parse buffered audit event:', item);
      }
    }

    return events;
  }

  /**
   * Remove processed events from buffer
   * Call after successful batch insert
   */
  public async removeProcessedEvents(count: number): Promise<void> {
    const redis = redisService.getPublisher();
    // Remove from the end (oldest events)
    await redis.ltrim(BUFFER_KEY, 0, -(count + 1));
  }

  /**
   * Get buffer length (for monitoring)
   */
  public async getBufferLength(): Promise<number> {
    const redis = redisService.getPublisher();
    return await redis.llen(BUFFER_KEY);
  }

  // ============================================
  // Stats Response Cache
  // ============================================

  /**
   * Cache the stats response
   */
  public async cacheStatsResponse(response: StatsResponse): Promise<void> {
    const redis = redisService.getPublisher();
    await redis.set(CACHE_KEY, JSON.stringify(response), 'EX', CACHE_TTL);
  }

  /**
   * Get cached stats response
   */
  public async getCachedStatsResponse(): Promise<StatsResponse | null> {
    const redis = redisService.getPublisher();
    const cached = await redis.get(CACHE_KEY);

    if (!cached) return null;

    try {
      return JSON.parse(cached) as StatsResponse;
    } catch {
      return null;
    }
  }

  /**
   * Invalidate stats cache (force refresh)
   */
  public async invalidateCache(): Promise<void> {
    const redis = redisService.getPublisher();
    await redis.del(CACHE_KEY);
  }

  /**
   * Get Redis health metrics
   */
  public async getRedisHealth(): Promise<RedisHealth> {
    try {
      const redis = redisService.getPublisher();

      // Get Redis INFO
      const info = await redis.info();

      // Parse INFO response
      const parseInfo = (key: string): number => {
        const match = info.match(new RegExp(`${key}:(\\d+)`));
        return match ? parseInt(match[1], 10) : 0;
      };

      const memoryUsedBytes = parseInfo('used_memory');
      const connectedClients = parseInfo('connected_clients');
      const uptimeSeconds = parseInfo('uptime_in_seconds');

      // Get audit buffer length
      const auditBufferLength = await this.getBufferLength();

      return {
        connected: true,
        memoryUsedBytes,
        memoryUsedMB: Math.round((memoryUsedBytes / 1024 / 1024) * 100) / 100,
        connectedClients,
        auditBufferLength,
        uptimeSeconds,
      };
    } catch (error) {
      console.error('[StatsRedis] Error getting Redis health:', error);
      return {
        connected: false,
        memoryUsedBytes: 0,
        memoryUsedMB: 0,
        connectedClients: 0,
        auditBufferLength: 0,
        uptimeSeconds: 0,
      };
    }
  }
}

export const statsRedisService = StatsRedisService.getInstance();
