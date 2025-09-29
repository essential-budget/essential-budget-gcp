/**
 * Market Intelligence Collection Routes
 *
 * Routes for triggering and managing content collection
 * from various sources (Reddit, YouTube, blogs)
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { zValidator } from '@hono/zod-validator';
import { requireAdmin } from '../../middleware/admin';
import { ContentCollectorService } from '../../services/market-intelligence/content-collector';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
// SSE notifications will be added later
// import { sseManager } from '../../services/sse-manager';
import type { Context } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';

type Variables = {
  user?: DecodedIdToken;
  adminEmail?: string;
};

const app = new Hono<{ Variables: Variables }>();

// Apply admin middleware to all routes
app.use('*', requireAdmin);

// Initialize repository and collector
const getServices = (_c: Context) => {
  const repository = new MarketIntelligenceRepository();
  const collector = new ContentCollectorService();
  return { repository, collector };
};

/**
 * Trigger collection for all active sources
 * POST /api/admin/market-intelligence/collect
 */
app.post('/collect', async (c) => {
  const { collector, repository } = getServices(c);
  const adminEmail = c.get('adminEmail') || '';

  // Start collection run
  const run = await repository.startCollectionRun('manual', adminEmail);
  const runId = run.id;

  // TODO: Add SSE notifications
  // Send SSE update:
  // sseManager.send({
  //   type: 'market_intelligence_collection_started',
  //   data: {
  //     runId,
  //     triggeredBy: adminEmail,
  //     timestamp: new Date().toISOString(),
  //   },
  // });

  // Run collection in background
  collector.collectAll().then(async (results) => {
    // Update collection run with results
    await repository.completeCollectionRun(runId, {
      collected: results.total,
      processed: results.total,
      failed: results.reddit.errors.length + results.youtube.errors.length + results.blog.errors.length,
    }, []);

    // TODO: Add SSE notifications
    // Send completion SSE:
    // sseManager.send({
    //   type: 'market_intelligence_collection_completed',
    //   data: {
    //     runId,
    //     results,
    //     timestamp: new Date().toISOString(),
    //   },
    // });
  }).catch(async (error) => {
    // Update collection run with error
    await repository.updateCollectionRunError(runId, error instanceof Error ? error.message : String(error));

    // TODO: Add SSE notifications
    // Send error SSE:
    // sseManager.send({
    //   type: 'market_intelligence_collection_failed',
    //   data: {
    //     runId,
    //     error: error instanceof Error ? error.message : String(error),
    //     timestamp: new Date().toISOString(),
    //   },
    // });
  });

  return c.json({
    message: 'Collection started',
    runId,
  });
});

/**
 * Trigger collection for a specific source
 * POST /api/admin/market-intelligence/collect/source/:sourceId
 */
const sourceParamsSchema = z.object({
  sourceId: z.string().uuid(),
});

app.post('/collect/source/:sourceId',
  zValidator('param', sourceParamsSchema),
  async (c) => {
    const { collector, repository } = getServices(c);
    const { sourceId } = c.req.param();
    const adminEmail = c.get('adminEmail') || '';

    // Get source
    const sources = await repository.getSources();
    const source = sources.find(s => s.id === sourceId);
    if (!source) {
      return c.json({ error: 'Source not found' }, 404);
    }

    // Start collection for single source
    const run = await repository.startCollectionRun('manual', adminEmail);
  const runId = run.id;

    // TODO: Add SSE notifications
    // Send SSE update:
    // sseManager.send({
    //   type: 'market_intelligence_source_collection_started',
    //   data: {
    //     runId,
    //     sourceId,
    //     sourceName: source.sourceName,
    //     triggeredBy: adminEmail,
    //     timestamp: new Date().toISOString(),
    //   },
    // });

    // Run collection in background
    collector.collectFromSource(source).then(async (result) => {
      // Update collection run
      await repository.completeCollectionRun(runId, {
        collected: result.count,
        processed: result.count,
        failed: 0,
      }, []);

      // TODO: Add SSE notifications
      // Send completion SSE:
      // sseManager.send({
      //   type: 'market_intelligence_source_collection_completed',
      //   data: {
      //     runId,
      //     sourceId,
      //     result,
      //     timestamp: new Date().toISOString(),
      //   },
      // });
    }).catch(async (error) => {
      // Update collection run with error
      await repository.updateCollectionRunError(runId, error instanceof Error ? error.message : String(error));

      // TODO: Add SSE notifications
      // Send error SSE:
      // sseManager.send({
      //   type: 'market_intelligence_source_collection_failed',
      //   data: {
      //     runId,
      //     sourceId,
      //     error: error instanceof Error ? error.message : String(error),
      //     timestamp: new Date().toISOString(),
      //   },
      // });
    });

    return c.json({
      message: 'Collection started for source',
      runId,
      sourceId,
      sourceName: source.sourceName,
    });
  }
);

