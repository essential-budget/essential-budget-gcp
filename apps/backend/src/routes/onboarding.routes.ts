/**
 * Onboarding Routes
 * API endpoints for onboarding analytics and sample budget creation.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import { createOnboardingAnalyticsRepository } from '../repositories';
import { getRepositoryOptions } from '../utils/repository-helpers';
import {
  createSampleBudget,
  userHasBudgets,
  getOnboardingThemes,
  getOnboardingIconSets,
} from '../services/sample-budget.service';
import { ensurePostgresUser } from '../utils/user-helpers';
import { sql } from '../db/config';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  pgUserId: string;
}

const onboardingRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes
onboardingRoutes.use('*', authMiddleware);

// Schema for tracking events
const TrackEventSchema = z.object({
  eventType: z.string().min(1).max(50),
  eventCategory: z
    .enum(['onboarding', 'engagement', 'retention', 'feature_usage'])
    .optional(),
  pagePath: z.string().max(500).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  sessionId: z.string().max(100).optional(),
});

// POST /api/onboarding/events - Track an onboarding event
onboardingRoutes.post('/events', jsonValidator(TrackEventSchema), async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const body = await c.req.json();

  try {
    const pgUser = await ensurePostgresUser(fbUser.uid, fbUser.email, options);

    const analyticsRepo = createOnboardingAnalyticsRepository(options);
    const eventId = await analyticsRepo.trackEvent(pgUser.id, body);

    return c.json({ success: true, eventId });
  } catch (error) {
    console.error('Error tracking onboarding event:', error);
    // Fire-and-forget pattern: don't fail the request
    return c.json({ success: true, eventId: null });
  }
});

// POST /api/onboarding/events/batch - Track multiple events at once
const BatchEventsSchema = z.object({
  events: z.array(TrackEventSchema).max(20),
});

onboardingRoutes.post(
  '/events/batch',
  jsonValidator(BatchEventsSchema),
  async (c) => {
    const fbUser = c.get('user');
    if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const { events } = await c.req.json();

    try {
      const pgUser = await ensurePostgresUser(
        fbUser.uid,
        fbUser.email,
        options,
      );

      const analyticsRepo = createOnboardingAnalyticsRepository(options);
      await analyticsRepo.trackEvents(pgUser.id, events);

      return c.json({ success: true });
    } catch (error) {
      console.error('Error tracking batch events:', error);
      return c.json({ success: true });
    }
  },
);

// GET /api/onboarding/progress - Get user's onboarding funnel progress
onboardingRoutes.get('/progress', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(fbUser.uid, fbUser.email, options);

    const analyticsRepo = createOnboardingAnalyticsRepository(options);
    const progress = await analyticsRepo.getUserFunnelProgress(pgUser.id);

    return c.json(
      progress || {
        completedSignup: true,
        completedWelcome: false,
        completedBudget: false,
        completedAccount: false,
        completedItem: false,
        completedPlanner: false,
        engagementDays: 0,
        retentionStatus: 'new',
      },
    );
  } catch (error) {
    console.error('Error fetching onboarding progress:', error);
    return c.json({ error: 'Failed to fetch progress' }, 500);
  }
});

// GET /api/onboarding/themes - Get popular themes for onboarding wizard
onboardingRoutes.get('/themes', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const result = await getOnboardingThemes();
    return c.json(result);
  } catch (error) {
    console.error('Error fetching onboarding themes:', error);
    return c.json({ error: 'Failed to fetch themes' }, 500);
  }
});

// GET /api/onboarding/icon-sets - Get popular icon sets for onboarding wizard
onboardingRoutes.get('/icon-sets', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const result = await getOnboardingIconSets();
    return c.json(result);
  } catch (error) {
    console.error('Error fetching onboarding icon sets:', error);
    return c.json({ error: 'Failed to fetch icon sets' }, 500);
  }
});

// Schema for sample budget creation
const CreateSampleBudgetSchema = z.object({
  themeId: z.string().uuid().optional(),
  iconSetId: z.string().uuid().optional(),
});

// POST /api/onboarding/sample-budget - Create a sample budget for the user
onboardingRoutes.post(
  '/sample-budget',
  jsonValidator(CreateSampleBudgetSchema),
  async (c) => {
    const fbUser = c.get('user');
    if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

    const options = getRepositoryOptions(c);
    const body = await c.req.json();

    try {
      const pgUser = await ensurePostgresUser(
        fbUser.uid,
        fbUser.email,
        options,
      );

      // Check if user already has budgets (prevents duplicates)
      const hasBudgets = await userHasBudgets(pgUser.id);
      if (hasBudgets) {
        return c.json(
          {
            success: false,
            error: 'User already has budgets',
            code: 'BUDGETS_EXIST',
          },
          400,
        );
      }

      // Create sample budget with optional custom theme and icon set
      const result = await createSampleBudget({
        pgUserId: pgUser.id,
        firebaseUid: fbUser.uid,
        correlationId: options.correlationId,
        themeId: body.themeId,
        iconSetId: body.iconSetId,
      });

      // Track the event
      const analyticsRepo = createOnboardingAnalyticsRepository(options);
      await analyticsRepo.trackEvent(pgUser.id, {
        eventType: 'sample_budget_created',
        eventCategory: 'onboarding',
        metadata: {
          budgetId: result.budgetId,
          accountCount: result.accountCount,
          categoryCount: result.categoryCount,
          itemCount: result.itemCount,
        },
      });

      return c.json({
        success: true,
        budgetId: result.budgetId,
        accountCount: result.accountCount,
        categoryCount: result.categoryCount,
        itemCount: result.itemCount,
      });
    } catch (error) {
      console.error('Error creating sample budget:', error);
      return c.json({ error: 'Failed to create sample budget' }, 500);
    }
  },
);

// POST /api/onboarding/complete-welcome - Mark welcome modal as completed
onboardingRoutes.post('/complete-welcome', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(fbUser.uid, fbUser.email, options);

    // Update settings
    await sql`
      UPDATE user_settings
      SET welcome_complete = TRUE, updated_at = NOW()
      WHERE user_id = ${pgUser.id}::uuid
    `;

    // Track the event
    const analyticsRepo = createOnboardingAnalyticsRepository(options);
    await analyticsRepo.trackEvent(pgUser.id, {
      eventType: 'welcome_completed',
      eventCategory: 'onboarding',
    });

    return c.json({ success: true });
  } catch (error) {
    console.error('Error completing welcome:', error);
    return c.json({ error: 'Failed to complete welcome' }, 500);
  }
});

export default onboardingRoutes;
