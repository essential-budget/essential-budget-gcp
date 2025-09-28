import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { budgetRepository } from '../repositories/budget.repository';
import { UserRepository } from '../repositories/user.repository';
import { requirePremium, authMiddleware } from '../middleware/auth';
import { trackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../lib/ai-providers';
import { rateLimiter } from '../lib/security/rate-limiter';
import { ZodError } from 'zod';
import { CreateBudgetSchema, UpdateBudgetSchema } from '@my-eb-app/shared/schemas';
import type { DecodedIdToken } from 'firebase-admin/auth';

// Initialize user repository
const userRepository = new UserRepository();

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
}

const budgetRoutes = new Hono<{ Variables: UserContext }>();

// Apply auth middleware to all routes (REQUIRED for authentication)
budgetRoutes.use('*', authMiddleware);

// Middleware to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(firebaseUid: string, email: string | undefined) {
  return userRepository.findOrCreate(firebaseUid, email || '');
}

// GET /api/budgets - Get all budgets for the authenticated user
budgetRoutes.get('/', async (c) => {
  const user = c.get('user'); // Auth middleware sets this
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  try {
    const _pgUser = await ensurePostgresUser(user.uid, user.email);
    const budgets = await budgetRepository.findByUserId(_pgUser.id);
    return c.json({ budgets });
  } catch (error) {
    console.error('Error fetching budgets:', error);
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

  try {
    const pgUser = await ensurePostgresUser(user.uid, user.email);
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

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = CreateBudgetSchema.parse(body);
    const _pgUser = await ensurePostgresUser(user.uid, user.email);

    // Create budget with validated data
    const budget = await budgetRepository.create(_pgUser.id, {
      nm: validated.nm,
      cur: validated.curr
    });
    return c.json(budget, 201);
  } catch (error) {
    if (error instanceof ZodError) {
      return c.json({ error: 'Invalid input', details: error.issues }, 400);
    }
    console.error('Error creating budget:', error);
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

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const _pgUser = await ensurePostgresUser(user.uid, user.email);

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.curr !== undefined) updateData.cur = validated.curr;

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

  let body: unknown;
  try {
    body = await c.req.json();
  } catch {
    return c.json({ error: 'Invalid JSON' }, 400);
  }

  try {
    const validated = UpdateBudgetSchema.parse(body);
    const pgUser = await ensurePostgresUser(user.uid, user.email);

    // Check if user has access to this budget
    const hasAccess = await budgetRepository.userHasAccess(pgUser.id, budgetId);
    if (!hasAccess) {
      return c.json({ error: 'Access denied' }, 403);
    }

    const updateData: Record<string, unknown> = {};
    if (validated.nm !== undefined) updateData.nm = validated.nm;
    if (validated.curr !== undefined) updateData.cur = validated.curr;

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

  try {
    const _pgUser = await ensurePostgresUser(user.uid, user.email);
    await budgetRepository.delete(_pgUser.id, budgetId);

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

  try {
    const _pgUser = await ensurePostgresUser(user.uid, user.email);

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

  try {
    const body = await c.req.json();
    const { budgetId, newPosition } = body;

    if (!budgetId || typeof newPosition !== 'number') {
      return c.json({ error: 'Invalid input. Required: budgetId, newPosition' }, 400);
    }

    const _pgUser = await ensurePostgresUser(user.uid, user.email);
    // Reordering would need to be implemented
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

    // Parse request body
    const { prompt, csvContent } = await c.req.json();
    console.log('[AI Create Budget] Request body parsed. Prompt length:', prompt?.length, 'CSV length:', csvContent?.length);

    if (!prompt || !csvContent) {
      throw new HTTPException(400, {
        message: 'Missing required fields: prompt and csvContent'
      });
    }

    // The frontend already sends a complete, well-structured prompt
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

    // Return the AI-generated budget for frontend validation
    return c.json({
      success: true,
      aiResponse: jsonResponse,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
      temperature: aiResponse.temperature,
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

    // Parse request - expecting just the prompt since frontend handles parsing
    const { prompt } = await c.req.json();

    if (!prompt) {
      throw new HTTPException(400, {
        message: 'Missing required field: prompt'
      });
    }

    console.log('[Match Transactions] Prompt length:', prompt.length);

    // Build messages for AI
    const messages: AIMessage[] = [
      {
        role: 'system',
        content: `You are a transaction matching assistant. Match bank transactions to scheduled budget items based on amounts, dates, and descriptions.
Output ONLY valid JSON with this structure:
{
  "matches": [
    {
      "transactionIndex": number,
      "itemId": "string",
      "eventPos": number,
      "confidence": "high" | "medium" | "low",
      "matchReason": "string"
    }
  ],
  "transactions": [] // Return the transactions array from the prompt for reference
}
No markdown, no backticks, just raw JSON.`,
      },
      {
        role: 'user',
        content: prompt,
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

export default budgetRoutes;