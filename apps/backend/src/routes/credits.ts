/**
 * Credits Routes
 *
 * API endpoints for icon generation credits management.
 * Includes client-initiated reconciliation for missed webhooks.
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { ensurePostgresUser } from '../utils/user-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { createCreditPackRepository } from '../repositories/credit-pack.repository';
import { createCreditsService } from '../services/credits.service';
import {
  checkPurchaseStatus,
  reconcileTransaction,
} from '../services/credit-reconciliation.service';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';
import { ConsumeCreditsRequestSchema, CREDIT_TIERS } from '@my-eb-app/shared';
import { z } from 'zod';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Paddle transaction IDs are prefixed with "txn_" followed by alphanumeric characters
const PaddleTransactionIdSchema = z.string().regex(/^txn_[a-zA-Z0-9]+$/, {
  message: 'Invalid transaction ID format',
});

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
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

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
      discount: tier.discount,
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
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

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
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

  // Validate request body
  const body = await c.req.json();
  const parseResult = ConsumeCreditsRequestSchema.safeParse(body);

  if (!parseResult.success) {
    return c.json(
      { error: 'Invalid request', details: parseResult.error.flatten() },
      400,
    );
  }

  const { amt, reason, iconSetId, iconKey } = parseResult.data;

  const creditsService = createCreditsService();
  const result = await creditsService.consumeCredits({
    pgUserId: pgUser.id,
    firebaseUid: user.uid,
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
      402, // Payment Required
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
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

  const creditPackRepo = createCreditPackRepository();
  const packs = await creditPackRepo.findByUserId(pgUser.id);

  return c.json({ packs });
});

// ============================================================================
// CLIENT-INITIATED RECONCILIATION ENDPOINTS
// ============================================================================
// Used when webhook hasn't arrived yet - frontend polls then fetches from Paddle API

/**
 * GET /api/credits/purchase-status/:transactionId
 * Fast DB lookup to check if a purchase has been processed
 *
 * Called by frontend after checkout completes to check if webhook processed it.
 * Returns found: true with credit details if in DB, found: false otherwise.
 */
creditsRoutes.get('/purchase-status/:transactionId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const { transactionId } = c.req.param();

  // Validate transaction ID format
  const parseResult = PaddleTransactionIdSchema.safeParse(transactionId);
  if (!parseResult.success) {
    return c.json({ found: false, error: 'Invalid transaction ID' }, 400);
  }

  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

  const result = await checkPurchaseStatus(transactionId, pgUser.id);
  return c.json(result);
});

/**
 * POST /api/credits/reconcile/:transactionId
 * Fetch transaction from Paddle API and process it
 *
 * Called when webhook hasn't arrived within timeout (30s).
 * Fetches transaction directly from Paddle API, verifies user ownership,
 * and processes through idempotent handler.
 *
 * RATE LIMITED: 10 requests per minute per user to prevent Paddle API abuse.
 */
creditsRoutes.post('/reconcile/:transactionId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const { transactionId } = c.req.param();

  // Validate transaction ID format
  const parseResult = PaddleTransactionIdSchema.safeParse(transactionId);
  if (!parseResult.success) {
    return c.json({ found: false, error: 'Invalid transaction ID' }, 400);
  }

  const requestId = c.get('correlationId') || 'reconcile';
  const options = getRepositoryOptions(c);
  const timezone = c.req.header('X-Timezone');
  const pgUser = await ensurePostgresUser(
    user.uid,
    user.email,
    options,
    timezone,
  );

  // Rate limit check (10 requests per minute per user)
  const rateLimitResult = await checkRateLimit(
    `reconcile:${pgUser.id}`,
    RATE_LIMITS.RECONCILIATION,
  );

  if (!rateLimitResult.allowed) {
    return c.json(
      {
        found: false,
        error: 'Too many requests. Please try again later.',
        retryAfter: rateLimitResult.resetInSeconds,
      },
      429,
    );
  }

  try {
    const result = await reconcileTransaction({
      transactionId,
      firebaseUid: user.uid,
      pgUserId: pgUser.id,
      userEmail: user.email || '',
      requestId,
      ipAddress: c.req.header('x-forwarded-for')?.split(',')[0]?.trim(),
      userAgent: c.req.header('user-agent'),
    });

    // Return 404 for "not found" errors to distinguish from other errors
    if (!result.found && result.error === 'Transaction not found') {
      return c.json(result, 404);
    }

    return c.json(result);
  } catch (error) {
    console.error(
      `[${requestId}] Failed to reconcile transaction ${transactionId}:`,
      error,
    );
    return c.json({ found: false, error: 'Failed to fetch transaction' }, 500);
  }
});

export default creditsRoutes;
