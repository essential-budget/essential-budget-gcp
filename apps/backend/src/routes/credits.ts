/**
 * Credits Routes
 *
 * API endpoints for icon generation credits management.
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { ensurePostgresUser } from '../utils/user-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createCreditPackRepository } from '../repositories/credit-pack.repository';
import { createCreditsService } from '../services/credits.service';
import { ConsumeCreditsRequestSchema, CREDIT_TIERS } from '@my-eb-app/shared';
import type { DecodedIdToken } from 'firebase-admin/auth';

interface CreditsContext {
  user: DecodedIdToken;
  pgUserId: string;
  correlationId?: string;
}

const creditsRoutes = new Hono<{ Variables: CreditsContext }>();

// Apply auth middleware to all routes except /prices
creditsRoutes.use('*', async (c, next) => {
  // Skip auth for /prices endpoint (public)
  if (c.req.path.endsWith('/prices')) {
    return next();
  }
  return authMiddleware(c, next);
});

/**
 * GET /api/credits/balance
 * Get current credit balance for authenticated user
 */
creditsRoutes.get('/balance', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

  const creditPackRepo = createCreditPackRepository();
  const balance = await creditPackRepo.getBalance(pgUser.id);

  return c.json(balance);
});

/**
 * GET /api/credits/prices
 * Get available credit price tiers
 * Public endpoint (no auth required) for displaying prices
 */
creditsRoutes.get('/prices', async (c) => {
  const tiers = CREDIT_TIERS.map((tier, index) => {
    const priceIds = [
      process.env.PADDLE_CREDITS_100_PRICE_ID,
      process.env.PADDLE_CREDITS_250_PRICE_ID,
      process.env.PADDLE_CREDITS_500_PRICE_ID,
      process.env.PADDLE_CREDITS_1000_PRICE_ID,
    ];

    return {
      priceId: priceIds[index] || '',
      credits: tier.credits,
      price: tier.price,
      priceFmt: `$${tier.price.toFixed(2)}`,
      pricePerCredit: tier.price / tier.credits,
    };
  });

  return c.json({ tiers });
});

/**
 * GET /api/credits/can-purchase/:credits
 * Check if user can purchase the specified number of credits
 */
creditsRoutes.get('/can-purchase/:credits', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

  const credits = parseInt(c.req.param('credits'), 10);

  if (isNaN(credits) || credits <= 0) {
    return c.json({ allowed: false, reason: 'Invalid credit amount' }, 400);
  }

  const creditsService = createCreditsService();
  const result = await creditsService.canPurchase(pgUser.id, credits);

  return c.json(result);
});

/**
 * POST /api/credits/consume
 * Consume credits for icon generation
 *
 * NOTE: Per-user rate limiting is handled by the credits system itself -
 * users can only consume as many credits as they've purchased.
 * Cloud Armor provides IP-based abuse protection at the edge.
 */
creditsRoutes.post('/consume', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

  // Validate request body
  const body = await c.req.json();
  const parseResult = ConsumeCreditsRequestSchema.safeParse(body);

  if (!parseResult.success) {
    return c.json(
      { error: 'Invalid request', details: parseResult.error.flatten() },
      400
    );
  }

  const { amt, reason, iconSetId, iconKey } = parseResult.data;

  const creditsService = createCreditsService();
  const result = await creditsService.consumeCredits({
    pgUserId: pgUser.id,
    userEmail: user.email || '',
    amount: amt,
    reason,
    iconSetId,
    iconKey,
  });

  if (!result.success) {
    return c.json(
      {
        success: false,
        remaining: result.remaining,
        error: result.error,
      },
      402 // Payment Required
    );
  }

  return c.json({
    success: true,
    remaining: result.remaining,
  });
});

/**
 * GET /api/credits/history
 * Get credit pack history for authenticated user
 */
creditsRoutes.get('/history', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(user.uid, user.email, options, timezone);

  const creditPackRepo = createCreditPackRepository();
  const packs = await creditPackRepo.findByUserId(pgUser.id);

  return c.json({ packs });
});

export default creditsRoutes;
