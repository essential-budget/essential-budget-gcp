import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { requirePremium } from '../middleware/auth';
import { CommunityPricesService } from '../lib/features/community-prices/community-prices.service';
import { rateLimiter } from '../lib/security/rate-limiter';
import type { AuthenticatedUser } from '../middleware/auth';

// Type-safe Hono app
type Variables = {
  user: AuthenticatedUser;
};

const app = new Hono<{ Variables: Variables }>();

/**
 * POST /api/prices/community
 * Submit or query community-sourced price data
 */
app.post('/community', requirePremium, async (c) => {
  try {
    const user = c.get('user');
    const userId = user.uid;

    // Check rate limit (100 price submissions per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'price-submission',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Rate limit exceeded. Maximum 100 price submissions per day.'
      });
    }

    const body = await c.req.json();
    const { action, data } = body;

    if (!action || !data) {
      throw new HTTPException(400, {
        message: 'Missing required fields: action and data'
      });
    }

    const service = new CommunityPricesService();

    switch (action) {
      case 'submit': {
        const { store, location, items, privacySettings } = data;

        if (!store || !items || !Array.isArray(items)) {
          throw new HTTPException(400, {
            message: 'Submit action requires store and items array'
          });
        }

        const result = await service.submitPrices({
          store,
          location: location || { state: 'Unknown' },
          items,
          privacySettings: privacySettings || { shareCity: false, shareZipPrefix: false }
        }, userId);

        return c.json({
          success: true,
          submitted: result.submitted,
          failed: result.failed,
          message: `Successfully submitted ${result.submitted} prices`
        });
      }

      case 'query': {
        const { product, state, city } = data;

        if (!product || !state) {
          throw new HTTPException(400, {
            message: 'Query action requires product and state'
          });
        }

        const prices = await service.getCommunityPrices(
          product,
          state,
          city
        );

        return c.json({
          success: true,
          prices,
          count: prices.length
        });
      }

      case 'trends': {
        const { product, state, days = 30 } = data;

        if (!product) {
          throw new HTTPException(400, {
            message: 'Trends action requires product'
          });
        }

        const trends = await service.getPriceTrends(product, state, days);

        return c.json({
          success: true,
          product,
          trends
        });
      }

      default:
        throw new HTTPException(400, {
          message: `Invalid action: ${action}. Valid actions are: submit, query, trends`
        });
    }

  } catch (error) {
    console.error('Community prices error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    return c.json(
      {
        error: 'Failed to process price request',
        details: error instanceof Error ? error.message : 'Unknown error'
      },
      500
    );
  }
});

export { app as pricesRoutes };