/**
 * Market Intelligence Scheduled Routes
 *
 * Routes designed to be triggered by Cloud Scheduler for automated
 * collection and processing of market intelligence data.
 *
 * This file implements Phase 4 of the Market Intelligence feature, providing:
 * - Automated daily content collection from all configured sources
 * - AI processing of unprocessed content with cost controls
 * - Weekly summary generation with urgent brand mention alerts
 * - Monthly cleanup of old data based on retention policy
 * - Health check endpoint for monitoring system status
 *
 * Security:
 * - Cloud Scheduler authentication via special headers
 * - Service account validation in production
 * - Development token for local testing
 *
 * Automation schedule (configured in Cloud Scheduler):
 * - Collection: Daily at 2 AM
 * - Processing: Every 6 hours
 * - Weekly Summary: Mondays at 9 AM
 * - Cleanup: Monthly on the 1st
 *
 * Note: ContentCollectorService and IntelligenceProcessor are placeholders
 * pending implementation from Phases 2 and 3.
 *
 * @module market-intelligence-scheduled
 * @since Phase 4 - Backend APIs
 */

import { Hono } from 'hono';
// TODO: These services are implemented in previous phases
// import { ContentCollectorService } from '../../services/content-collector.service';
// import { IntelligenceProcessor } from '../../services/intelligence-processor.service';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';

const app = new Hono();

/**
 * Middleware to verify Cloud Scheduler requests
 * Cloud Scheduler adds special headers to authenticate requests
 */
app.use('*', async (c, next) => {
  // Check for Cloud Scheduler headers
  const token = c.req.header('X-Cloudscheduler-Token');
  const serviceAccount = c.req.header('X-Cloudscheduler-Service-Account');

  // In production, verify these against expected values
  if (process.env.NODE_ENV === 'production') {
    const expectedToken = process.env.SCHEDULER_TOKEN;
    const expectedServiceAccount = process.env.SCHEDULER_SERVICE_ACCOUNT;

    if (token !== expectedToken || serviceAccount !== expectedServiceAccount) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
  }

  // For development/testing, allow requests with basic auth
  if (process.env.NODE_ENV !== 'production') {
    const authHeader = c.req.header('Authorization');
    if (authHeader !== `Bearer ${process.env.SCHEDULER_DEV_TOKEN || 'dev-token'}`) {
      return c.json({ error: 'Unauthorized' }, 401);
    }
  }

  await next();
});

/**
 * POST /api/scheduled/market-intelligence/collect
 * Trigger daily collection from all sources
 */
app.post('/collect', async (c) => {
  const startTime = Date.now();
  const results = {
    success: false,
    runId: '',
    collected: {
      reddit: 0,
      youtube: 0,
      appStore: 0,
      playStore: 0,
      blog: 0,
      total: 0
    },
    errors: [] as string[],
    duration: 0
  };

  try {
    const repository = new MarketIntelligenceRepository();
    // TODO: Enable when ContentCollectorService is implemented
    // const collectorService = new ContentCollectorService();

    // Start collection run
    const collectionRun = await repository.startCollectionRun('scheduled', 'cloud-scheduler');
    results.runId = collectionRun.id;

    // Get active sources
    const sources = await repository.getSources();
    const activeSources = sources.filter(s => s.isActive);

    console.log(`Starting scheduled collection for ${activeSources.length} active sources`);

    // TODO: Enable collection when ContentCollectorService is implemented
    // Placeholder for collection logic
    console.log(`Would collect from ${activeSources.length} sources`);
    results.collected.total = 0; // Placeholder

    // Update collection run with results
    await repository.updateCollectionRun(collectionRun.id, {
      status: results.errors.length > 0 ? 'partial' : 'completed',
      itemsCollected: results.collected.total,
      errorLog: results.errors.map(error => ({
        error,
        timestamp: new Date(),
        details: {}
      }))
    });

    results.success = true;
    results.duration = Date.now() - startTime;

    console.log(`Collection completed: ${results.collected.total} items in ${results.duration}ms`);

    return c.json(results);
  } catch (error) {
    console.error('Scheduled collection error:', error);
    results.errors.push(`Fatal error: ${error}`);
    results.duration = Date.now() - startTime;

    // Try to update collection run as failed
    if (results.runId) {
      try {
        const repository = new MarketIntelligenceRepository();
        await repository.updateCollectionRun(results.runId, {
          status: 'failed',
          errorLog: [{
            error: String(error),
            timestamp: new Date(),
            details: {}
          }]
        });
      } catch (updateError) {
        console.error('Failed to update collection run:', updateError);
      }
    }

    return c.json(results, 500);
  }
});

/**
 * POST /api/scheduled/market-intelligence/process
 * Trigger AI processing of collected content
 */
