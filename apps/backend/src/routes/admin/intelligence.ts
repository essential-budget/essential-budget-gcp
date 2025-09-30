/**
 * Admin Market Intelligence API Routes
 *
 * Manages market research data collection and analysis
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { requireAuth } from '../../middleware/auth';
import { requireAdmin } from '../../middleware/admin';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type { DecodedIdToken } from 'firebase-admin/auth';

const app = new Hono<{ Variables: { user: DecodedIdToken } }>();

// Apply admin authentication to all routes
app.use('*', requireAuth);
app.use('*', requireAdmin);

// Source schema
const sourceSchema = z.object({
  sourceType: z.enum(['youtube', 'blog', 'reddit', 'twitter', 'other']),
  sourceIdentifier: z.string(),
  sourceName: z.string(),
  category: z.string().optional(),
  isActive: z.boolean().default(true),
});

/**
 * GET /api/admin/intelligence/sources
 * Get all configured content sources
 */
app.get('/sources', async (c) => {
  try {
    const intelligenceRepo = new MarketIntelligenceRepository();
    const sources = await intelligenceRepo.getSources();
    return c.json({ sources });
  } catch (error) {
    console.error('Get sources error:', error);
    return c.json({ error: 'Failed to fetch sources' }, 500);
  }
});

/**
 * POST /api/admin/intelligence/sources
 * Add a new content source
 */
app.post('/sources', async (c) => {
  try {
    const body = await c.req.json();
    const validated = sourceSchema.parse(body);

    const intelligenceRepo = new MarketIntelligenceRepository();
    const source = await intelligenceRepo.addSource(validated);

    return c.json({
      success: true,
      sourceId: source.id,
    });
  } catch (error) {
    console.error('Add source error:', error);
    if (error instanceof z.ZodError) {
      return c.json({ error: 'Invalid source data', details: error.issues }, 400);
    }
    return c.json({ error: 'Failed to add source' }, 500);
  }
});

/**
 * POST /api/admin/intelligence/collect
 * Trigger content collection from sources
 */
app.post('/collect', async (c) => {
  try {
    const _sourceId = c.req.query('sourceId');

    // TODO: Implement actual content collection with _sourceId
    // For now, returning mock success
    return c.json({
      success: true,
      message: 'Collection job queued',
      jobId: 'mock-job-id',
    });
  } catch (error) {
    console.error('Collection trigger error:', error);
    return c.json({ error: 'Failed to trigger collection' }, 500);
  }
});

/**
 * GET /api/admin/intelligence/raw-content
 * Get collected raw content
 */
app.get('/raw-content', async (c) => {
  try {
    const page = parseInt(c.req.query('page') || '1');
    const limit = parseInt(c.req.query('limit') || '20');
    const sourceId = c.req.query('sourceId');

    const intelligenceRepo = new MarketIntelligenceRepository();
    const { content, total } = await intelligenceRepo.getRawContent({
      page,
      limit,
      sourceId,
    });

    return c.json({
      content,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (error) {
    console.error('Get raw content error:', error);
    return c.json({ error: 'Failed to fetch raw content' }, 500);
  }
});

/**
 * GET /api/admin/intelligence/analysis
 * Get AI-processed market intelligence insights
 */
app.get('/analysis', async (c) => {
  try {
    const timeRange = c.req.query('timeRange') as '24h' | '7d' | '30d' | '90d' || '7d';

    const intelligenceRepo = new MarketIntelligenceRepository();
    const analysis = await intelligenceRepo.getAnalysis(timeRange);

    return c.json(analysis);
  } catch (error) {
    console.error('Intelligence analysis error:', error);
    return c.json({ error: 'Failed to fetch intelligence analysis' }, 500);
  }
});

/**
 * GET /api/admin/intelligence/weekly-summary
 * Get aggregated weekly intelligence report
 */
app.get('/weekly-summary', async (c) => {
  try {
    const weekStart = c.req.query('weekStart');

    const intelligenceRepo = new MarketIntelligenceRepository();
    const summary = await intelligenceRepo.getWeeklySummary(weekStart);

    if (!summary) {
      return c.json({ message: 'No weekly summary available' }, 404);
    }

    return c.json({ summary });
  } catch (error) {
    console.error('Weekly summary error:', error);
    return c.json({ error: 'Failed to fetch weekly summary' }, 500);
  }
});

/**
 * GET /api/admin/intelligence/trends
 * Get trend data over time
 */
app.get('/trends', async (c) => {
  try {
    // TODO: Add trends method to MarketIntelligenceRepository if needed
    // For now, returning empty trends
    return c.json({
      trends: [],
    });
  } catch (error) {
    console.error('Intelligence trends error:', error);
    return c.json({ error: 'Failed to fetch intelligence trends' }, 500);
  }
});

/**
 * GET /api/admin/intelligence/competitors
 * Get detailed competitor analysis
 */
app.get('/competitors', async (c) => {
  try {
    const days = parseInt(c.req.query('days') || '30');

    const intelligenceRepo = new MarketIntelligenceRepository();
    const competitors = await intelligenceRepo.getCompetitorAnalysis(days);

    return c.json({ competitors });
  } catch (error) {
    console.error('Competitor analysis error:', error);
    return c.json({ error: 'Failed to fetch competitor analysis' }, 500);
  }
});


export default app;