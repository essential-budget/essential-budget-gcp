/**
 * Offers Analytics Routes
 *
 * API endpoints for affiliate offer analytics tracking and reporting.
 *
 * Single Responsibility: Route handlers for analytics features
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import {
  createUserRepository,
  createAffiliateAnalyticsRepository,
} from '../repositories';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId?: string;
  correlationId?: string;
  startTime?: number;
}

const router = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
router.use('*', authMiddleware);

// Helper to ensure PostgreSQL user exists
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '', undefined);
}

// Validation schemas
const AnalyticsEventSchema = z.object({
  affiliateId: z.string(),
  eventType: z.enum([
    'offer_shown',
    'offer_clicked',
    'offer_dismissed',
    'conversion_reported',
  ]),
  context: z.record(z.string(), z.unknown()).optional().default({}),
  sessionId: z.string().optional(),
});

/**
 * POST /api/offers/analytics
 *
 * Track affiliate offer interaction events.
 * Used for data-driven optimization of recommendations.
 *
 * Security:
 * - Requires authentication
 * - User can only track their own events
 *
 * Request Body:
 * {
 *   "affiliateId": "hysa-cit-bank",
 *   "eventType": "offer_shown" | "offer_clicked" | "offer_dismissed" | "conversion_reported",
 *   "context": {...},  // Optional metadata
 *   "sessionId": "..."  // Optional session tracking
 * }
 */
router.post('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = AnalyticsEventSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid analytics data',
      cause: validationResult.error,
    });
  }

  const { affiliateId, eventType, context, sessionId } = validationResult.data;

  try {
    const analyticsRepo = createAffiliateAnalyticsRepository(options);
    await analyticsRepo.trackEvent({
      userId: pgUser.id,
      affiliateId,
      eventType,
      context: context || {},
      sessionId: sessionId || null,
      correlationId: c.get('correlationId') || null,
    });

    return c.json({ success: true });
  } catch (error) {
    console.error('Error tracking analytics event:', error);
    throw new HTTPException(500, {
      message: 'Failed to track event',
    });
  }
});

/**
 * GET /api/offers/analytics/performance
 *
 * Get affiliate performance metrics (last 30 days).
 * Returns CTR, conversion rates, revenue estimates.
 *
 * Security:
 * - Requires authentication
 *
 * Response:
 * {
 *   "performance": [...]
 * }
 */
router.get('/performance', async (c) => {
  const options = getRepositoryOptions(c);

  try {
    const analyticsRepo = createAffiliateAnalyticsRepository(options);
    const performance = await analyticsRepo.getPerformanceMetrics();

    return c.json({ performance });
  } catch (error) {
    console.error('Error fetching performance data:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch performance data',
    });
  }
});

export default router;
