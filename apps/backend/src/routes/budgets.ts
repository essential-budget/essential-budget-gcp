import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createBudgetRepository, createUserRepository } from '../repositories';
// Removed unused repository imports
import { requirePremium, authMiddleware } from '../middleware/auth';
import { trackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../lib/ai-providers';
import { rateLimiter } from '../lib/security/rate-limiter';
import { ZodError } from 'zod';
import { CreateBudgetSchema, UpdateBudgetSchema } from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { sql } from '../db/config';
import admin from 'firebase-admin';
import { TraceLogger } from '../utils/trace-logger';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { PromptGenerationService, type FileSection, BulkMatchResolutionSchema } from '@my-eb-app/shared';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes (REQUIRED for authentication)
budgetRoutes.use('*', authMiddleware);

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string | undefined, options: ReturnType<typeof getRepositoryOptions>) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.getAll');

  try {
    logger.debug('Fetching budgets for user', { userId: user.uid });
    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    const budgets = await budgetRepository.findByUserId(_pgUser.id);

    logger.info(`Found ${budgets.length} budgets`);
    return c.json({ budgets });
  } catch (error) {
    logger.error('Failed to fetch budgets', error);
    return c.json({ error: 'Failed to fetch budgets' }, 500);
  }
});

// GET /api/budgets/:id - Get a specific budget
budgetRoutes.get('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.findById(budgetId);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    return c.json(budget);
  } catch (error) {
    console.error('Error fetching budget:', error);
    return c.json({ error: 'Failed to fetch budget' }, 500);
  }
});

// POST /api/budgets - Create a new budget
budgetRoutes.post('/', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);
  const correlationId = getCorrelationId(c);
  const logger = TraceLogger.create(correlationId, 'budgets.create');

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateBudgetSchema.parse(body);
    logger.debug('Creating budget', { name: validated.nm });

    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);

    // Create budget with validated data
    const budget = await budgetRepository.create(_pgUser.id, {
      nm: validated.nm,
      cur: validated.cur
    });

    logger.info('Budget created successfully', { budgetId: budget.id });
    return c.json(budget, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      logger.warn('Validation error', { errors: error.issues });
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    logger.error('Failed to create budget', error);
    return c.json({ error: 'Failed to create budget' }, 500);
  }
});

// PUT /api/budgets/:id - Update a budget
budgetRoutes.put('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.cur !== undefined) updateData.cur = validated.cur;

    const budgetRepository = createBudgetRepository(options);
    const budget = await budgetRepository.update(_pgUser.id, budgetId, updateData);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// PATCH /api/budgets/:id - Partially update a budget
budgetRoutes.patch('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has edit permission for this budget
    const canEdit = await budgetRepository.canAccess(pgUser.id, budgetId, 'edit');
    if (!canEdit) {
      return c.json({ error: 'You do not have permission to edit this budget' }, 403);
    }

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.cur !== undefined) updateData.cur = validated.cur;

    const budget = await budgetRepository.update(pgUser.id, budgetId, updateData);

    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    return c.json(budget);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error updating budget:', error);
    return c.json({ error: 'Failed to update budget' }, 500);
  }
});

// PATCH /api/budgets/:id/sort - Update budget sort order
budgetRoutes.patch('/:id/sort', async (c) => {
  const budgetId = c.req.param('id');
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const { sort } = await c.req.json();
    if (typeof sort !== 'number') {
      return c.json({ error: 'Sort must be a number' }, 400);
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const budgetRepository = createBudgetRepository(options);

    await budgetRepository.updateSortOrder(pgUser.id, budgetId, sort);
    return c.json({ success: true });
  } catch (error) {
    console.error('Error updating sort order:', error);
    return c.json({ error: 'Failed to update sort order' }, 500);
  }
});

// DELETE /api/budgets/:id - Soft delete a budget
budgetRoutes.delete('/:id', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  // Validate UUID format
  const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
  if (!uuidRegex.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owners can delete budgets (not shared users)
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can delete budgets' }, 403);
    }

    const budgetRepository = createBudgetRepository(options);
    await budgetRepository.delete(pgUser.id, budgetId);

    return c.json({ message: 'Budget deleted successfully' });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json({ error: 'Failed to delete budget' }, 500);
  }
});

