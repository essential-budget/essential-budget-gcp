import { Hono } from 'hono';
import { requireAuth, requireSysCheckKey } from '../middleware/auth';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { sql } from '../db/config';
import { sseManager } from '../services/sse-manager';
import { redisService } from '../services/redis';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Track when the process started for uptime calculation
const processStartTime = Date.now();

// Hono convention: create typed app with Variables
type Variables = {
  user: DecodedIdToken;
  pgUserId: string;
};

const app = new Hono<{ Variables: Variables }>();

// Startup/liveness health check (unauthenticated — used by Cloud Run probes)
// Verifies DB and Redis connectivity so Cloud Run only routes traffic to healthy instances
app.get('/health', async (c) => {
  try {
    const [dbResult, redisOk] = await Promise.all([
      sql`SELECT 1 as ok`.then(() => true).catch(() => false),
      redisService.isHealthy(),
    ]);

    if (dbResult && redisOk) {
      return c.json({ status: 'ok' }, 200);
    }

    console.error(`[Health] Probe failed — db: ${dbResult}, redis: ${redisOk}`);
    return c.json({ status: 'unhealthy', db: dbResult, redis: redisOk }, 503);
  } catch (error) {
    console.error('[Health] Probe error:', error);
    return c.json({ status: 'unhealthy' }, 503);
  }
});

