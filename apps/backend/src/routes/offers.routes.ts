/**
 * Offers Routes
 *
 * API endpoints for affiliate offer detection using deterministic and AI methods.
 *
 * Single Responsibility: Route handlers for offer detection
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createUserRepository } from '../repositories';
import { AffiliatesRepository } from '../repositories/affiliates.repository';
import { createBudgetRepository } from '../repositories/budget.repository';
import { createDeterministicOffersRepository } from '../repositories/deterministic-offers.repository';
import {
  OfferAnalyzerService,
  type ItemEvent,
  type OfferResult,
} from '../services/offer-analyzer.service';
import { createAccountAnalyticsService } from '../services/account-analytics.service';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  filterAndShuffleOffers,
  mergeAndDeduplicateOffers,
  calculateConservativeSavings,
} from '../utils/offer-helpers';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import { sql } from '../db/config';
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
const AnalyzeRequestSchema = z.object({
  budgetId: z.string().uuid(),
  useAI: z.boolean().optional().default(false),
});

/**
 * POST /api/offers/analyze
 *
 * **CONSOLIDATED ENDPOINT** - Detects affiliate offers:
 * 1. Deterministic matching (always, fast, no cost)
 * 2. AI enhancement (if explicitly requested via useAI parameter, slower, costs money, better results)
 *
 * Security:
 * - Requires authentication
 * - User can only analyze their own budget
 * - AI enhancement only runs when useAI=true is passed in request body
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
      cause: validationResult.error,
    });
  }

  const { budgetId, useAI } = validationResult.data;

  try {
    // SECURITY: Verify budget access
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.userHasAccess(
      pgUser.id,
      budgetId,
      user.email,
    );

    if (!hasAccess) {
      throw new HTTPException(403, { message: 'Access denied to this budget' });
    }

    // Fetch budget to verify it exists
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      throw new HTTPException(404, { message: 'Budget not found' });
    }

    // Step 1: Run deterministic detection (fast, free, rule-based)
    console.log('[Offers] Running deterministic detection...');
    const deterministicRepo = createDeterministicOffersRepository(options);
    const deterministicAffiliates = await deterministicRepo.detectOffers(
      pgUser.id,
      budgetId,
    );

    // Convert to OfferResult format
    const affiliatesRepo = new AffiliatesRepository(sql);
    const deterministicOpps = deterministicAffiliates.map((aff) =>
      affiliatesRepo.toOfferResult(aff),
    );
    console.log(
      `[Offers] Deterministic found: ${deterministicOpps.length} offers`,
    );

    let aiOpps: OfferResult[] = [];
    let usedAI = false;

    // Step 2: If frontend explicitly requested AI, enhance with AI
    if (useAI) {
      console.log(
        '[Offers] AI explicitly requested - running AI enhancement...',
      );

      try {
        // Fetch items and accounts (no need for categories or event calculation)
        const { createItemRepository } = await import(
          '../repositories/item.repository'
        );
        const { createAccountRepository } = await import(
          '../repositories/account.repository'
        );
        const { createCategoryRepository } = await import(
          '../repositories/category.repository'
        );

        const itemRepository = createItemRepository(options);
        const accountRepository = createAccountRepository(options);
        const categoryRepository = createCategoryRepository(options);

        const [items, accounts, categories] = await Promise.all([
          itemRepository.findByBudgetId(budgetId),
          accountRepository.findByBudgetId(budgetId),
          categoryRepository.findByBudgetId(budgetId),
        ]);

        console.log(
          `[Offers] Fetched ${items.length} items, ${accounts.length} accounts for AI analysis`,
        );

        if (items.length === 0 && accounts.length === 0) {
          console.log('[Offers] No data found - skipping AI analysis');
        } else {
          const affiliates = await affiliatesRepo.findByTier(0);
          console.log(
            `[Offers] Found ${affiliates.length} affiliates for AI context`,
          );

          if (affiliates.length === 0) {
            console.log(
              '[Offers] No affiliates available - skipping AI analysis',
            );
          } else {
            // Build lightweight budget summary (no events needed)
            const budgetSummary =
              OfferAnalyzerService.buildBudgetSummary(
                items.filter((item): item is NonNullable<typeof item> => item !== null),
                accounts,
                categories,
              );

            console.log(
              `[Offers] Built summary: ${budgetSummary.items.length} items, ${budgetSummary.accounts.length} accounts`,
            );

            // Calculate simplified financial health metrics
            const accountAnalyticsService =
              createAccountAnalyticsService(options);

            // Build minimal item events for account analytics (just need current state, not 12 months)
            const minimalEvents = items
              .filter((item): item is NonNullable<typeof item> => item !== null)
              .flatMap((item) => {
                const category = categories.find((c) => c.id === item.cat);
                const account = accounts.find((a) => a.id === item.act);

                // Create one event per schedule
                return item.sch.map((schedule) => ({
                  id: item.id,
                  nm: item.nm,
                  amt: schedule.amt,
                  sts: 'S' as const,
                  category: category ? { nm: category.nm, typ: category.typ } : undefined,
                  account: account ? { nm: account.nm, bal: account.bal } : undefined,
                  totals: accounts.map(a => ({ nm: a.nm, bal: a.bal })),
                  schedule: {
                    amt: schedule.amt,
                    rep: schedule.rep ?? false,
                  },
                  bnk: item.bnk ?? undefined,
                }));
              });

            const accountAnalysis =
              await accountAnalyticsService.calculateMetrics(
                pgUser.id,
                minimalEvents as ItemEvent[],
              );

            // Build AI messages with context caching
            const { messages, cacheConfig } =
              OfferAnalyzerService.buildMessagesForCache(
                budgetSummary,
                affiliates,
                accountAnalysis,
              );

            // Call AI
            console.log('[Offers] Calling AI provider...');
            const aiProvider = createTrackedAIProvider(options);
            const aiResponse = await aiProvider.getCompletionWithCache(
              pgUser.id,
              'offers-analyze',
              messages,
              cacheConfig,
              'minimal',
              0.1,
              c.get('correlationId'),
            );

            // Mark that we used AI
            usedAI = true;

            // Log cache effectiveness
            if (aiResponse.cacheInfo) {
              console.log(
                `[Offers] AI Cache ${
                  aiResponse.cacheInfo.cacheHit ? 'HIT' : 'MISS'
                }: ` + `${aiResponse.cacheInfo.cachedTokens} tokens cached`,
              );
            }

            // Parse AI response
            const aiResult = OfferAnalyzerService.parseResponse(
              aiResponse.content,
            );
            aiOpps = aiResult.offers;
            console.log(`[Offers] AI found: ${aiOpps.length} offers`);
          }
        }
      } catch (error) {
        console.error(
          '[Offers] AI enhancement failed, falling back to deterministic only:',
          error,
        );
        usedAI = false;
      }
    } else {
      console.log('[Offers] AI not requested - using deterministic only');
    }

    // Step 4: Merge and deduplicate results
    const merged = mergeAndDeduplicateOffers(deterministicOpps, aiOpps);
    console.log(`[Offers] Merged: ${merged.length} unique offers`);

    // Step 5: Filter to max 2 per category and shuffle
    const offers = filterAndShuffleOffers(merged);
    console.log(
      `[Offers] Final (after 2-per-category limit): ${offers.length} offers`,
    );

    // Step 6: Calculate summary
    const summary = {
      totalOffersFound: offers.length,
      totalPotentialCommission: offers.reduce(
        (sum, opp) => sum + opp.commission,
        0,
      ),
      totalConservativeSavings: calculateConservativeSavings(offers),
      categoriesTriggered: Array.from(
        new Set(offers.map((opp) => opp.purposeCategory || 'other')),
      ),
    };

    // Return results
    return c.json({
      offers,
      method: usedAI ? 'deterministic+ai' : 'deterministic',
      usedAI,
      summary,
      generatedAt: new Date().toISOString(),
    });
  } catch (error) {
    console.error('[Offers] Analysis error:', error);
    throw new HTTPException(500, {
      message: 'Failed to analyze offers. Please try again later.',
    });
  }
});

/**
 * GET /api/offers/available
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
      count: totalCount,
    });
  } catch (error) {
    console.error('Error checking affiliate availability:', error);
    return c.json({
      available: false,
      count: 0,
    });
  }
});

/**
 * GET /api/offers/affiliates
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
      count: formattedAffiliates.length,
    });
  } catch (error) {
    console.error('Error fetching affiliates:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch affiliates',
    });
  }
});

/**
 * GET /api/offers/stats
 *
 * Returns statistics about available affiliate programs.
 */
router.get('/stats', async (c) => {
  try {
    const affiliatesRepo = new AffiliatesRepository(sql);

    const [byTier, byCategory, total] = await Promise.all([
      affiliatesRepo.countByTier(),
      affiliatesRepo.countByCategory(),
      affiliatesRepo.countAll(),
    ]);

    return c.json({
      totalAffiliates: total,
      byTier,
      byCategory,
    });
  } catch (error) {
    console.error('Error fetching stats:', error);
    throw new HTTPException(500, {
      message: 'Failed to fetch statistics',
    });
  }
});

export default router;