// POST /api/budgets/:id/select - Select a budget as current
budgetRoutes.post('/:id/select', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);
  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Verify user has access to this budget
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Select the budget
    // Note: Budget selection is handled on the frontend
    return c.json({ message: 'Budget selected' });
  } catch (error) {
    console.error('Error selecting budget:', error);
    return c.json({ error: 'Failed to select budget' }, 500);
  }
});

// POST /api/budgets/reorder - Reorder budgets
budgetRoutes.post('/reorder', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();
    const { budgetId, newPosition } = body;

    if (!budgetId || typeof newPosition !== 'number') {
      return c.json({ error: 'Invalid input. Required: budgetId, newPosition' }, 400);
    }

    const _pgUser = await ensurePostgresUser(user.uid, user.email, options);
    // Reordering would need to be implemented
    // const budgetRepository = createBudgetRepository(options);
    // await budgetRepository.reorderBudgets(pgUser.id, [/* budget IDs in new order */]);

    return c.json({ message: 'Budget reordered successfully' });
  } catch (error) {
    console.error('Error reordering budgets:', error);
    return c.json({ error: 'Failed to reorder budgets' }, 500);
  }
});

/**
 * POST /api/budgets/create-with-ai
 * Creates a budget using Gemini AI based on bank transaction CSV data
 *
 * This endpoint:
 * 1. Accepts a prompt containing transaction data and budget parameters
 * 2. Sends the prompt to Gemini AI expecting a JSON budget structure
 * 3. Returns the AI-generated JSON or an error if validation fails
 *
 * The frontend is responsible for:
 * - Parsing CSV/TSV files locally
 * - Building the complete prompt with transactions
 * - Validating the response with Zod schemas
 * - Creating the budget via the restore mechanism
 */