/**
 * Get collection run history
 * GET /api/admin/market-intelligence/collect/history
 */
const historyQuerySchema = z.object({
  limit: z.string().optional().default('20').transform(Number).pipe(z.number().min(1).max(100)),
  offset: z.string().optional().default('0').transform(Number).pipe(z.number().min(0)),
});

app.get('/collect/history',
  zValidator('query', historyQuerySchema),
  async (c) => {
    const { repository } = getServices(c);
    const { limit, offset } = c.req.valid('query');

    const runs = await repository.getCollectionRuns(limit, offset);
    const total = await repository.getCollectionRunCount();

    return c.json({
      runs,
      total,
      limit,
      offset,
    });
  }
);

/**
 * Get specific collection run details
 * GET /api/admin/market-intelligence/collect/run/:runId
 */
const runParamsSchema = z.object({
  runId: z.string().uuid(),
});

app.get('/collect/run/:runId',
  zValidator('param', runParamsSchema),
  async (c) => {
    const { repository } = getServices(c);
    const { runId } = c.req.param();

    const run = await repository.getCollectionRunById(runId);
    if (!run) {
      return c.json({ error: 'Collection run not found' }, 404);
    }

    return c.json(run);
  }
);

/**
 * Test collection configuration
 * POST /api/admin/market-intelligence/collect/test
 *
 * Tests API credentials and connectivity without storing data
 */
const testBodySchema = z.discriminatedUnion('sourceType', [
  z.object({
    sourceType: z.literal('reddit'),
    config: z.object({
      clientId: z.string(),
      clientSecret: z.string(),
      refreshToken: z.string(),
      subreddit: z.string().optional(),
    }),
  }),
  z.object({
    sourceType: z.literal('youtube'),
    config: z.object({
      apiKey: z.string(),
      channelId: z.string().optional(),
    }),
  }),
  z.object({
    sourceType: z.literal('blog'),
    config: z.object({
      feedUrl: z.string().url(),
    }),
  }),
]);

app.post('/collect/test',
  zValidator('json', testBodySchema),
  async (c) => {
    const { sourceType, config } = c.req.valid('json');

    try {
      switch (sourceType) {
        case 'reddit': {
          if (!config.clientId || !config.clientSecret || !config.refreshToken) {
            return c.json({
              success: false,
              error: 'Reddit requires clientId, clientSecret, and refreshToken'
            }, 400);
          }

          // Test Reddit connectivity
          const Snoowrap = (await import('snoowrap')).default;
          const reddit = new Snoowrap({
            userAgent: 'EB App Market Intelligence',
            clientId: config.clientId,
            clientSecret: config.clientSecret,
            refreshToken: config.refreshToken,
          });

          const subreddit = reddit.getSubreddit(config.subreddit || 'test');
          await subreddit.getHot({ limit: 1 });

          return c.json({
            success: true,
            message: 'Reddit configuration is valid'
          });
        }

        case 'youtube': {
          // Test YouTube connectivity
          const module = await import('@googleapis/youtube');
          const youtube = module.youtube({
            version: 'v3',
            auth: config.apiKey,
          });

          await youtube.channels.list({
            part: ['snippet'],
            id: [config.channelId || 'UC_x5XG1OV2P6uZZ5FSM9Ttw'], // Google Developers channel as fallback
          });

          return c.json({
            success: true,
            message: 'YouTube configuration is valid'
          });
        }

        case 'blog': {
          // Test RSS feed connectivity
          const Parser = (await import('rss-parser')).default;
          const parser = new Parser();
          const feed = await parser.parseURL(config.feedUrl);

          return c.json({
            success: true,
            message: `Blog feed is valid. Found ${feed.items?.length || 0} items`,
            feedTitle: feed.title,
          });
        }

        default:
          return c.json({
            success: false,
            error: `Unknown source type: ${sourceType}`
          }, 400);
      }
    } catch (error) {
      return c.json({
        success: false,
        error: error instanceof Error ? error.message : String(error),
      }, 500);
    }
  }
);

/**
 * Get collection statistics
 * GET /api/admin/market-intelligence/collect/stats
 */
app.get('/collect/stats', async (c) => {
  const { repository } = getServices(c);

  const stats = await repository.getCollectionStatistics();

  return c.json(stats);
});

export default app;