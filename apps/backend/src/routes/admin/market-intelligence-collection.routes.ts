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
import { collectionOrchestrator } from '../../services/market-intelligence/collection-orchestrator';
import { MarketIntelligenceRepository } from '../../repositories/admin-market-intelligence.repository';
import type { Context } from 'hono';
import type { DecodedIdToken } from 'firebase-admin/auth';

type Variables = {
  user?: DecodedIdToken;
  adminEmail?: string;
};

const app = new Hono<{ Variables: Variables }>();

// Apply admin middleware to all routes
app.use('*', requireAdmin);

// Initialize repository
const getRepository = (_c: Context) => {
  return new MarketIntelligenceRepository();
};

/**
 * Trigger manual collection for all active sources
 * POST /api/admin/market-intelligence/manual-collection
 *
 * Fire-and-forget pattern: Enqueues a Cloud Task and returns immediately.
 * The actual collection work happens asynchronously in the background.
 */
app.post('/manual-collection', async (c) => {
  const adminEmail = c.get('adminEmail') || '';

  const result = await collectionOrchestrator.triggerFullCollection(adminEmail);

  if (result.success) {
    return c.json({
      message: result.message,
      runId: result.runId,
      taskName: result.taskName,
    });
  } else {
    return c.json({
      error: result.error,
      runId: result.runId,
      details: result.details,
    }, 500);
  }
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
    const { sourceId } = c.req.param();
    const adminEmail = c.get('adminEmail') || '';

    const result = await collectionOrchestrator.triggerSourceCollection(sourceId, adminEmail);

    if (result.success) {
      return c.json({
        message: result.message,
        runId: result.runId,
        sourceId,
        taskName: result.taskName,
      });
    } else {
      const statusCode = result.error === 'Source not found' ? 404 : 500;
      return c.json({
        error: result.error,
        runId: result.runId,
        sourceId,
        details: result.details,
      }, statusCode);
    }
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
    const repository = getRepository(c);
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
    const repository = getRepository(c);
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
  const repository = getRepository(c);

  const stats = await repository.getCollectionStatistics();

  return c.json(stats);
});

export default app;