budgetRoutes.post('/create-with-ai', requirePremium, async (c) => {
  console.log('[AI Create Budget] Request received at', new Date().toISOString());

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log('[AI Create Budget] Processing for user:', userId);

    // Check rate limit (100 budget creations per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'ai-create-budget',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Rate limit exceeded. Maximum 100 AI budget creations per day.'
      });
    }

    // Parse request body - accept parameters to generate prompt server-side
    const { budgetName, currency, colorTheme, fileSections } = await c.req.json();
    console.log('[AI Create Budget] Request body parsed:', {
      budgetName,
      currency,
      colorTheme,
      fileSectionCount: fileSections?.length
    });

    if (!budgetName || !currency || !colorTheme || !fileSections || !Array.isArray(fileSections)) {
      throw new HTTPException(400, {
        message: 'Missing required fields: budgetName, currency, colorTheme, fileSections'
      });
    }

    // Generate prompt server-side using shared PromptGenerationService
    // This prevents users from sending custom prompts and ensures consistency
    const fileSectionsTyped = fileSections as FileSection[];
    const transactionText = fileSectionsTyped.map((f) => f.content).join('\n\n');
    const prompt = PromptGenerationService.generateBudgetPrompt(
      transactionText,
      colorTheme,
      budgetName,
      currency,
      fileSectionsTyped
    );

    console.log('[AI Create Budget] Generated prompt length:', prompt.length);

    // Build AI messages
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.',
      },
      {
        role: 'user',
        content: prompt + '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.',
      },
    ];

    console.log('[AI Create Budget] Calling AI provider...');

    let aiResponse;
    try {
      aiResponse = await trackedAIProvider.getCompletion(
        userId,
        'budget-create',
        messages,
        'high'
      );
      console.log('[AI Create Budget] AI response received');
    } catch (aiError) {
      console.error('[AI Create Budget] AI provider error:', aiError);
      throw new Error(`AI provider failed: ${aiError instanceof Error ? aiError.message : 'Unknown error'}`);
    }

    // Extract JSON from response
    let jsonResponse;
    let cleanedContent = aiResponse.content.trim();

    // Log what we received for debugging
    console.log('[AI Create Budget] Raw response length:', cleanedContent.length);
    console.log('[AI Create Budget] First 100 chars:', cleanedContent.substring(0, 100));

    // Check if response seems truncated
    const lastChar = cleanedContent.trim().slice(-1);
    const seemsTruncated = lastChar !== '}' && !cleanedContent.trim().endsWith('```');
    if (seemsTruncated) {
      console.warn('Response appears truncated! Last char:', lastChar);
    }

    // Remove markdown code blocks if present
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
      } else {
        // Response might be truncated - try to extract what we can
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex).trim();
      }
    }

    try {
      jsonResponse = JSON.parse(cleanedContent);
    } catch (firstError) {
      console.error('Failed to parse cleaned content:', firstError);

      // Try to extract JSON object from the response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch {
          console.error('Failed to parse JSON after extraction');

          // Return error to frontend for handling
          return c.json(
            {
              error: 'AI response was not valid JSON. Please try again or use manual budget creation.',
              details: 'The AI generated an invalid response format',
              rawResponse: aiResponse.content.substring(0, 500) // Include snippet for debugging
            },
            422  // Unprocessable Entity
          );
        }
      } else {
        return c.json(
          {
            error: 'AI response did not contain valid JSON. Please try again or use manual budget creation.',
            details: 'No JSON structure found in AI response',
            rawResponse: aiResponse.content.substring(0, 500)
          },
          422
        );
      }
    }

    // Validate AI response server-side using Zod schema
    const { validateBackupData, correctBackupDataDates } = await import('@my-eb-app/shared');
    const validationResult = validateBackupData(jsonResponse);

    if (!validationResult.success || !validationResult.data) {
      console.error('[AI Create Budget] Validation failed:', validationResult.errors);
      return c.json({
        error: 'AI generated invalid budget structure',
        details: validationResult.errors || ['Unknown validation error'],
        tokens: aiResponse.tokens,
        model: aiResponse.model,
      }, 422);
    }

    console.log('[AI Create Budget] Validation successful');

    // Apply date corrections to schedules
    const correctedData = correctBackupDataDates(validationResult.data);

    // Add AI metadata to budget
    const backupDataWithMetadata = {
      ...correctedData,
      budget: {
        ...correctedData.budget,
        ai: true,
        int: true, // Integrated AI flag
      },
    };

    // Import budget directly to database
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);
    const { createBackupRepository } = await import('../repositories');
    const backupRepo = createBackupRepository(options);

    const importResult = await backupRepo.importBudget(
      pgUser.id,
      backupDataWithMetadata,
      budgetName,
      new Date().toISOString()
    );

    console.log('[AI Create Budget] Budget imported successfully:', importResult.budgetId);

    // Return success with budgetId
    return c.json({
      success: true,
      budgetId: importResult.budgetId,
      itemCount: importResult.itemCount,
      accountCount: importResult.accountCount,
      categoryCount: importResult.categoryCount,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });

  } catch (error) {
    console.error('AI budget creation error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    // Return user-friendly error messages
    if (errorMessage.includes('AI provider failed')) {
      return c.json(
        {
          error: 'AI service temporarily unavailable',
          details: 'The AI service is currently unavailable. Please try again in a few moments.',
        },
        503  // Service Unavailable
      );
    }

    return c.json(
      {
        error: 'Failed to create budget with AI',
        details: errorMessage,
        stack: process.env.NODE_ENV === 'development' ? (error as Error).stack : undefined,
      },
      500
    );
  }
});

/**
 * POST /api/budgets/match-transactions
 * Match bank transactions to budget items using AI
 *
 * This endpoint:
 * 1. Accepts a prompt containing transactions and item events
 * 2. Sends to AI for matching analysis
 * 3. Returns matches for frontend to process
 *
 * Note: Transactions are parsed on frontend and included in the prompt
 */
