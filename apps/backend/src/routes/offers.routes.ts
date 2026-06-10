/**
 * Offers Routes
 *
 * API endpoints for Amazon product recommendations with optional AI enhancement.
 *
 * Single Responsibility: Route handlers for product recommendations
 */

import { Hono } from 'hono';
import { authMiddleware } from '../middleware/auth';
import { createBudgetRepository } from '../repositories/budget.repository';
import { createDeterministicOffersRepository } from '../repositories/deterministic-offers.repository';
import {
  createAmazonProductsRepository,
  type MatchedAmazonProduct,
} from '../repositories/amazon-products.repository';
import {
  createAmazonCategoriesRepository,
  type MatchedAmazonCategory,
} from '../repositories/amazon-categories.repository';
import { AmazonSearchTermService } from '../services/amazon-search-term.service';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import { z } from 'zod';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';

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

// Validation schemas
const AnalyzeRequestSchema = z.object({
  budgetId: z.uuid(),
  useAI: z.boolean().optional().default(false),
});

/**
 * POST /api/offers/analyze
 *
 * Fetches Amazon product recommendations based on user's spending patterns.
 *
 * Without AI (useAI=false): Uses expense category names for full-text search
 * With AI (useAI=true): AI analyzes spending to generate better search terms
 *
 * Security:
 * - Requires authentication
 * - User can only analyze their own budget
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

    const amazonRepo = createAmazonProductsRepository(options);
    const amazonCategoriesRepo = createAmazonCategoriesRepository(options);
    const deterministicRepo = createDeterministicOffersRepository(options);
    let amazonProducts: MatchedAmazonProduct[] = [];
    let amazonCategories: MatchedAmazonCategory[] = [];
    let usedAI = false;

    if (useAI) {
      // AI-enhanced: Generate search terms from spending patterns
      console.log(
        '[Offers] AI requested - generating search terms from budget data...',
      );

      try {
        // Fetch budget data for AI analysis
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
          itemRepository.findByBudgetId(pgUser.id, budgetId),
          accountRepository.findByBudgetId(pgUser.id, budgetId),
          categoryRepository.findByBudgetId(pgUser.id, budgetId),
        ]);

        console.log(
          `[Offers] Fetched ${items.length} items, ${accounts.length} accounts, ${categories.length} categories`,
        );

        if (items.length === 0) {
          console.log(
            '[Offers] No items found - falling back to category search',
          );
        } else {
          // Build spending summary for AI
          const summary = AmazonSearchTermService.buildSpendingSummary(
            items.filter(
              (item): item is NonNullable<typeof item> => item !== null,
            ),
            categories,
            accounts,
          );

          console.log(
            `[Offers] Built summary: ${summary.items.length} items, ${summary.categories.length} categories`,
          );

          // Generate AI messages
          const messages = AmazonSearchTermService.generateMessages(summary);

          // Call AI
          console.log('[Offers] Calling AI for search term generation...');
          const aiProvider = createTrackedAIProvider(options);
          const aiResponse = await aiProvider.getCompletion(
            pgUser.id,
            'amazon-search-terms',
            messages,
            'minimal',
            0.3,
            c.get('correlationId'),
            undefined,
            { firebaseUid: user.uid, limitCents: MONTHLY_AI_BUDGET_CENTS },
          );

          // Parse search terms from AI response
          const { terms } = AmazonSearchTermService.parseSearchTerms(
            aiResponse.content,
          );

          console.log(
            `[Offers] AI generated ${terms.length} search terms:`,
            terms,
          );

          if (terms.length > 0) {
            // Use AI-generated terms to find products and categories
            const [products, categories] = await Promise.all([
              amazonRepo.findBySearchTerms(terms, 2, 10),
              amazonCategoriesRepo.findByCategories(terms, 2, 6),
            ]);
            amazonProducts = products;
            amazonCategories = categories;
            usedAI = true;
            console.log(
              `[Offers] Found ${amazonProducts.length} products, ${amazonCategories.length} categories from AI terms`,
            );
          }
        }
      } catch (error) {
        console.error('[Offers] AI search term generation failed:', error);
        // Fall through to deterministic matching below
      }
    }

    // Fallback: Deterministic category matching (if AI not used or failed)
    if (!usedAI) {
      console.log('[Offers] Using deterministic weighted matching...');
      const weightedTerms = await deterministicRepo.getWeightedSearchTerms(
        pgUser.id,
        budgetId,
      );
      console.log(
        `[Offers] Found ${weightedTerms.length} weighted search terms`,
      );

      if (weightedTerms.length > 0) {
        // Log top terms for debugging
        const topTerms = weightedTerms
          .slice(0, 10)
          .map((t) => `${t.term} (${t.weight})`);
        console.log(`[Offers] Top terms: ${topTerms.join(', ')}`);

        // Use weighted matching for categories
        amazonCategories = await amazonCategoriesRepo.findByWeightedTerms(
          weightedTerms.map((t) => ({ term: t.term, weight: t.weight })),
          6,
        );

        // Also fetch products using category names for backward compat
        const categoryNames = weightedTerms
          .filter((t) => t.source === 'category')
          .map((t) => t.term);
        if (categoryNames.length > 0) {
          amazonProducts = await amazonRepo.findByCategories(
            categoryNames,
            3,
            10,
          );
        }

        console.log(
          `[Offers] Found ${amazonProducts.length} products, ${amazonCategories.length} categories`,
        );
      }
    }

    // Calculate summary
    const summary = {
      totalOffersFound: 0,
      totalPotentialCommission: 0,
      totalConservativeSavings: 0,
      categoriesTriggered: [] as string[],
    };

    // Return results
    return c.json({
      offers: [],
      amazonProducts,
      amazonCategories,
      method: usedAI ? 'ai-enhanced' : 'deterministic',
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

export default router;
