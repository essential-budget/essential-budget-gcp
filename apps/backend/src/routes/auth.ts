import { Hono } from 'hono';
import { requireAuth } from '../middleware/auth';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { sql } from '../db/config';
import { sseManager } from '../services/sse-manager';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Hono convention: create typed app with Variables
type Variables = {
  user: DecodedIdToken;
  pgUserId: string;
};

const app = new Hono<{ Variables: Variables }>();

// System check endpoint (secured with API key)
// Only administrators should have the SYS_CHECK_API_KEY
app.get('/sys-check-7f3x9k', async (c) => {
  // Verify API key
  const apiKey = c.req.header('X-Sys-Check-Key');
  const expectedKey = process.env.SYS_CHECK_API_KEY;

  if (!expectedKey || apiKey !== expectedKey) {
    return c.json({ error: 'Unauthorized' }, 401);
  }

  try {
    // Test PostgreSQL connection
    let databaseOk = false;
    try {
      const result = await sql`SELECT 1 as test`;
      databaseOk = result?.[0]?.test === 1;
    } catch {
      databaseOk = false;
    }

    const stats = sseManager.getStats();

    return c.json({
      status: 'healthy',
      timestamp: new Date().toISOString(),
      services: {
        api: 'operational',
        database: databaseOk ? 'operational' : 'degraded',
        authentication: 'operational',
        paddle: process.env.PADDLE_API_KEY ? 'configured' : 'not_configured',
        gemini: process.env.GEMINI_API_KEY ? 'configured' : 'not_configured',
      },
      connections: {
        total: stats.totalConnections,
        uniqueUsers: stats.uniqueUsers,
      },
      environment: process.env.NODE_ENV || 'production',
      version: '1.0.0',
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
    const subscriptionStatus = await subscriptionService.getSubscriptionStatus(
      pgUserId,
    );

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