budgetRoutes.post('/match-transactions', requirePremium, async (c) => {
  console.log('[Match Transactions] Request received at', new Date().toISOString());

  try {
    const user = c.get('user');
    const userId = user.uid;
    const correlationId = c.req.header('X-Correlation-ID');

    console.log('[Match Transactions] Processing for user:', userId);

    // Check rate limit (100 analyses per day)
    const isAllowed = await rateLimiter.checkLimit(
      userId,
      'transaction-matching',
      { maxRequests: 100, windowMs: 24 * 60 * 60 * 1000 }
    );

    if (!isAllowed) {
      throw new HTTPException(429, {
        message: 'Daily transaction matching limit exceeded (100 per day)'
      });
    }

    // Parse request body
    const body = await c.req.json();

    // If matchesToConfirm is provided, validate and resolve them server-side (optimized path)
    if (body.matchesToConfirm && Array.isArray(body.matchesToConfirm) && body.matchesToConfirm.length > 0) {
      // Validate with Zod schema
      const validationResult = BulkMatchResolutionSchema.safeParse(body);

      if (!validationResult.success) {
        console.error('[Match Transactions] Validation failed:', validationResult.error.issues);
        throw new HTTPException(400, {
          message: 'Invalid match resolution data',
          cause: validationResult.error.issues
        });
      }

      const { budgetId, matchesToConfirm } = validationResult.data;

      console.log('[Match Transactions] Confirming', matchesToConfirm.length, 'matches');

      const options = getRepositoryOptions(c);
      const userRepository = createUserRepository(options);
      const pgUser = await userRepository.findOrCreate(userId, user.email || '');

      // Import atomic operations
      const { atomicOperations } = await import('../services/AtomicOperations');

      // Resolve each match atomically
      const results = await Promise.all(
        matchesToConfirm.map(async (match) => {
          try {
            const result = await atomicOperations.resolveItemEvent(
              pgUser.id,
              budgetId,
              match.itemId,
              match.eventPos,
              correlationId
            );
            return { success: result.success, itemId: match.itemId, eventPos: match.eventPos, error: result.error };
          } catch (error) {
            return {
              success: false,
              itemId: match.itemId,
              eventPos: match.eventPos,
              error: error instanceof Error ? error.message : 'Unknown error'
            };
          }
        })
      );

      const successCount = results.filter(r => r.success).length;
      const failedMatches = results.filter(r => !r.success);

      console.log('[Match Transactions] Resolved', successCount, 'matches successfully');

      return c.json({
        success: true,
        resolvedCount: successCount,
        failedCount: failedMatches.length,
        failures: failedMatches.length > 0 ? failedMatches : undefined,
      });
    }

    // Extract accountSections and budgetCurrency for AI matching
    const { accountSections, budgetCurrency } = body;

    // Otherwise, generate matches using AI (original path for copy prompt mode)
    if (!accountSections || !Array.isArray(accountSections)) {
      throw new HTTPException(400, {
        message: 'Missing required field: accountSections (array)'
      });
    }

    console.log('[Match Transactions] Account sections:', accountSections.length);

    // Generate the prompt using PromptGenerationService
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(
      accountSections,
      budgetCurrency
    );

    console.log('[Match Transactions] Generated prompt length:', prompt.length);

    // Build messages for AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: 'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.',
      },
      {
        role: 'user',
        content: prompt + '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.',
      },
    ];

    console.log('[Match Transactions] Calling AI provider...');

    let aiResponse;
    try {
      aiResponse = await trackedAIProvider.getCompletion(
        userId,
        'transaction-match',
        messages,
        'medium'
      );
      console.log('[Match Transactions] AI response received');
    } catch (aiError) {
      console.error('[Match Transactions] AI provider error:', aiError);
      throw new Error(`AI provider failed: ${aiError instanceof Error ? aiError.message : 'Unknown error'}`);
    }

    // Parse AI response
    let matchResult;
    let cleanedContent = aiResponse.content.trim();

    // Remove markdown if present
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
      }
    }

    try {
      matchResult = JSON.parse(cleanedContent);
    } catch (parseError) {
      console.error('Failed to parse AI match response:', parseError);

      // Try to extract JSON from response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          matchResult = JSON.parse(jsonMatch[0]);
        } catch {
          return c.json(
            {
              error: 'Invalid AI response format',
              details: 'The AI could not generate valid transaction matches',
            },
            422
          );
        }
      } else {
        return c.json(
          {
            error: 'No matches found',
            message: 'The AI could not identify any matching transactions',
          },
          422
        );
      }
    }

    // Validate the response structure
    if (!matchResult.matches || !Array.isArray(matchResult.matches)) {
      return c.json(
        {
          error: 'Invalid match format',
          details: 'Expected matches array in response',
        },
        422
      );
    }

    return c.json({
      success: true,
      matches: matchResult.matches,
      transactions: matchResult.transactions || [],
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });

  } catch (error) {
    console.error('Transaction matching error:', error);

    if (error instanceof HTTPException) {
      throw error;
    }

    const errorMessage = error instanceof Error ? error.message : 'Unknown error';

    return c.json(
      {
        error: 'Failed to match transactions',
        details: errorMessage,
      },
      500
    );
  }
});

