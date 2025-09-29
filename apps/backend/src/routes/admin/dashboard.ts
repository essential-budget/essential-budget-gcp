/**
 * Admin Dashboard API Routes
 *
 * Provides endpoints for the admin dashboard overview and metrics
 */

import { Hono } from 'hono';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { AdminDashboardRepository } from '../../repositories/admin-dashboard.repository';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply admin authentication to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

/**
 * GET /api/admin/dashboard/overview
 * Get main dashboard metrics overview
 */
app.get('/overview', async (c) => {
  try {
    const dashboardRepo = new AdminDashboardRepository();
    const overview = await dashboardRepo.getOverview();
    return c.json(overview);
  } catch (error) {
    console.error('Dashboard overview error:', error);
    return c.json({ error: 'Failed to fetch dashboard metrics' }, 500);
  }
});

/**
 * GET /api/admin/dashboard/user-stats
 * Get detailed user statistics
 */
app.get('/user-stats', async (c) => {
  try {
    const dashboardRepo = new AdminDashboardRepository();
    const stats = await dashboardRepo.getUserStats();
    return c.json(stats);
  } catch (error) {
    console.error('User stats error:', error);
    return c.json({ error: 'Failed to fetch user statistics' }, 500);
  }
});

/**
 * GET /api/admin/dashboard/system-health
 * Get system health metrics
 */
app.get('/system-health', async (c) => {
  try {
    const dashboardRepo = new AdminDashboardRepository();
    const health = await dashboardRepo.getSystemHealth();
    return c.json(health);
  } catch (error) {
    console.error('System health error:', error);
    return c.json({ error: 'Failed to fetch system health metrics' }, 500);
  }
});

export default app;