// System check endpoint (secured with API key via middleware)
// Only administrators should have the SYS_CHECK_API_KEY
app.get('/sys-check-7f3x9k', requireSysCheckKey, async (c) => {
  try {
    // Test PostgreSQL connection
    let databaseOk = false;
    try {
      const result = await sql`SELECT 1 as test`;
      databaseOk = result?.[0]?.test === 1;
    } catch {
      databaseOk = false;
    }

    // Test Redis connection and get memory stats
    const redisOk = await redisService.isHealthy();
    let redisMemory: Awaited<
      ReturnType<typeof redisService.getMemoryStats>
    > | null = null;
    try {
      redisMemory = await redisService.getMemoryStats();
    } catch {
      // Redis memory stats failed, continue without them
    }

    // Get global connection stats from Redis (across all instances)
    const globalStats = await sseManager.getGlobalStats();
    const instanceStats = await sseManager.getInstanceStats();

    // Cloud Run instance capacity
    // Max instances configured in Cloud Run (default 100 per backend-details.md)
    const maxInstances = parseInt(
      process.env.CLOUD_RUN_MAX_INSTANCES || '100',
      10,
    );
    const activeInstances = instanceStats.length;
    const availableInstances = maxInstances - activeInstances;

    // Calculate uptime
    const uptimeMs = Date.now() - processStartTime;
    const uptimeSeconds = Math.floor(uptimeMs / 1000);
    const uptimeMinutes = Math.floor(uptimeSeconds / 60);
    const uptimeHours = Math.floor(uptimeMinutes / 60);
    const uptimeDays = Math.floor(uptimeHours / 24);

    // Format uptime string
    let uptimeString: string;
    if (uptimeDays > 0) {
      uptimeString = `${uptimeDays}d ${uptimeHours % 24}h ${uptimeMinutes % 60}m`;
    } else if (uptimeHours > 0) {
      uptimeString = `${uptimeHours}h ${uptimeMinutes % 60}m ${uptimeSeconds % 60}s`;
    } else if (uptimeMinutes > 0) {
      uptimeString = `${uptimeMinutes}m ${uptimeSeconds % 60}s`;
    } else {
      uptimeString = `${uptimeSeconds}s`;
    }

    // Get memory usage (Bun/Node compatible)
    const memoryUsage = process.memoryUsage();
    const formatBytes = (bytes: number): string => {
      const mb = bytes / 1024 / 1024;
      return `${mb.toFixed(1)} MB`;
    };

    // Log memory stats for monitoring (critical for debugging memory issues)
    const rssMB = memoryUsage.rss / 1024 / 1024;
    const heapUsedMB = memoryUsage.heapUsed / 1024 / 1024;
    const heapTotalMB = memoryUsage.heapTotal / 1024 / 1024;
    console.log(
      `[Memory] RSS: ${rssMB.toFixed(1)}MB, Heap: ${heapUsedMB.toFixed(1)}/${heapTotalMB.toFixed(1)}MB (${((heapUsedMB / heapTotalMB) * 100).toFixed(0)}%), Uptime: ${uptimeString}, Connections: ${globalStats.total}`,
    );

    // Determine overall health status
    const isHealthy = databaseOk && redisOk;

    // Build alerts array with actionable guidance
    const alerts: Array<{
      level: 'critical' | 'warning' | 'info';
      message: string;
      action: string;
    }> = [];

    // Critical: Database issues
    if (!databaseOk) {
      alerts.push({
        level: 'critical',
        message: 'PostgreSQL database is not responding',
        action:
          'Check Cloud SQL instance status in GCP Console. Verify DATABASE_URL and IAM permissions.',
      });
    }

    // Critical: Redis issues
    if (!redisOk) {
      alerts.push({
        level: 'critical',
        message: 'Redis is not responding',
        action:
          'Check Cloud Memorystore instance in GCP Console. SSE events will not propagate across instances.',
      });
    }

    // Warning: High RSS (process memory > 400MB on 512MB instance)
    // Note: We don't alert on heapUsed/heapTotal because heapUsed can temporarily
    // exceed heapTotal during GC cycles, causing false positives. RSS is more reliable.
    if (rssMB > 400) {
      alerts.push({
        level: 'warning',
        message: `High process memory: ${rssMB.toFixed(0)} MB RSS`,
        action:
          'Approaching Cloud Run memory limit (512MB). May cause OOM restarts. Consider scaling up instance memory.',
      });
    }

    // Warning: Connection imbalance (one instance has > 70% of connections)
    if (instanceStats.length > 1 && globalStats.total > 10) {
      const maxInstanceConnections = Math.max(
        ...instanceStats.map((i) => i.connections),
      );
      const connectionSharePercent =
        (maxInstanceConnections / globalStats.total) * 100;
      if (connectionSharePercent > 70) {
        alerts.push({
          level: 'warning',
          message: `Connection imbalance: One instance has ${connectionSharePercent.toFixed(0)}% of all connections`,
          action:
            'Load balancer may not be distributing SSE connections evenly. Check Cloud Run session affinity settings.',
        });
      }
    }

    // Warning: Very short uptime might indicate crash loops
    if (uptimeSeconds < 120 && process.env.NODE_ENV === 'production') {
      alerts.push({
        level: 'warning',
        message: `Instance just started ${uptimeString} ago`,
        action:
          'If seeing frequent restarts, check Cloud Run logs for crash reasons. May indicate OOM or startup failures.',
      });
    }

    // Warning: Redis memory high (> 80%)
    if (redisMemory && redisMemory.usagePercent > 80) {
      alerts.push({
        level: 'warning',
        message: `Redis memory usage high: ${redisMemory.usagePercent}% (${redisMemory.usedMemory} of ${redisMemory.maxMemory})`,
        action:
          'Consider upgrading Cloud Memorystore tier or reviewing key expiration policies.',
      });
    }

    // Warning: Approaching instance limit (> 80% of max)
    const instanceUsagePercent = (activeInstances / maxInstances) * 100;
    if (instanceUsagePercent > 80) {
      alerts.push({
        level: 'warning',
        message: `Cloud Run nearing instance limit: ${activeInstances}/${maxInstances} instances (${instanceUsagePercent.toFixed(0)}%)`,
        action:
          'Consider increasing max instances in Cloud Run configuration to handle traffic spikes.',
      });
    }

    // Info: Only one instance running (no redundancy)
    if (activeInstances === 1 && process.env.NODE_ENV === 'production') {
      alerts.push({
        level: 'info',
        message: 'Single instance running - no redundancy',
        action:
          'Normal during low traffic. Cloud Run will auto-scale when needed.',
      });
    }

    // Info: External services not configured
    if (!process.env.PADDLE_API_KEY) {
      alerts.push({
        level: 'info',
        message: 'Paddle payment integration not configured',
        action:
          'Set PADDLE_API_KEY secret if subscription features are needed.',
      });
    }

    if (!process.env.GEMINI_API_KEY) {
      alerts.push({
        level: 'info',
        message: 'Gemini AI integration not configured',
        action: 'Set GEMINI_API_KEY secret if AI features are needed.',
      });
    }

    return c.json({
      status: isHealthy ? 'healthy' : 'degraded',
      timestamp: new Date().toISOString(),
      services: {
        api: 'operational',
        database: databaseOk ? 'operational' : 'degraded',
        redis: redisOk ? 'operational' : 'degraded',
        authentication: 'operational',
        paddle: process.env.PADDLE_API_KEY ? 'configured' : 'not_configured',
        gemini: process.env.GEMINI_API_KEY ? 'configured' : 'not_configured',
      },
      scaling: {
        activeInstances,
        maxInstances,
        availableInstances,
        utilizationPercent: Math.round(instanceUsagePercent * 10) / 10,
      },
      connections: {
        total: globalStats.total,
        uniqueUsers: globalStats.uniqueUsers,
        instances: instanceStats,
      },
      redis: redisMemory
        ? {
            status: redisOk ? 'operational' : 'degraded',
            memoryUsed: redisMemory.usedMemory,
            memoryTotal: redisMemory.maxMemory,
            memoryAvailable: redisMemory.availableMemory,
            memoryUsagePercent: redisMemory.usagePercent,
          }
        : {
            status: redisOk ? 'operational' : 'degraded',
            memoryUsed: 'unknown',
            memoryTotal: 'unknown',
            memoryAvailable: 'unknown',
            memoryUsagePercent: null,
          },
      instance: {
        id: process.env.K_REVISION || 'local',
        service: process.env.K_SERVICE || 'backend',
        uptime: uptimeString,
        uptimeSeconds,
        startedAt: new Date(processStartTime).toISOString(),
      },
      memory: {
        heapUsed: formatBytes(memoryUsage.heapUsed),
        heapTotal: formatBytes(memoryUsage.heapTotal),
        rss: formatBytes(memoryUsage.rss),
        external: formatBytes(memoryUsage.external),
      },
      environment: process.env.NODE_ENV || 'production',
      version: '1.0.0',
      alerts: alerts.length > 0 ? alerts : undefined,
      alertsSummary: {
        critical: alerts.filter((a) => a.level === 'critical').length,
        warning: alerts.filter((a) => a.level === 'warning').length,
        info: alerts.filter((a) => a.level === 'info').length,
      },
    });
  } catch (error) {
    console.error('Health check error:', error);
    return c.json(
      {
        status: 'unhealthy',
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : 'Unknown error',
      },
      503,
    );
  }
});

// Auth verification endpoint (requires auth)
app.get('/auth-verify-9m2p4v', requireAuth, async (c) => {
  const user = c.get('user');
  const pgUserId = c.get('pgUserId');

  try {
    const subscriptionService = createSubscriptionService();
    const subscriptionStatus =
      await subscriptionService.getSubscriptionStatus(pgUserId);

    return c.json({
      authenticated: true,
      uid: user.uid,
      email: user.email || null,
      isPremium: subscriptionStatus.isPremium,
      subscriptionTier: subscriptionStatus.tier,
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    console.error('Error fetching user status:', error);
    return c.json({
      authenticated: true,
      uid: user.uid,
      email: user.email || null,
      isPremium: false,
      subscriptionTier: 'free',
      timestamp: new Date().toISOString(),
    });
  }
});

export default app;