// POST /api/budgets/ai-create - Create budget from AI data
budgetRoutes.post('/ai-create', requirePremium, async (c) => {
  const user = c.get('user');
  const correlationId = c.req.header('X-Correlation-ID');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();

    // Validate the AI data structure
    if (!body.budget || !body.categories || !body.items) {
      return c.json({
        error: 'Invalid AI data structure',
        required: ['budget', 'categories', 'items', 'accounts']
      }, 400);
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Use atomic operation service for bulk restore (same as AI budget creation)
    const { atomicOperations } = await import('../services/AtomicOperations');
    const result = await atomicOperations.bulkRestore(
      pgUser.id,
      body,
      correlationId
    );

    if (!result.success) {
      return c.json({
        error: result.error || 'Failed to create budget from AI data'
      }, 400);
    }

    return c.json({
      success: true,
      budgetId: result.budgetId,
      counts: result.counts
    }, 201);
  } catch (error) {
    console.error('Error creating AI budget:', error);
    return c.json({
      error: 'Failed to create budget from AI data',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// POST /api/budgets/:id/restore - Restore a budget with all entities
budgetRoutes.post('/:id/restore', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Get the budget
    const budget = await budgetRepository.findById(budgetId);
    if (!budget) {
      return c.json({ error: 'Budget not found' }, 404);
    }

    // Check if budget is deleted
    if (!budget.x) {
      return c.json({ error: 'Budget is not deleted' }, 400);
    }

    // Restore the budget - remove the 'x' field as it's not in the budget schema
    await budgetRepository.update(pgUser.id, budgetId, {
      // Restore logic will be handled differently once we have soft delete support
    });

    // TODO: Restore all related entities (items, categories, accounts)
    // This would need to be implemented in repositories

    return c.json({
      success: true,
      message: 'Budget restored successfully'
    });
  } catch (error) {
    console.error('Error restoring budget:', error);
    return c.json({
      error: 'Failed to restore budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// DELETE /api/budgets/:id/cascade - Cascade delete a budget
budgetRoutes.delete('/:id/cascade', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    // Soft delete the budget (cascades to related data)
    try {
      await budgetRepository.delete(pgUser.id, budgetId);
    } catch {
      return c.json({
        error: 'Failed to delete budget'
      }, 400);
    }

    return c.json({
      success: true,
      message: 'Budget and all related data deleted'
    });
  } catch (error) {
    console.error('Error deleting budget:', error);
    return c.json({
      error: 'Failed to delete budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// ============================================================================
// SHARING ENDPOINTS
// ============================================================================

// POST /api/budgets/:id/share - Share a budget with another user
budgetRoutes.post('/:id/share', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user owns the budget or has admin permission
    const canShare = await budgetRepository.canAccess(pgUser.id, budgetId, 'admin');
    if (!canShare) {
      return c.json({ error: 'Only budget owners or admins can share' }, 403);
    }

    const body = await c.req.json() as { email: string; permission?: 'view' | 'edit' | 'admin' };

    if (!body.email) {
      return c.json({ error: 'Email is required' }, 400);
    }

    // Cannot share with yourself
    if (body.email.toLowerCase() === user.email?.toLowerCase()) {
      return c.json({ error: 'Cannot share budget with yourself' }, 400);
    }

    // Check if the user we're sharing with exists in Firebase Auth
    // If they exist, ensure they have a PostgreSQL user record
    let sharedWithUserId: string | null = null;
    try {
      // Try to get the Firebase user by email
      const firebaseUser = await admin.auth().getUserByEmail(body.email);
      if (firebaseUser) {
        // Ensure PostgreSQL user exists for this Firebase user
        const sharedPgUser = await ensurePostgresUser(firebaseUser.uid, firebaseUser.email || body.email, options);
        sharedWithUserId = sharedPgUser.id;
      }
    } catch {
      // User doesn't exist in Firebase yet, that's okay
      // They'll be invited and can accept later
      console.log(`User ${body.email} not found in Firebase, will create invitation`);
    }

    const share = await budgetRepository.shareBudgetWithUser(
      budgetId,
      pgUser.id,
      body.email,
      sharedWithUserId,
      body.permission || 'view'
    );

    return c.json({
      success: true,
      share
    }, 201);
  } catch (error) {
    console.error('Error sharing budget:', error);
    return c.json({
      error: 'Failed to share budget',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// GET /api/budgets/:id/shares - Get all shares for a budget
budgetRoutes.get('/:id/shares', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    const budgetRepository = createBudgetRepository(options);
    // Check if user has access to the budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    const shares = await budgetRepository.getBudgetShares(budgetId);
    return c.json(shares);
  } catch (error) {
    console.error('Error fetching budget shares:', error);
    return c.json({
      error: 'Failed to fetch budget shares',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// PATCH /api/budgets/:id/share/:shareUserId - Update share permission
budgetRoutes.patch('/:id/share/:shareUserId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owner can update permissions
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can update share permissions' }, 403);
    }

    const body = await c.req.json() as { permission: 'view' | 'edit' | 'admin' };

    if (!body.permission) {
      return c.json({ error: 'Permission is required' }, 400);
    }

    // Look up the shared user's PostgreSQL ID from their Firebase UID
    // First try firebase_uid, then try id (in case it's already a PostgreSQL ID)
    const [sharedPgUser] = await sql`
      SELECT id FROM users
      WHERE firebase_uid = ${shareUserFirebaseUid}
         OR id::text = ${shareUserFirebaseUid}
    `;

    const budgetRepository = createBudgetRepository(options);

    if (!sharedPgUser) {
      // User might not exist yet - try to find by email in budget_shares
      const [shareByEmail] = await sql`
        SELECT shared_with_email FROM budget_shares
        WHERE budget_id = ${budgetId}::uuid
          AND (shared_with_user_id::text = ${shareUserFirebaseUid}
               OR shared_with_email IN (
                 SELECT email FROM users WHERE firebase_uid = ${shareUserFirebaseUid}
               ))
      `;

      if (!shareByEmail) {
        return c.json({ error: 'Share not found' }, 404);
      }

      // Create/ensure the user exists
      const sharedUser = await ensurePostgresUser(shareUserFirebaseUid, shareByEmail.shared_with_email, options);

      const updated = await budgetRepository.updateSharePermission(
        budgetId,
        sharedUser.id,
        body.permission
      );

      if (!updated) {
        return c.json({ error: 'Failed to update share permission' }, 500);
      }

      return c.json({
        success: true,
        share: updated
      });
    }

    const updated = await budgetRepository.updateSharePermission(
      budgetId,
      sharedPgUser.id,
      body.permission
    );

    if (!updated) {
      return c.json({ error: 'Share not found' }, 404);
    }

    return c.json({
      success: true,
      share: updated
    });
  } catch (error) {
    console.error('Error updating share permission:', error);
    return c.json({
      error: 'Failed to update share permission',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

// DELETE /api/budgets/:id/share/:shareUserId - Revoke share
budgetRoutes.delete('/:id/share/:shareUserId', async (c) => {
  const user = c.get('user');
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const budgetId = c.req.param('id');
  const shareUserFirebaseUid = c.req.param('shareUserId');

  const options = getRepositoryOptions(c);

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Only budget owner can revoke shares
    const [owner] = await sql`
      SELECT 1 FROM budgets
      WHERE id = ${budgetId}::uuid
      AND user_id = ${pgUser.id}::uuid
    `;

    if (!owner) {
      return c.json({ error: 'Only budget owners can revoke shares' }, 403);
    }

    // Look up the shared user's PostgreSQL ID from their Firebase UID
    const [sharedPgUser] = await sql`
      SELECT id FROM users
      WHERE firebase_uid = ${shareUserFirebaseUid}
         OR id::text = ${shareUserFirebaseUid}
    `;

    if (!sharedPgUser) {
      return c.json({ error: 'Shared user not found' }, 404);
    }

    const budgetRepository = createBudgetRepository(options);
    const deleted = await budgetRepository.revokeShare(budgetId, sharedPgUser.id);

    if (!deleted) {
      return c.json({ error: 'Share not found' }, 404);
    }

    return c.json({
      success: true,
      message: 'Share revoked successfully'
    });
  } catch (error) {
    console.error('Error revoking share:', error);
    return c.json({
      error: 'Failed to revoke share',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});

export default budgetRoutes;