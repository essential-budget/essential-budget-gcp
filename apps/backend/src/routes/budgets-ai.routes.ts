import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createUserRepository, createBackupRepository, createBudgetRepository } from '../repositories';
import { requirePremium } from '../middleware/auth';
import { trackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../lib/ai-providers';
import { rateLimiter } from '../lib/security/rate-limiter';
import { PromptGenerationService, type FileSection, BulkMatchResolutionSchema } from '@my-eb-app/shared';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { calculateTokenCost, formatCost } from '../lib/config/gemini-pricing.config';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

// Middleware helper to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string | undefined, options: ReturnType<typeof getRepositoryOptions>) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * Budget AI Routes
 *
 * All routes for AI-powered budget operations,
 * including creation from transactions and transaction matching.
 */
export const budgetAIRoutes = new Hono<{ Variables: UserContext }>();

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
budgetAIRoutes.post('/create-with-ai', requirePremium, async (c) => {
  const correlationId = getCorrelationId(c);

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log(`[AI Create Budget] [${correlationId}] Request received for user: ${userId} at ${new Date().toISOString()}`);

    // Get PostgreSQL user early - needed for AI usage tracking
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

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
    const { budgetName, currency, colorTheme, fileSections, scheduleStartDate } = await c.req.json();
    console.log(`[AI Create Budget] [${correlationId}] Request body parsed:`, {
      budgetName,
      currency,
      colorTheme,
      fileSectionCount: fileSections?.length,
      scheduleStartDate
    });

    if (!budgetName || !currency || !colorTheme || !fileSections || !Array.isArray(fileSections) || !scheduleStartDate) {
      throw new HTTPException(400, {
        message: 'Missing required fields: budgetName, currency, colorTheme, fileSections, scheduleStartDate'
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

    // Log input sizes for monitoring and debugging
    const transactionTextChars = transactionText.length;
    const promptChars = prompt.length;

    // Build AI messages
    const systemMessage = 'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.';
    const userMessage = prompt + '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.';

    const messages: AIMessage[] = [
      {
        role: 'system',
        content: systemMessage,
      },
      {
        role: 'user',
        content: userMessage,
      },
    ];

    // Log total message sizes and estimated token count
    const totalChars = systemMessage.length + userMessage.length;
    const estimatedTokens = Math.ceil(totalChars / 4); // Rough estimate: 1 token ≈ 4 characters
    console.log(`[AI Create Budget] [${correlationId}] Input sizes: txn=${transactionTextChars} chars, prompt=${promptChars} chars, system=${systemMessage.length} chars, user=${userMessage.length} chars, total=${totalChars} chars (~${estimatedTokens} tokens)`);
    console.log(`[AI Create Budget] [${correlationId}] Calling AI provider...`);

    let aiResponse;
    try {
      aiResponse = await trackedAIProvider.getCompletion(
        pgUser.id,
        'budget-create',
        messages,
        'high',
        undefined,
        correlationId
      );

      // Calculate and log cost breakdown
      const inputTokens = aiResponse.tokens?.prompt || 0;
      const outputTokens = aiResponse.tokens?.completion || 0;
      const totalTokens = aiResponse.tokens?.total || 0;
      const costs = calculateTokenCost(aiResponse.model || 'gemini-2.5-pro', inputTokens, outputTokens);

      console.log(`[AI Create Budget] [${correlationId}] AI response received - Input: ${inputTokens} tokens (${formatCost(costs.promptCostCents)}), Output: ${outputTokens} tokens (${formatCost(costs.completionCostCents)}), Total: ${totalTokens} tokens (${formatCost(costs.totalCostCents)})`);
    } catch (aiError) {
      console.error(`[AI Create Budget] [${correlationId}] AI provider error:`, aiError);
      throw new Error(`AI provider failed: ${aiError instanceof Error ? aiError.message : 'Unknown error'}`);
    }

    // Extract JSON from response
    let jsonResponse;
    let cleanedContent = aiResponse.content.trim();

    // Log what we received for debugging
    console.log(`[AI Create Budget] [${correlationId}] Raw response: ${cleanedContent.length} chars, first 100: ${cleanedContent.substring(0, 100)}`);

    // Check if response seems truncated
    const lastChar = cleanedContent.trim().slice(-1);
    const seemsTruncated = lastChar !== '}' && !cleanedContent.trim().endsWith('```');
    if (seemsTruncated) {
      console.warn(`[AI Create Budget] [${correlationId}] Response appears truncated! Last char:`, lastChar);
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
      console.error(`[AI Create Budget] [${correlationId}] Failed to parse cleaned content:`, firstError);

      // Try to extract JSON object from the response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch {
          console.error(`[AI Create Budget] [${correlationId}] Failed to parse JSON after extraction`);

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
    const { validateBackupData } = await import('@my-eb-app/shared');
    const validationResult = validateBackupData(jsonResponse);

    if (!validationResult.success || !validationResult.data) {
      console.error(`[AI Create Budget] [${correlationId}] Validation failed:`, validationResult.errors);
      return c.json({
        error: 'AI generated invalid budget structure',
        details: validationResult.errors || ['Unknown validation error'],
        tokens: aiResponse.tokens,
        model: aiResponse.model,
      }, 422);
    }

    console.log(`[AI Create Budget] [${correlationId}] Validation successful`);

    // Add AI metadata to budget
    // Note: Date alignment will be handled in importBudget based on scheduleStartDate
    const backupDataWithMetadata = {
      ...validationResult.data,
      budget: {
        ...validationResult.data.budget,
        ai: true,
        int: true, // Integrated AI flag
      },
    };

    // Import budget directly to database
    const backupRepo = createBackupRepository(options);

    // Pass scheduleStartDate to align all recurring schedules to start from this date
    const importResult = await backupRepo.importBudget(
      pgUser.id,
      backupDataWithMetadata,
      budgetName,
      scheduleStartDate
    );

    console.log(`[AI Create Budget] [${correlationId}] Budget imported successfully:`, importResult.budgetId);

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
    console.error(`[AI Create Budget] [${correlationId}] Error:`, error);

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
budgetAIRoutes.post('/match-transactions', requirePremium, async (c) => {
  const correlationId = c.req.header('X-Correlation-ID') || 'unknown';

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log(`[Match Transactions] [${correlationId}] Request received for user: ${userId} at ${new Date().toISOString()}`);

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

    // Get PostgreSQL user early - needed for AI usage tracking
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findOrCreate(userId, user.email || '');

    // Parse request body
    const body = await c.req.json();

    // If matchesToConfirm is provided, validate and resolve them server-side (optimized path)
    if (body.matchesToConfirm && Array.isArray(body.matchesToConfirm) && body.matchesToConfirm.length > 0) {
      // Validate with Zod schema
      const validationResult = BulkMatchResolutionSchema.safeParse(body);

      if (!validationResult.success) {
        console.error(`[Match Transactions] [${correlationId}] Validation failed:`, validationResult.error.issues);
        throw new HTTPException(400, {
          message: 'Invalid match resolution data',
          cause: validationResult.error.issues
        });
      }

      const { budgetId, matchesToConfirm } = validationResult.data;

      // Check if user has edit access to this budget
      const budgetRepository = createBudgetRepository(options);
      const hasEditAccess = await budgetRepository.canAccess(pgUser.id, budgetId, 'edit');

      if (!hasEditAccess) {
        throw new HTTPException(403, {
          message: 'You do not have permission to resolve matches for this budget'
        });
      }

      console.log(`[Match Transactions] [${correlationId}] Confirming ${matchesToConfirm.length} matches`);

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

      console.log(`[Match Transactions] [${correlationId}] Resolved ${successCount}/${matchesToConfirm.length} matches successfully`);

      if (failedMatches.length > 0) {
        console.error(`[Match Transactions] [${correlationId}] ${failedMatches.length} matches failed:`);
        failedMatches.forEach((failure, index) => {
          console.error(`[Match Transactions] [${correlationId}]   ${index + 1}. Item ${failure.itemId} pos ${failure.eventPos}: ${failure.error}`);
        });
      }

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

    const promptChars = PromptGenerationService.generatePlannerMatchingPrompt(accountSections, budgetCurrency).length;
    console.log(`[Match Transactions] [${correlationId}] Account sections: ${accountSections.length}, prompt: ${promptChars} chars`);

    // Generate the prompt using PromptGenerationService
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(
      accountSections,
      budgetCurrency
    );

    // Build messages for AI
    const systemMessage = 'Output ONLY valid JSON. Start your response with { and end with }. No markdown. No backticks. No ```json. No explanations. Raw JSON only.';
    const userMessage = prompt + '\n\nREMINDER: Output ONLY raw JSON, no markdown formatting, no backticks.';

    const messages: AIMessage[] = [
      {
        role: 'system',
        content: systemMessage,
      },
      {
        role: 'user',
        content: userMessage,
      },
    ];

    const totalChars = systemMessage.length + userMessage.length;
    const estimatedTokens = Math.ceil(totalChars / 4);
    console.log(`[Match Transactions] [${correlationId}] Calling AI provider (${totalChars} chars, ~${estimatedTokens} tokens)`);

    let aiResponse;
    try {
      aiResponse = await trackedAIProvider.getCompletion(
        pgUser.id,
        'transaction-match',
        messages,
        'medium',
        undefined,
        correlationId
      );

      // Calculate and log cost breakdown
      const inputTokens = aiResponse.tokens?.prompt || 0;
      const outputTokens = aiResponse.tokens?.completion || 0;
      const totalTokens = aiResponse.tokens?.total || 0;
      const costs = calculateTokenCost(aiResponse.model || 'gemini-2.5-pro', inputTokens, outputTokens);

      console.log(`[Match Transactions] [${correlationId}] AI response received - Input: ${inputTokens} tokens (${formatCost(costs.promptCostCents)}), Output: ${outputTokens} tokens (${formatCost(costs.completionCostCents)}), Total: ${totalTokens} tokens (${formatCost(costs.totalCostCents)})`);
    } catch (aiError) {
      console.error(`[Match Transactions] [${correlationId}] AI provider error:`, aiError);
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
      console.error(`[Match Transactions] [${correlationId}] Failed to parse AI match response:`, parseError);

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

    // Validate the response structure - matches should be an object with account names as keys
    if (!matchResult.matches || typeof matchResult.matches !== 'object' || Array.isArray(matchResult.matches)) {
      return c.json(
        {
          error: 'Invalid match format',
          details: 'Expected matches object with account names as keys in response',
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
    console.error(`[Match Transactions] [${correlationId}] Error:`, error);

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
budgetAIRoutes.post('/ai-create', requirePremium, async (c) => {
  const user = c.get('user');
  const correlationId = c.req.header('X-Correlation-ID') || 'unknown';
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
    console.error(`[AI Create] [${correlationId}] Error:`, error);
    return c.json({
      error: 'Failed to create budget from AI data',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, 500);
  }
});
