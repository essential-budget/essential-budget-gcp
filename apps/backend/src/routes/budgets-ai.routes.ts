import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createUserRepository,
  createBackupRepository,
  createBudgetRepository,
} from '../repositories';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../lib/ai-providers';
import {
  PromptGenerationService,
  type FileSection,
  aiBudgetDataSchema,
  aiTransactionMatchingResponseSchema,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { sql } from '../db/config';
import { getCorrelationId } from '../middleware/correlationId';
import {
  calculateTokenCost,
  formatCost,
} from '../lib/config/gemini-pricing.config';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

// Middleware helper to get or create PostgreSQL user from Firebase auth
async function ensurePostgresUser(
  firebaseUid: string,
  email: string | undefined,
  options: ReturnType<typeof getRepositoryOptions>,
) {
  const userRepository = createUserRepository(options);
  return userRepository.findOrCreate(firebaseUid, email || '');
}

/**
 * Normalize date string to YYYY-MM-DD format
 * Handles various formats AI models might return:
 * - ISO 8601 with time: "2025-10-27T00:00:00" or "2025-10-27T00:00:00.000Z"
 * - No leading zeros: "2025-1-5"
 * - Slash separators: "2025/10/27"
 * - Already correct: "2025-10-27"
 */
function normalizeDateString(dateStr: string): string {
  // Already in correct format
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return dateStr;
  }

  // Try parsing as Date and formatting
  const parsed = new Date(dateStr);
  if (!isNaN(parsed.getTime())) {
    // Use UTC to avoid timezone shifts
    const year = parsed.getUTCFullYear();
    const month = String(parsed.getUTCMonth() + 1).padStart(2, '0');
    const day = String(parsed.getUTCDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // If parsing failed, return original (will fail validation with clear error)
  return dateStr;
}

/**
 * Save AI response to file for local debugging.
 * Only runs in development mode.
 */
async function saveAIResponseLocally(
  type: 'budget' | 'match',
  jsonData: unknown,
  correlationId: string,
  suffix: 'raw' | 'modified' = 'raw',
): Promise<void> {
  if (process.env.NODE_ENV !== 'development') return;

  try {
    const now = new Date();
    const timestamp = now.toISOString().replace(/[:.]/g, '-');
    const dir = join(process.cwd(), 'ai-responses');
    const filename = `${type}-${timestamp}-${suffix}.json`;

    await mkdir(dir, { recursive: true });
    await writeFile(
      join(dir, filename),
      JSON.stringify(jsonData, null, 2),
      'utf-8',
    );
    console.log(`[AI Debug] [${correlationId}] Saved ${suffix} response to ${filename}`);
  } catch (err) {
    // Don't fail the request if file save fails
    console.warn(`[AI Debug] Failed to save response:`, err);
  }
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
budgetAIRoutes.post('/create-with-ai', async (c) => {
  const correlationId = getCorrelationId(c);

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log(
      `[AI Create Budget] [${correlationId}] Request received for user: ${userId} at ${new Date().toISOString()}`,
    );

    // Get PostgreSQL user early - needed for AI usage tracking
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Parse request body - accept parameters to generate prompt server-side
    const {
      budgetName,
      currency,
      colorTheme,
      fileSections,
      scheduleStartDate,
    } = await c.req.json();
    console.log(`[AI Create Budget] [${correlationId}] Request body parsed:`, {
      budgetName,
      currency,
      colorTheme,
      fileSectionCount: fileSections?.length,
      scheduleStartDate,
    });

    if (
      !budgetName ||
      !currency ||
      !colorTheme ||
      !fileSections ||
      !Array.isArray(fileSections) ||
      !scheduleStartDate
    ) {
      throw new HTTPException(400, {
        message:
          'Missing required fields: budgetName, currency, colorTheme, fileSections, scheduleStartDate',
      });
    }

    // Enforce USD currency for legal compliance
    // The app is only released in USD markets until legal restrictions are lifted
    if (currency !== 'USD') {
      throw new HTTPException(400, {
        message: 'Only USD currency is supported at this time',
      });
    }

    // Generate prompt server-side using shared PromptGenerationService
    // This prevents users from sending custom prompts and ensures consistency
    const fileSectionsTyped = fileSections as FileSection[];
    const transactionText = fileSectionsTyped
      .map((f) => f.content)
      .join('\n\n');

    // Convert Zod schema to JSON Schema for structured outputs (premium users)
    // Using AI-specific schema that only allows recurring schedules
    // This generates proper oneOf for weekly/monthly with required dys/dts fields
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = z.toJSONSchema(aiBudgetDataSchema, {
        unrepresentable: 'any', // Use "any" type for fields with transforms (e.g., date conversions)
      }) as Record<string, unknown>;

      // Debug: Log the generated schema to understand what Gemini is receiving
      const schemaStr = JSON.stringify(responseSchema, null, 2);
      console.log('[AI Create Budget] Generated JSON Schema:', schemaStr);
      console.log(
        '[AI Create Budget] Schema properties:',
        Object.keys((responseSchema as Record<string, unknown>).properties as Record<string, unknown> || {}),
      );

      // If schema is empty, log the full schema to debug
      if (schemaStr.length < 100) {
        console.error(
          '[AI Create Budget] Schema is suspiciously small:',
          schemaStr,
        );
      }
    } catch (error) {
      console.error('[AI Create Budget] JSON Schema conversion failed:', error);
      throw new Error(
        `Failed to convert Zod schema to JSON Schema: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }

    const prompt = PromptGenerationService.generateBudgetPrompt(
      transactionText,
      colorTheme,
      budgetName,
      currency,
      fileSectionsTyped,
    );

    // Log input sizes for monitoring and debugging
    const transactionTextChars = transactionText.length;
    const promptChars = prompt.length;

    // Build AI messages with expert system context (shared with user-provided AI path)
    const systemMessage =
      PromptGenerationService.getBudgetCreationSystemContext();
    const userMessage = prompt;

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
    console.log(
      `[AI Create Budget] [${correlationId}] Input sizes: txn=${transactionTextChars} chars, prompt=${promptChars} chars, system=${systemMessage.length} chars, user=${userMessage.length} chars, total=${totalChars} chars (~${estimatedTokens} tokens)`,
    );
    console.log(`[AI Create Budget] [${correlationId}] Calling AI provider...`);

    let aiResponse;
    let aiRequestId: string | undefined;
    const trackedAIProvider = createTrackedAIProvider(options);

    try {
      aiResponse = await trackedAIProvider.getCompletion(
        pgUser.id,
        'budget-create',
        messages,
        'high',
        undefined,
        correlationId,
        responseSchema as Record<string, unknown>, // Structured outputs for premium users
      );
      aiRequestId = aiResponse.requestId;

      // Calculate and log cost breakdown
      const inputTokens = aiResponse.tokens?.prompt || 0;
      const outputTokens = aiResponse.tokens?.completion || 0;
      const totalTokens = aiResponse.tokens?.total || 0;
      const costs = calculateTokenCost(
        aiResponse.model || 'gemini-2.5-pro',
        inputTokens,
        outputTokens,
      );

      console.log(
        `[AI Create Budget] [${correlationId}] AI response received (requestId=${aiRequestId}) - Input: ${inputTokens} tokens (${formatCost(
          costs.promptCostCents,
        )}), Output: ${outputTokens} tokens (${formatCost(
          costs.completionCostCents,
        )}), Total: ${totalTokens} tokens (${formatCost(
          costs.totalCostCents,
        )})`,
      );
    } catch (aiError) {
      console.error(
        `[AI Create Budget] [${correlationId}] AI provider error:`,
        aiError,
      );
      // Preserve HTTPException (e.g., rate limits) to maintain proper status codes
      if (aiError instanceof HTTPException) {
        throw aiError;
      }
      throw new Error(
        `AI provider failed: ${
          aiError instanceof Error ? aiError.message : 'Unknown error'
        }`,
      );
    }

    // Extract JSON from response
    let jsonResponse;
    let cleanedContent = aiResponse.content.trim();

    // Log what we received for debugging
    console.log(
      `[AI Create Budget] [${correlationId}] Raw response: ${
        cleanedContent.length
      } chars, first 500: ${cleanedContent.substring(0, 500)}`,
    );

    // Check if response seems truncated
    const lastChar = cleanedContent.trim().slice(-1);
    const seemsTruncated =
      lastChar !== '}' && !cleanedContent.trim().endsWith('```');
    if (seemsTruncated) {
      console.warn(
        `[AI Create Budget] [${correlationId}] Response appears truncated! Last char:`,
        lastChar,
      );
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
      console.error(
        `[AI Create Budget] [${correlationId}] Failed to parse cleaned content:`,
        firstError,
      );

      // Try to extract JSON object from the response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch {
          console.error(
            `[AI Create Budget] [${correlationId}] Failed to parse JSON after extraction`,
          );

          // Return error to frontend for handling
          return c.json(
            {
              error:
                'AI response was not valid JSON. Please try again or use manual budget creation.',
              details: 'The AI generated an invalid response format',
              rawResponse: aiResponse.content.substring(0, 500), // Include snippet for debugging
            },
            422, // Unprocessable Entity
          );
        }
      } else {
        return c.json(
          {
            error:
              'AI response did not contain valid JSON. Please try again or use manual budget creation.',
            details: 'No JSON structure found in AI response',
            rawResponse: aiResponse.content.substring(0, 500),
          },
          422,
        );
      }
    }

    // Save raw AI response locally for debugging (development only)
    await saveAIResponseLocally('budget', jsonResponse, correlationId);

    // Validate AI response server-side using AI budget schema
    // This ensures schedules are recurring-only with proper dys/dts fields
    const validationResult = aiBudgetDataSchema.safeParse(jsonResponse);

    if (!validationResult.success) {
      const errors = validationResult.error.issues.map(
        (e) => `${e.path.join('.')}: ${e.message}`,
      );
      console.error(
        `[AI Create Budget] [${correlationId}] Validation failed:`,
        errors,
      );

      // Update AI usage record with validation error
      if (aiRequestId) {
        const errorDetails = errors.join('; ');
        await trackedAIProvider.updateUsageError(
          aiRequestId,
          `Validation failed: ${errorDetails}`,
        );
      }

      return c.json(
        {
          error: 'AI generated invalid budget structure',
          details: errors,
          tokens: aiResponse.tokens,
          model: aiResponse.model,
        },
        422,
      );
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

    // Save modified response with metadata (development only)
    await saveAIResponseLocally('budget', backupDataWithMetadata, correlationId, 'modified');

    // Import budget directly to database
    const backupRepo = createBackupRepository(options);

    // Pass scheduleStartDate to align all recurring schedules to start from this date
    const importResult = await backupRepo.importBudget(
      pgUser.id,
      backupDataWithMetadata,
      budgetName,
      scheduleStartDate,
    );

    console.log(
      `[AI Create Budget] [${correlationId}] Budget imported successfully:`,
      importResult.budgetId,
    );

    // Return success with budgetId
    return c.json({
      success: true,
      budgetId: importResult.budgetId,
      itemCount: importResult.itemCount,
      accountCount: importResult.accountCount,
      categoryCount: importResult.categoryCount,
      customIconCount: importResult.customIconCount,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });
  } catch (error) {
    console.error(`[AI Create Budget] [${correlationId}] Error:`, error);

    if (error instanceof HTTPException) {
      throw error;
    }

    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';

    // Return user-friendly error messages
    if (errorMessage.includes('AI provider failed')) {
      return c.json(
        {
          error: 'AI service temporarily unavailable',
          details:
            'The AI service is currently unavailable. Please try again in a few moments.',
        },
        503, // Service Unavailable
      );
    }

    return c.json(
      {
        error: 'Failed to create budget with AI',
        details: errorMessage,
        stack:
          process.env.NODE_ENV === 'development'
            ? (error as Error).stack
            : undefined,
      },
      500,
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
budgetAIRoutes.post('/match-transactions', async (c) => {
  const correlationId = c.req.header('X-Correlation-ID') || 'unknown';

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log(
      `[Match Transactions] [${correlationId}] Request received for user: ${userId} at ${new Date().toISOString()}`,
    );

    // Get PostgreSQL user early - needed for AI usage tracking
    const options = getRepositoryOptions(c);
    const userRepository = createUserRepository(options);
    const pgUser = await userRepository.findOrCreate(userId, user.email || '');

    // Parse request body
    const body = await c.req.json();
    const { accountSections, budgetId, budgetCurrency } = body;

    // Validate required fields
    if (!accountSections || !Array.isArray(accountSections)) {
      throw new HTTPException(400, {
        message: 'Missing required field: accountSections (array)',
      });
    }

    // Validate budgetId for security scoping
    if (!budgetId || typeof budgetId !== 'string') {
      throw new HTTPException(400, {
        message: 'Missing required field: budgetId',
      });
    }

    // SECURITY: Verify user has access to this budget (defense-in-depth)
    const budgetRepository = createBudgetRepository(options);
    const hasAccess = await budgetRepository.userHasAccess(
      pgUser.id,
      budgetId,
      user.email,
    );
    if (!hasAccess) {
      throw new HTTPException(403, {
        message: 'Access denied: You do not have access to this budget',
      });
    }

    const promptChars = PromptGenerationService.generatePlannerMatchingPrompt(
      accountSections,
      budgetCurrency,
    ).length;
    console.log(
      `[Match Transactions] [${correlationId}] Account sections: ${accountSections.length}, prompt: ${promptChars} chars`,
    );

    // Fetch existing transaction hashes from database for this budget
    // SECURITY: Scoped to budget_id to prevent cross-budget data leakage
    const existingHashesResult = await sql`
      SELECT th.hash FROM transaction_hashes th
      JOIN items i ON th.item_id = i.id
      WHERE i.budget_id = ${budgetId}
    `;
    const existingHashSet = new Set(existingHashesResult.map((r) => (r as { hash: string }).hash));
    console.log(`[Match Transactions] [${correlationId}] Found ${existingHashSet.size} existing transaction hashes for budget`);

    // Filter out duplicate transactions from each account section
    let totalIncoming = 0;
    let totalFiltered = 0;
    const filteredAccountSections = accountSections.map((section: { accountName: string; content: string; scheduledItemEvents: unknown[] }) => {
      const lines = (section.content || '').split('\n');
      if (lines.length === 0) return section;

      const header = lines[0]; // Keep header
      const filteredDataLines: string[] = [];

      for (let i = 1; i < lines.length; i++) {
        const line = lines[i];
        if (!line.trim()) continue;

        totalIncoming++;

        // Extract hash from quoted CSV format: Date,Description,Amount,"hash"
        const hashMatch = line.match(/,"([a-f0-9]{64})"$/);
        const hash = hashMatch ? hashMatch[1] : null;

        if (hash && existingHashSet.has(hash)) {
          // Skip this transaction - it's already been processed
          totalFiltered++;
          continue;
        }

        filteredDataLines.push(line);
      }

      return {
        ...section,
        content: filteredDataLines.length > 0
          ? [header, ...filteredDataLines].join('\n')
          : '', // Empty content if all transactions filtered
      };
    });

    console.log(`[Match Transactions] [${correlationId}] Filtered ${totalFiltered}/${totalIncoming} duplicate transactions`);

    // Check if all transactions were filtered out (all duplicates)
    const hasNewTransactions = filteredAccountSections.some(
      (section: { content: string }) => {
        const lines = (section.content || '').split('\n');
        return lines.length > 1; // More than just header
      }
    );

    if (!hasNewTransactions) {
      console.log(`[Match Transactions] [${correlationId}] All transactions already processed - returning early`);
      return c.json({
        success: true,
        matches: {},
        message: 'All transactions have already been processed. No new matches found.',
        filtered: totalFiltered,
      });
    }

    // Use filtered sections for the rest of the processing
    const sectionsToProcess = filteredAccountSections;

    // Convert Zod schema to JSON Schema for structured outputs (premium users)
    // Using AI-specific schema for transaction matching responses
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = z.toJSONSchema(aiTransactionMatchingResponseSchema, {
        unrepresentable: 'any',
      }) as Record<string, unknown>;

      // Debug: Log the generated schema
      const schemaStr = JSON.stringify(responseSchema, null, 2);
      console.log(
        '[Match Transactions] Generated JSON Schema:',
        schemaStr.substring(0, 500),
      );
    } catch (error) {
      console.error('[Match Transactions] JSON Schema conversion failed:', error);
      throw new Error(
        `Failed to convert Zod schema to JSON Schema: ${
          error instanceof Error ? error.message : 'Unknown error'
        }`,
      );
    }

    // Generate the prompt using PromptGenerationService with filtered sections
    const prompt = PromptGenerationService.generatePlannerMatchingPrompt(
      sectionsToProcess,
      budgetCurrency,
    );

    // Build messages for AI with expert system context
    const systemMessage = `You are an expert at matching bank transactions to scheduled budget items with high precision.

CORE EXPERTISE:
- Bank statement pattern matching (BNK field) - PRIMARY matching method
- Pattern recognition in transaction descriptions
- Amount tolerance evaluation (handling rounding, fees, tax)
- Date tolerance based on billing cycles
- Merchant name normalization (handling variations in transaction descriptions)
- Distinguishing between fixed payments and tracking items

MATCHING PHILOSOPHY:
1. BNK FIELD IS HIGHEST PRIORITY - If an item has a BNK field, use it first
2. High confidence required - only match when truly certain
3. Empty matches are acceptable - never guess or force matches
4. For tracking items (trk=true): include ALL qualifying transactions in the period
5. For fixed items: match ONE transaction per scheduled occurrence
6. When in doubt, exclude the match

QUALITY STANDARDS:
- BNK matching: Search for BNK pattern in transaction description (case-insensitive substring match)
- Amount matching: Consider typical variations (fees, tips, tax variations)
- Date matching: Account for billing cycle shifts (weekends, holidays, processing delays)
- Merchant matching: Recognize common abbreviations and variations
- Duplicate prevention: Match each transaction only once (first matching item wins)

CRITICAL RULES:
- FIXED ITEMS with BNK field: Match by BNK pattern FIRST, then verify amount/date tolerance
- Tracking items (trk=true): Match ALL transactions in category during period (groceries, gas, dining) - NO BNK field
- Fixed items without BNK: Match single transaction within amount ($5 tolerance) and date tolerance
- Date tolerance: weekly ±2 days, bi-weekly ±3 days, monthly ±5 days
- Overlapping periods: Transaction goes to FIRST matching item only
- Use actual hash values from transaction data - never generate or concatenate
- Transfer recognition: Transfers between checking/savings (internal movements)
- Expense recognition: Credit card payments, investments, loans (money leaving liquid accounts)`;
    const userMessage = prompt;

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
    console.log(
      `[Match Transactions] [${correlationId}] Calling AI provider (${totalChars} chars, ~${estimatedTokens} tokens)`,
    );

    let aiResponse;
    try {
      const trackedAIProvider = createTrackedAIProvider(options);
      aiResponse = await trackedAIProvider.getCompletion(
        pgUser.id,
        'transaction-match',
        messages,
        'high',
        undefined,
        correlationId,
        responseSchema as Record<string, unknown>, // Structured outputs for premium users
      );

      // Calculate and log cost breakdown
      const inputTokens = aiResponse.tokens?.prompt || 0;
      const outputTokens = aiResponse.tokens?.completion || 0;
      const totalTokens = aiResponse.tokens?.total || 0;
      const costs = calculateTokenCost(
        aiResponse.model || 'gemini-2.5-pro',
        inputTokens,
        outputTokens,
      );

      console.log(
        `[Match Transactions] [${correlationId}] AI response received - Input: ${inputTokens} tokens (${formatCost(
          costs.promptCostCents,
        )}), Output: ${outputTokens} tokens (${formatCost(
          costs.completionCostCents,
        )}), Total: ${totalTokens} tokens (${formatCost(
          costs.totalCostCents,
        )})`,
      );
    } catch (aiError) {
      console.error(
        `[Match Transactions] [${correlationId}] AI provider error:`,
        aiError,
      );
      // Preserve HTTPException (e.g., rate limits) to maintain proper status codes
      if (aiError instanceof HTTPException) {
        throw aiError;
      }
      throw new Error(
        `AI provider failed: ${
          aiError instanceof Error ? aiError.message : 'Unknown error'
        }`,
      );
    }

    // Parse AI response
    let jsonResponse;
    let cleanedContent = aiResponse.content.trim();

    // Log raw response for debugging
    console.log(
      `[Match Transactions] [${correlationId}] Raw response: ${
        cleanedContent.length
      } chars, first 500: ${cleanedContent.substring(0, 500)}`,
    );

    // Remove markdown if present
    if (cleanedContent.startsWith('```')) {
      const endIndex = cleanedContent.lastIndexOf('```');
      if (endIndex > 3) {
        const startIndex = cleanedContent.indexOf('\n') + 1;
        cleanedContent = cleanedContent.substring(startIndex, endIndex).trim();
      }
    }

    try {
      jsonResponse = JSON.parse(cleanedContent);
    } catch (parseError) {
      console.error(
        `[Match Transactions] [${correlationId}] Failed to parse AI match response:`,
        parseError,
      );

      // Try to extract JSON from response
      const jsonMatch = cleanedContent.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        try {
          jsonResponse = JSON.parse(jsonMatch[0]);
        } catch {
          return c.json(
            {
              error: 'Invalid AI response format',
              details: 'The AI could not generate valid transaction matches',
            },
            422,
          );
        }
      } else {
        return c.json(
          {
            error: 'No matches found',
            message: 'The AI could not identify any matching transactions',
          },
          422,
        );
      }
    }

    // Save raw AI response locally for debugging (development only)
    await saveAIResponseLocally('match', jsonResponse, correlationId);

    // Normalize dates in AI response before validation
    // AI models can return various date formats (ISO with time, no leading zeros, etc.)
    if (jsonResponse?.matches) {
      for (const accountName of Object.keys(jsonResponse.matches)) {
        const accountMatches = jsonResponse.matches[accountName];
        if (Array.isArray(accountMatches)) {
          for (const itemMatch of accountMatches) {
            if (Array.isArray(itemMatch?.matches)) {
              for (const txMatch of itemMatch.matches) {
                if (txMatch?.date && typeof txMatch.date === 'string') {
                  // Normalize date to YYYY-MM-DD format
                  const normalizedDate = normalizeDateString(txMatch.date);
                  if (normalizedDate !== txMatch.date) {
                    console.log(
                      `[Match Transactions] [${correlationId}] Normalized date: "${txMatch.date}" -> "${normalizedDate}"`,
                    );
                    txMatch.date = normalizedDate;
                  }
                }
              }
            }
          }
        }
      }
    }

    // Save modified response after date normalization (development only)
    await saveAIResponseLocally('match', jsonResponse, correlationId, 'modified');

    // Validate AI response server-side using AI transaction matching schema
    const validationResult =
      aiTransactionMatchingResponseSchema.safeParse(jsonResponse);

    if (!validationResult.success) {
      const errors = validationResult.error.issues.map((issue) =>
        `${issue.path.join('.')}: ${issue.message}`,
      );
      console.error(
        `[Match Transactions] [${correlationId}] Validation failed:`,
        errors,
      );

      return c.json(
        {
          error: 'AI generated invalid transaction matching structure',
          details: errors,
          tokens: aiResponse.tokens,
          model: aiResponse.model,
        },
        422,
      );
    }

    console.log(`[Match Transactions] [${correlationId}] Validation successful`);

    // Check if there's a currency mismatch error from AI
    if (validationResult.data.error) {
      return c.json(
        {
          error: validationResult.data.error,
          details: 'Currency mismatch detected by AI',
        },
        422,
      );
    }

    return c.json({
      success: true,
      matches: validationResult.data.matches,
      tokens: aiResponse.tokens,
      model: aiResponse.model,
    });
  } catch (error) {
    console.error(`[Match Transactions] [${correlationId}] Error:`, error);

    if (error instanceof HTTPException) {
      throw error;
    }

    const errorMessage =
      error instanceof Error ? error.message : 'Unknown error';

    return c.json(
      {
        error: 'Failed to match transactions',
        details: errorMessage,
      },
      500,
    );
  }
});

// POST /api/budgets/ai-create - Create budget from AI data
budgetAIRoutes.post('/ai-create', async (c) => {
  const user = c.get('user');
  const correlationId = c.req.header('X-Correlation-ID') || 'unknown';
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  const options = getRepositoryOptions(c);

  try {
    const body = await c.req.json();

    // Validate the AI data structure
    if (!body.budget || !body.categories || !body.items) {
      return c.json(
        {
          error: 'Invalid AI data structure',
          required: ['budget', 'categories', 'items', 'accounts'],
        },
        400,
      );
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Use atomic operation service for bulk restore (same as AI budget creation)
    const { atomicOperations } = await import('../services/AtomicOperations');
    const result = await atomicOperations.bulkRestore(
      pgUser.id,
      body,
      correlationId,
    );

    if (!result.success) {
      return c.json(
        {
          error: result.error || 'Failed to create budget from AI data',
        },
        400,
      );
    }

    return c.json(
      {
        success: true,
        budgetId: result.budgetId,
        counts: result.counts,
      },
      201,
    );
  } catch (error) {
    console.error(`[AI Create] [${correlationId}] Error:`, error);
    return c.json(
      {
        error: 'Failed to create budget from AI data',
        details: error instanceof Error ? error.message : 'Unknown error',
      },
      500,
    );
  }
});