app.post('/process', async (c) => {
  const startTime = Date.now();
  const results = {
    success: false,
    processed: 0,
    failed: 0,
    skipped: 0,
    costs: {
      inputTokens: 0,
      outputTokens: 0,
      estimatedCost: 0
    },
    errors: [] as string[],
    duration: 0
  };

  try {
    const repository = new MarketIntelligenceRepository();
    // TODO: Enable when IntelligenceProcessor is implemented
    // const processor = new IntelligenceProcessor();

    // Get unprocessed content (limit to control costs)
    const batchSize = parseInt(process.env.AI_BATCH_SIZE || '50');
    const unprocessedContent = await repository.getUnprocessedContent(batchSize);

    console.log(`Starting AI processing for ${unprocessedContent.length} items`);

    if (unprocessedContent.length === 0) {
      results.success = true;
      results.skipped = 0;
      console.log('No unprocessed content found');
      return c.json(results);
    }

    // TODO: Enable when IntelligenceProcessor is implemented
    // Placeholder for processing logic
    console.log(`Would process ${unprocessedContent.length} items`);
    results.processed = 0; // Placeholder

    results.success = results.processed > 0;
    results.duration = Date.now() - startTime;

    console.log(
      `Processing completed: ${results.processed} items processed, ` +
      `${results.failed} failed, estimated cost: $${results.costs.estimatedCost.toFixed(4)}`
    );

    return c.json(results);
  } catch (error) {
    console.error('Scheduled processing error:', error);
    results.errors.push(`Fatal error: ${error}`);
    results.duration = Date.now() - startTime;
    return c.json(results, 500);
  }
});

/**
 * POST /api/scheduled/market-intelligence/weekly-summary
 * Generate weekly summary report
 */
app.post('/weekly-summary', async (c) => {
  const startTime = Date.now();

  try {
    const repository = new MarketIntelligenceRepository();
    // TODO: Enable when IntelligenceProcessor is implemented
    // const processor = new IntelligenceProcessor();

    // Get the week's data
    const weekStart = new Date();
    weekStart.setDate(weekStart.getDate() - 7);

    // TODO: Enable when IntelligenceProcessor is implemented
    // const summary = await processor.generateWeeklySummary(weekStart.toISOString());
    const summary = { // Placeholder
      weekStart: weekStart.toISOString(),
      weekEnd: new Date().toISOString(),
      totalContentAnalyzed: 0,
      topPainPoints: [],
      topFeatureRequests: []
    };

    // Check for urgent brand mentions
    const urgentMentions = await repository.getUrgentBrandMentions();

    // Log summary statistics
    console.log(
      `Weekly summary generated: ${summary.totalContentAnalyzed} items analyzed, ` +
      `${urgentMentions.length} urgent brand mentions`
    );

    // If there are urgent mentions, send notifications (implement based on your notification system)
    if (urgentMentions.length > 0) {
      // TODO: Send email/Slack notification to admin team
      console.log(`URGENT: ${urgentMentions.length} brand mentions require response`);
    }

    return c.json({
      success: true,
      summary: {
        weekStart: summary.weekStart,
        weekEnd: summary.weekEnd,
        totalAnalyzed: summary.totalContentAnalyzed,
        topPainPoints: summary.topPainPoints.slice(0, 5),
        topFeatures: summary.topFeatureRequests.slice(0, 5),
        urgentMentions: urgentMentions.length
      },
      duration: Date.now() - startTime
    });
  } catch (error) {
    console.error('Weekly summary generation error:', error);
    return c.json({
      success: false,
      error: String(error),
      duration: Date.now() - startTime
    }, 500);
  }
});

/**
 * POST /api/scheduled/market-intelligence/cleanup
 * Clean up old data (run monthly)
 */
app.post('/cleanup', async (c) => {
  const startTime = Date.now();

  try {
    const repository = new MarketIntelligenceRepository();

    // Delete data older than retention period (default 90 days)
    const retentionDays = parseInt(process.env.DATA_RETENTION_DAYS || '90');
    const cutoffDate = new Date();
    cutoffDate.setDate(cutoffDate.getDate() - retentionDays);

    const deletedCount = await repository.deleteOldContent(cutoffDate);

    console.log(`Cleanup completed: ${deletedCount} old items deleted`);

    return c.json({
      success: true,
      deletedCount,
      cutoffDate: cutoffDate.toISOString(),
      duration: Date.now() - startTime
    });
  } catch (error) {
    console.error('Cleanup error:', error);
    return c.json({
      success: false,
      error: String(error),
      duration: Date.now() - startTime
    }, 500);
  }
});

/**
 * GET /api/scheduled/market-intelligence/health
 * Health check endpoint for monitoring
 */
app.get('/health', async (c) => {
  try {
    const repository = new MarketIntelligenceRepository();
    const stats = await repository.getCollectionStatistics();

    return c.json({
      status: 'healthy',
      statistics: stats,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error('Health check error:', error);
    return c.json({
      status: 'unhealthy',
      error: String(error),
      timestamp: new Date().toISOString()
    }, 500);
  }
});

export default app;