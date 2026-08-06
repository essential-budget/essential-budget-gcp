/**
 * Onboarding Routes
 * API endpoints for the onboarding wizard: themes, icon sets, sample budget
 * creation, and the welcome flow.
 */

import { Hono } from 'hono';
import { z } from 'zod';
import { authMiddleware } from '../middleware/auth';
import { jsonValidator } from '../utils/validation-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import {
  createSampleBudget,
  userHasBudgets,
  getOnboardingThemes,
  getOnboardingIconSets,
} from '../services/sample-budget.service';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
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

// GET /api/onboarding/themes - Get popular themes for onboarding wizard
onboardingRoutes.get('/themes', async (c) => {
  const fbUser = c.get('user');
  if (!fbUser) return c.json({ error: 'Unauthorized' }, 401);

  try {
    // The wizard's theme step shows COMMUNITY themes, which the account-wide
    // UGC consent must cover (D-040). A brand-new user has not consented yet,
    // so return an empty list instead of a 403: the wizard degrades to the
    // default theme rather than breaking, and community themes appear in the
    // pickers once consent is granted there.
    const pgUser = await getAuthenticatedPgUser(c, getRepositoryOptions(c));
    if (pgUser.ugc !== true) {
      return c.json({ themes: [], defaultThemeId: null });
    }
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
    // Same consent gate as /themes above (D-040): empty list pre-consent.
    const pgUser = await getAuthenticatedPgUser(c, getRepositoryOptions(c));
    if (pgUser.ugc !== true) {
      return c.json({ iconSets: [], defaultIconSetId: null });
    }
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
      const pgUser = await getAuthenticatedPgUser(c, options);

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

      return c.json({
        success: true,
        budgetId: result.budgetId,
        accountCount: result.accountCount,
        categoryCount: result.categoryCount,
        flowCount: result.flowCount,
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
    const pgUser = await getAuthenticatedPgUser(c, options);

    // Update settings
    await sql`
      UPDATE user_settings
      SET welcome_complete = TRUE, updated_at = NOW()
      WHERE user_id = ${pgUser.id}::uuid
    `;

    return c.json({ success: true });
  } catch (error) {
    console.error('Error completing welcome:', error);
    return c.json({ error: 'Failed to complete welcome' }, 500);
  }
});

export default onboardingRoutes;
