/**
 * Opportunities Routes
 *
 * API endpoints for affiliate opportunity detection using deterministic and AI methods.
 *
 * Single Responsibility: Route handlers for opportunity detection
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository, createHistoryRepository } from '../repositories';
import { AffiliatesRepository } from '../repositories/affiliates.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { createDeterministicOpportunitiesRepository } from '../repositories/deterministic-opportunities.repository';
import {
  OpportunityAnalyzerService,
  type ItemEvent,
  type OpportunityResult
} from '../services/opportunity-analyzer.service';
import { createAccountAnalyticsService } from '../services/account-analytics.service';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  filterAndShuffleOpportunities,
  mergeAndDeduplicateOpportunities,
  calculateConservativeSavings
} from '../utils/opportunity-helpers';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { sql } from '../db/config';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import type { ItemEventStatus, ItemEvent as SharedItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import { calculateItemEvents } from '@my-eb-app/shared';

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
const AnalyzeRequestSchema = z.object({
  budgetId: z.string().uuid()
});

/**
 * POST /api/opportunities/analyze
 *
 * **CONSOLIDATED ENDPOINT** - Detects affiliate opportunities using both methods:
 * 1. Deterministic matching (always, fast, no cost)
 * 2. AI enhancement (if user consented, slower, costs money, better results)
 *
 * Security:
 * - Requires authentication
 * - User can only analyze their own budget
 * - AI enhancement requires user consent (dontAskAiOpps setting)
 */
router.post('/analyze', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const pgUser = await ensurePostgresUser(user.uid, user.email, options);

  // Validate request body
  const body = await c.req.json();
  const validationResult = AnalyzeRequestSchema.safeParse(body);

  if (!validationResult.success) {
    throw new HTTPException(400, {
      message: 'Invalid request data',
      cause: validationResult.error
    });
  }

  const { budgetId } = validationResult.data;

  try {
    // SECURITY: Verify budget access
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId, user.email);

    if (!hasAccess) {
      throw new HTTPException(403, { message: 'Access denied to this budget' });
    }

    // Fetch budget to verify it exists
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      throw new HTTPException(404, { message: 'Budget not found' });
    }

    // Step 1: Run deterministic detection (fast, free, rule-based)
    console.log('[Opportunities] Running deterministic detection...');
    const deterministicRepo = createDeterministicOpportunitiesRepository(options);
    const deterministicAffiliates = await deterministicRepo.detectOpportunities(pgUser.id, budgetId);

    // Convert to OpportunityResult format
    const affiliatesRepo = new AffiliatesRepository(sql);
    const deterministicOpps = deterministicAffiliates.map(aff =>
      affiliatesRepo.toOpportunityResult(aff)
    );
    console.log(`[Opportunities] Deterministic found: ${deterministicOpps.length} opportunities`);

    // Step 2: Check if user consented to AI enhancement
    const userRepository = createUserRepository(options);
    const settings = await userRepository.loadSettings(pgUser.id);
    console.log('[Opportunities] Loaded user settings:', { dontAskAiOpps: settings?.dontAskAiOpps });
    const hasAIConsent = settings?.dontAskAiOpps === true;
    console.log('[Opportunities] Has AI consent:', hasAIConsent);

    let aiOpps: OpportunityResult[] = [];
    let usedAI = false;

    // Step 3: If consented, enhance with AI
    if (hasAIConsent) {
      console.log('[Opportunities] User consented - running AI enhancement...');

      try {
        // Fetch all necessary data for event calculation
        const { createItemRepository } = await import('../repositories/item.repository');
        const { createAccountRepository } = await import('../repositories/account.repository');
        const { createCategoryRepository } = await import('../repositories/category.repository');

        const itemRepository = createItemRepository(options);
        const accountRepository = createAccountRepository(options);
        const categoryRepository = createCategoryRepository(options);

        const [items, accounts, categories, budgetSettings] = await Promise.all([
          itemRepository.findByBudgetId(budgetId),
          accountRepository.findByBudgetId(budgetId),
          categoryRepository.findByBudgetId(budgetId),
          budgetRepository.findById(budgetId)
        ]);

        console.log(`[Opportunities] Fetched ${items.length} items, ${accounts.length} accounts, ${categories.length} categories for AI analysis`);

        // Use ItemEventCalculator to generate 1 year of events
        const gridEvents = calculateItemEvents({
          items: items.filter((item): item is NonNullable<typeof item> => item !== null),
          changes: [], // No changes for AI analysis
          accounts,
          categories,
          settings: {
            plnHd: 0 // No specific plan header needed for AI analysis
          },
          forecastYears: 1 // Generate 1 year of events for AI analysis
        });

        // Filter out header rows and deleted events, extract ItemEvents
        const itemEvents = gridEvents.filter((e) => !e.header && e.sts !== 'D') as ItemEvent[];

        console.log(`[Opportunities] Generated ${itemEvents.length} events from ${items.length} items using ItemEventCalculator`);

        if (itemEvents.length === 0) {
          console.log('[Opportunities] No scheduled items found - skipping AI analysis');
        } else {
          const affiliates = await affiliatesRepo.findByTier(0);
          console.log(`[Opportunities] Found ${affiliates.length} affiliates for AI context`);

          if (affiliates.length === 0) {
            console.log('[Opportunities] No affiliates available - skipping AI analysis');
          } else {
            // Calculate financial health metrics
            const accountAnalyticsService = createAccountAnalyticsService(options);
            const accountAnalysis = await accountAnalyticsService.calculateMetrics(pgUser.id, itemEvents);

            // Build AI messages with context caching
            const { messages, cacheConfig } = OpportunityAnalyzerService.buildMessagesForCache(
              itemEvents,
              affiliates,
              accountAnalysis
            );

            // Call AI
            console.log('[Opportunities] Calling AI provider...');
            const aiProvider = createTrackedAIProvider(options);
            const aiResponse = await aiProvider.getCompletionWithCache(
              pgUser.id,
              'opportunities-analyze',
              messages,
              cacheConfig,
              'low',
              0.1,
              c.get('correlationId')
            );

            // Mark that we used AI
            usedAI = true;

            // Log cache effectiveness
            if (aiResponse.cacheInfo) {
              console.log(
                `[Opportunities] AI Cache ${aiResponse.cacheInfo.cacheHit ? 'HIT' : 'MISS'}: ` +
                `${aiResponse.cacheInfo.cachedTokens} tokens cached`
              );
            }

            // Parse AI response
            const aiResult = OpportunityAnalyzerService.parseResponse(aiResponse.content);
            aiOpps = aiResult.opportunities;
            console.log(`[Opportunities] AI found: ${aiOpps.length} opportunities`);
          }
        }
      } catch (error) {
        console.error('[Opportunities] AI enhancement failed, falling back to deterministic only:', error);
        usedAI = false;
      }
    } else {
      console.log('[Opportunities] User has not consented to AI - using deterministic only');
    }

    // Step 4: Merge and deduplicate results
    const merged = mergeAndDeduplicateOpportunities(deterministicOpps, aiOpps);
    console.log(`[Opportunities] Merged: ${merged.length} unique opportunities`);

    // Step 5: Filter to max 2 per category and shuffle
    const opportunities = filterAndShuffleOpportunities(merged);
    console.log(`[Opportunities] Final (after 2-per-category limit): ${opportunities.length} opportunities`);

    // Step 6: Calculate summary
    const summary = {
      totalOpportunitiesFound: opportunities.length,
      totalPotentialCommission: opportunities.reduce((sum, opp) => sum + opp.commission, 0),
      totalConservativeSavings: calculateConservativeSavings(opportunities),
      categoriesTriggered: Array.from(new Set(opportunities.map(opp => opp.purposeCategory || 'other')))
    };

    // Return results
    return c.json({
      opportunities,
      method: usedAI ? 'deterministic+ai' : 'deterministic',
      usedAI,
      summary,
      generatedAt: new Date().toISOString()
    });

  } catch (error) {
    console.error('[Opportunities] Analysis error:', error);
    throw new HTTPException(500, {
      message: 'Failed to analyze opportunities. Please try again later.'
    });
  }
});

