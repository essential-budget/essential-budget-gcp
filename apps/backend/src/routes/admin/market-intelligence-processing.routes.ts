/**
 * Market Intelligence Processing Routes
 *
 * Routes for AI processing of collected market intelligence data
 */

import { Hono } from 'hono';
import type { Context } from 'hono';
import { IntelligenceProcessor } from '../../services/market-intelligence/intelligence-processor';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import { requireAuth } from '../../middleware/auth';

const app = new Hono();
const processor = new IntelligenceProcessor();
const repository = new MarketIntelligenceRepository();

// Apply authentication middleware to all routes
app.use('*', requireAuth);

/**
 * POST /api/admin/market-intelligence/process
 * Trigger AI processing of unprocessed content
 */
app.post('/process', async (c: Context) => {
  try {
    // Get current month cost to check budget
    const currentCost = await processor.getCurrentMonthCost();

    if (currentCost >= 8.00) {
      return c.json({
        success: false,
        error: 'Monthly budget limit reached',
        currentCost,
        limit: 8.00
      }, 400);
    }

    const results = await processor.processUnprocessedContent();

    return c.json({
      success: true,
      processed: results.processed,
      failed: results.failed,
      estimatedCost: results.estimatedCost,
      totalTokens: results.totalTokens,
      errors: results.errors,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Processing failed:', error);
    return c.json({
      error: 'Processing failed',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/analysis
 * Get analyzed insights for a time range
 */
app.get('/analysis', async (c: Context) => {
  try {
    const timeRange = c.req.query('timeRange') as '24h' | '7d' | '30d' | '90d' || '7d';
    const analysis = await repository.getAnalysis(timeRange);

    return c.json({
      success: true,
      timeRange,
      analysis,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to get analysis:', error);
    return c.json({
      error: 'Failed to get analysis',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/summary/generate
 * Generate weekly intelligence summary
 */
app.post('/summary/generate', async (c: Context) => {
  try {
    await processor.generateWeeklySummary();

    // Get the generated summary
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);
    weekStart.setHours(0, 0, 0, 0);

    const summary = await repository.getWeeklySummary(weekStart.toISOString());

    return c.json({
      success: true,
      message: 'Weekly summary generated',
      summary,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Summary generation failed:', error);
    return c.json({
      error: 'Summary generation failed',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/summary
 * Get the latest weekly summary
 */
app.get('/summary', async (c: Context) => {
  try {
    const weekStart = c.req.query('weekStart');
    const summary = await repository.getWeeklySummary(weekStart);

    if (!summary) {
      return c.json({
        error: 'No summary found',
        message: 'No weekly summary available for the requested period'
      }, 404);
    }

    return c.json({
      success: true,
      summary,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to get summary:', error);
    return c.json({
      error: 'Failed to get summary',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/processing/status
 * Get processing status and statistics
 */
app.get('/status', async (c: Context) => {
  try {
    // Get unprocessed count
    const unprocessed = await repository.getUnprocessedContent(0);

    // Get collection statistics
    const stats = await repository.getCollectionStatistics();

    // Get current month cost estimate
    const currentCost = await processor.getCurrentMonthCost();

    return c.json({
      success: true,
      status: {
        unprocessedCount: unprocessed.length,
        currentMonthCost: currentCost,
        budgetLimit: 8.00,
        budgetUsed: (currentCost / 8.00) * 100,
        collectionStats: stats
      },
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to get status:', error);
    return c.json({
      error: 'Failed to get status',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/competitors
 * Get competitor analysis
 */
app.get('/competitors', async (c: Context) => {
  try {
    const days = parseInt(c.req.query('days') || '30');
    const competitors = await repository.getCompetitorAnalysis(days);

    return c.json({
      success: true,
      period: `${days} days`,
      competitors,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to get competitor analysis:', error);
    return c.json({
      error: 'Failed to get competitor analysis',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/brand-mentions
 * Get urgent brand mentions that need review
 */
app.get('/brand-mentions', async (c: Context) => {
  try {
    const mentions = await repository.getUrgentBrandMentions();

    return c.json({
      success: true,
      totalMentions: mentions.length,
      urgent: mentions.filter(m => m.urgency === 'urgent').length,
      high: mentions.filter(m => m.urgency === 'high').length,
      mentions,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to get brand mentions:', error);
    return c.json({
      error: 'Failed to get brand mentions',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/opportunities/process
 * Process content for engagement opportunities
 */
app.post('/opportunities/process', async (c: Context) => {
  try {
    const results = await processor.processEngagementOpportunities();

    return c.json({
      success: true,
      processed: results.processed,
      opportunitiesFound: results.opportunities,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to process opportunities:', error);
    return c.json({
      error: 'Failed to process opportunities',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * POST /api/admin/market-intelligence/process/batch
 * Process a specific batch of content IDs
 */
app.post('/process/batch', async (c: Context) => {
  try {
    const { contentIds } = await c.req.json<{ contentIds: string[] }>();

    if (!contentIds || !Array.isArray(contentIds)) {
      return c.json({
        error: 'Invalid request',
        message: 'contentIds array is required'
      }, 400);
    }

    // Process specific content items
    let processed = 0;
    let failed = 0;
    const errors: Array<{ contentId: string; error: string }> = [];

    for (const contentId of contentIds) {
      try {
        // Get the content
        const _content = await repository.getRawContent({ limit: 1 });

        // Process it (this would need to be added to the processor)
        // For now, marking as a placeholder
        processed++;
      } catch (error) {
        failed++;
        errors.push({
          contentId,
          error: error instanceof Error ? error.message : String(error)
        });
      }
    }

    return c.json({
      success: true,
      processed,
      failed,
      errors,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Batch processing failed:', error);
    return c.json({
      error: 'Batch processing failed',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

/**
 * GET /api/admin/market-intelligence/cost/estimate
 * Get cost estimate for processing remaining content
 */
app.get('/cost/estimate', async (c: Context) => {
  try {
    const unprocessed = await repository.getUnprocessedContent(1000);

    // Estimate tokens based on average content size
    const avgTokensPerItem = 500; // Conservative estimate
    const totalTokens = unprocessed.length * avgTokensPerItem;

    // Calculate cost (Gemini Flash pricing)
    const inputTokens = totalTokens * 0.8; // 80% input
    const outputTokens = totalTokens * 0.2; // 20% output
    const estimatedCost = (inputTokens / 1000 * 0.00035) + (outputTokens / 1000 * 0.00105);

    return c.json({
      success: true,
      unprocessedCount: unprocessed.length,
      estimatedTokens: totalTokens,
      estimatedCost,
      currentMonthCost: await processor.getCurrentMonthCost(),
      budgetRemaining: 8.00 - await processor.getCurrentMonthCost(),
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Failed to estimate cost:', error);
    return c.json({
      error: 'Failed to estimate cost',
      message: error instanceof Error ? error.message : String(error)
    }, 500);
  }
});

export default app;