/**
 * GET /api/opportunities/available
 *
 * Quick check if any affiliate programs are configured.
 */
router.get('/available', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);
    const count = await affiliatesRepo.countByTier();
    const totalCount = count.reduce((sum, tier) => sum + tier.count, 0);

    return c.json({
      available: totalCount > 0,
      count: totalCount
    });
  } catch (error) {
    console.error('Error checking affiliate availability:', error);
    return c.json({
      available: false,
      count: 0
    });
  }
});

/**
 * GET /api/opportunities/affiliates
 *
 * Returns list of available affiliate programs for UI display.
 */
router.get('/affiliates', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);

    const tierParam = c.req.query('tier');
    const categoryParam = c.req.query('category');

    let affiliates;

    if (categoryParam) {
      affiliates = await affiliatesRepo.findByCategory(categoryParam);
    } else if (tierParam) {
      const tier = parseInt(tierParam, 10);
      if (isNaN(tier) || tier < 0 || tier > 3) {
        throw new HTTPException(400, { message: 'Invalid tier parameter' });
      }
      affiliates = await affiliatesRepo.findByTier(tier);
    } else {
      affiliates = await affiliatesRepo.findAllEnabled();
    }

    const formattedAffiliates = affiliatesRepo.formatForUi(affiliates);

    return c.json({
      affiliates: formattedAffiliates,
      count: formattedAffiliates.length
    });

  } catch (error) {
    console.error('Error fetching affiliates:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch affiliates'
    });
  }
});

/**
 * GET /api/opportunities/stats
 *
 * Returns statistics about available affiliate programs.
 */
router.get('/stats', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);

    const [byTier, byCategory, total] = await Promise.all([
      affiliatesRepo.countByTier(),
      affiliatesRepo.countByCategory(),
      affiliatesRepo.countAll()
    ]);

    return c.json({
      totalAffiliates: total,
      byTier,
      byCategory
    });

  } catch (error) {
    console.error('Error fetching stats:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch statistics'
    });
  }
});

export default router;
