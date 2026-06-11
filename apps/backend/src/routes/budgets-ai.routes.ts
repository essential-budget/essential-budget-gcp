import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createBackupRepository,
  createBudgetRepository,
} from '../repositories';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import type { AIMessage } from '../lib/ai-providers';
import {
  PromptGenerationService,
  type FileSection,
  aiBudgetDataRawSchema,
  aiBudgetDataSchema,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { sql } from '../db/config';
import {
  rejectPlaidBudgetIfNotAuthorized,
  buildPlaidStreamItems,
  mergePlaidItemsIntoAIResponse,
  markBudgetPlaidPresent,
  linkPlaidAccountsAndSeedBalances,
} from '../services/plaid-budget.helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';
import { budgetAnalyzeRoutes } from './budget-analyze.routes';
import {
  calculateTokenCost,
  formatCost,
} from '../lib/config/ai-pricing.config';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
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
    console.log(
      `[AI Debug] [${correlationId}] Saved ${suffix} response to ${filename}`,
    );
  } catch (err) {
    // Don't fail the request if file save fails
    console.warn(`[AI Debug] Failed to save response:`, err);
  }
}

// rejectPlaidBudgetIfNotAuthorized is imported from plaid-budget.helpers.ts

// Zod schema for /create-with-ai request body
const FileSectionSchema = z.object({
  accountName: z.string().min(1).max(200),
  content: z.string().max(500_000),
  plaidAccountId: z.string().uuid().optional(),
  recurringStreams: z
    .array(
      z.object({
        streamId: z.string().max(200).optional(),
        streamType: z.string().max(20).optional(),
        merchantName: z.string().max(200).nullish(),
        frequency: z.string().max(50).optional(),
        lastAmount: z.number().optional(),
        isActive: z.boolean().optional(),
        categoryPrimary: z.string().max(100).nullish(),
      }),
    )
    .optional(),
});

const CreateWithAIRequestSchema = z.object({
  budgetName: z.string().min(1).max(200),
  currency: z.string().min(1).max(10),
  themeId: z.string().uuid().nullable(),
  iconSetId: z.string().uuid().nullable(),
  fileSections: z.array(FileSectionSchema).min(1).max(20),
  scheduleStartDate: z.string().min(1).max(30),
  plaidDataPresent: z.boolean().optional(),
});

// Zod schema for /ai-create request body
const AICreateRequestSchema = aiBudgetDataSchema;

/**
 * Budget AI Routes
 *
 * All routes for AI-powered budget operations,
 * including creation from transactions and transaction matching.
 *
 * PLAID ACCESS CONTROL: Any endpoint that reads or writes Plaid budget data
 * MUST call rejectPlaidBudgetIfNotAuthorized(budgetId, pgUser.id) after
 * verifying budget access. This enforces premium + beta feature flag when
 * the budget has plaid_data_present = true. See the function definition above.
 */
export const budgetAIRoutes = new Hono<{ Variables: UserContext }>();
budgetAIRoutes.route('/', budgetAnalyzeRoutes);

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

    // Rate limit: 20 AI budget creations per day per user
    const rateLimitResult = await checkRateLimit(
      `ai-create-budget:${pgUser.id}`,
      RATE_LIMITS.AI_BUDGET_CREATE,
    );
    if (!rateLimitResult.allowed) {
      throw new HTTPException(429, {
        message: `Too many requests. Please try again in ${Math.ceil(rateLimitResult.resetInSeconds / 60)} minutes.`,
      });
    }

    // Parse and validate request body with Zod schema
    const body = await c.req.json();
    const parsed = CreateWithAIRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid request: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
      });
    }
    const {
      budgetName,
      currency,
      themeId,
      iconSetId,
      fileSections,
      scheduleStartDate,
      plaidDataPresent,
    } = parsed.data;
    console.log(`[AI Create Budget] [${correlationId}] Request body parsed:`, {
      budgetName,
      currency,
      themeId,
      iconSetId,
      fileSectionCount: fileSections.length,
      scheduleStartDate,
    });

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
    // Using RAW schema (no transforms) for proper JSON Schema generation
    // The validation schema (with preprocess) is used later to handle AI quirks
    let responseSchema: Record<string, unknown>;
    try {
      responseSchema = z.toJSONSchema(aiBudgetDataRawSchema) as Record<
        string,
        unknown
      >;

      // Debug: Log the generated schema to understand what Gemini is receiving
      const schemaStr = JSON.stringify(responseSchema, null, 2);
      console.log('[AI Create Budget] Generated JSON Schema:', schemaStr);
      console.log(
        '[AI Create Budget] Schema properties:',
        Object.keys(
          ((responseSchema as Record<string, unknown>).properties as Record<
            string,
            unknown
          >) || {},
        ),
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

    // Build deterministic items from Plaid recurring streams (if present)
    const { preCreatedItems, preCreatedCategories } =
      buildPlaidStreamItems(fileSectionsTyped);

    const prompt = PromptGenerationService.generateBudgetPrompt(
      transactionText,
      budgetName,
      currency,
      fileSectionsTyped,
      preCreatedItems.length > 0 ? preCreatedItems.slice(0, 50) : undefined,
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
        { firebaseUid: user.uid, limitCents: MONTHLY_AI_BUDGET_CENTS },
      );
      aiRequestId = aiResponse.requestId;

      // Calculate and log cost breakdown
      const inputTokens = aiResponse.tokens?.prompt || 0;
      const outputTokens = aiResponse.tokens?.completion || 0;
      const totalTokens = aiResponse.tokens?.total || 0;
      const costs = calculateTokenCost(
        aiResponse.model || 'gemini-3.5-flash',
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
        )}), finishReason: ${aiResponse.finishReason || 'unknown'}`,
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

    // Map plaidAccountId onto AI-generated accounts by position
    // File sections and AI accounts are 1:1 in order
    const sectionPlaidIds = fileSectionsTyped.map((s) => s.plaidAccountId);
    console.log(
      `[AI Create Budget] [${correlationId}] Section plaidAccountIds:`,
      sectionPlaidIds,
    );
    console.log(
      `[AI Create Budget] [${correlationId}] AI account count: ${validationResult.data.accounts.length}, section count: ${fileSectionsTyped.length}`,
    );

    // Merge pre-created Plaid items into AI response (if any)
    const mergedData = mergePlaidItemsIntoAIResponse(
      validationResult.data,
      preCreatedItems,
      preCreatedCategories,
    );
    if (preCreatedItems.length > 0) {
      console.log(
        `[AI Create Budget] [${correlationId}] Merged ${preCreatedItems.length} Plaid stream items + ${validationResult.data.items.length} AI items`,
      );
    }

    // Post-process: enforce auto-pay rules that AI may ignore
    // Tracking items (variable spending) must never be auto-pay
    if (mergedData.items) {
      for (const item of mergedData.items) {
        if (item.trk) {
          item.auto = false;
        }
      }
    }

    // Add AI metadata and theme/icon set IDs to budget
    // Note: Date alignment will be handled in importBudget based on scheduleStartDate
    const backupDataWithMetadata = {
      ...mergedData,
      budget: {
        ...mergedData.budget,
        ai: true,
        int: true, // Integrated AI flag
        thmId: themeId ?? undefined,
        icnSetId: iconSetId ?? undefined,
      },
    };

    // Save modified response with metadata (development only)
    await saveAIResponseLocally(
      'budget',
      backupDataWithMetadata,
      correlationId,
      'modified',
    );

    // Import budget directly to database
    const backupRepo = createBackupRepository(options);

    // Pass scheduleStartDate to align all recurring schedules to start from this date
    const importResult = await backupRepo.importBudget(
      pgUser.id,
      backupDataWithMetadata,
      budgetName,
      scheduleStartDate,
      sectionPlaidIds,
    );

    console.log(
      `[AI Create Budget] [${correlationId}] Budget imported successfully:`,
      importResult.budgetId,
    );

    // Mark budget as containing Plaid data (legal compliance)
    if (plaidDataPresent === true) {
      await markBudgetPlaidPresent(importResult.budgetId, pgUser.id);
    }

    // Set reverse links (plaid_accounts → accounts) and seed balances
    await linkPlaidAccountsAndSeedBalances(
      importResult.budgetId,
      pgUser.id,
      correlationId,
    );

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
        details: 'An internal error occurred',
        stack:
          process.env.NODE_ENV === 'development'
            ? (error as Error).stack
            : undefined,
      },
      500,
    );
  }
});

// Schema for scheduled item events sent from frontend for prompt generation
const ScheduledItemEventSchema = z
  .object({
    itemName: z.string().max(200).optional(),
    nm: z.string().max(200).optional(),
    amount: z.number().optional(),
    amt: z.number().optional(),
    date: z.string().max(30).optional(),
    itemId: z.string().max(100).optional(),
    pos: z.number().optional(),
    trk: z.boolean().optional(),
    bnk: z.string().max(200).optional(),
    frequency: z.string().max(50).optional(),
    periodStart: z.string().max(30).optional(),
    periodEnd: z.string().max(30).optional(),
  })
  .passthrough(); // Allow additional fields from raw ItemEvent format

const AccountSectionSchema = z.object({
  accountId: z.string().max(100).optional(),
  accountName: z.string().min(1).max(200),
  content: z.string().max(500_000), // Transaction CSV — large but bounded
  scheduledItemEvents: z.array(ScheduledItemEventSchema).max(500).default([]),
});

const MatchTransactionsRequestSchema = z.object({
  budgetId: z.string().uuid('Invalid budget ID format'),
  accountSections: z.array(AccountSectionSchema).min(1).max(20),
});

/**
 * POST /api/budgets/match-transactions
 * Deterministic transaction → event matching.
 *
 * Previously delegated to AI. Now uses deterministic date/amount/bnk
 * tolerances — both the Plaid and file paths go through the same code since
 * the data required (transaction date + amount + description, event date +
 * amount + bnk) is present in both. See plan §4 Phase 3.
 *
 * Output shape is preserved so `usePlannerMode.processAIMatchResponse()`
 * is unchanged on the frontend.
 */
budgetAIRoutes.post('/match-transactions', async (c) => {
  const correlationId = c.req.header('X-Correlation-ID') || 'unknown';

  try {
    const user = c.get('user');
    const userId = user.uid;

    console.log(
      `[Match Transactions] [${correlationId}] Request received for user: ${userId} at ${new Date().toISOString()}`,
    );

    // Get PostgreSQL user early
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(userId, user.email, options);

    // Rate limit: 50 per day per user (unchanged — deterministic is cheaper
    // but the same endpoint should have the same limit for now)
    const matchRateLimitResult = await checkRateLimit(
      `ai-match-tx:${pgUser.id}`,
      RATE_LIMITS.AI_TRANSACTION_MATCH,
    );
    if (!matchRateLimitResult.allowed) {
      throw new HTTPException(429, {
        message: `Too many requests. Please try again in ${Math.ceil(matchRateLimitResult.resetInSeconds / 60)} minutes.`,
      });
    }

    // Parse and validate request body
    const body = await c.req.json();
    const parsed = MatchTransactionsRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new HTTPException(400, {
        message: `Invalid request: ${parsed.error.issues.map((i) => i.message).join(', ')}`,
      });
    }
    const { accountSections, budgetId } = parsed.data;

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

    await rejectPlaidBudgetIfNotAuthorized(budgetId, pgUser.id);

    // Fetch existing transaction hashes from database for this budget
    // Atomic RLS: embed access check to avoid TOCTOU with the access check above
    const existingHashesResult = await sql`
      SELECT th.hash FROM transaction_hashes th
      JOIN items i ON th.item_id = i.id
      WHERE i.budget_id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = i.budget_id
            AND ba.shared_with_user_id = ${pgUser.id}::uuid
            AND ba.accepted_at IS NOT NULL
        )
    `;
    const existingHashSet = new Set(
      existingHashesResult.map((r) => (r as { hash: string }).hash),
    );
    console.log(
      `[Match Transactions] [${correlationId}] Found ${existingHashSet.size} existing transaction hashes for budget`,
    );

    // Parse CSV sections into structured transactions. Replaces the former
    // regex-based hash extraction (`/,"([a-f0-9]{16})"$/`) with the
    // structured `parseAutoResolveCsvSection` parser. Transactions without a
    // valid hash are skipped — same skip-without-crashing posture as before.
    const { parseAutoResolveCsvSection } = await import(
      '../services/auto-resolve.deterministic'
    );
    const autoResolveAccounts: import('../services/auto-resolve.deterministic').AutoResolveAccount[] =
      [];
    let totalTx = 0;
    let totalFiltered = 0;

    for (const section of accountSections) {
      const parsedTxs = parseAutoResolveCsvSection(section.content || '');
      totalTx += parsedTxs.length;
      const newTxs = parsedTxs.filter((t) => {
        if (existingHashSet.has(t.hash)) {
          totalFiltered++;
          return false;
        }
        return true;
      });

      const events: import('../services/auto-resolve.deterministic').AutoResolveEvent[] =
        (section.scheduledItemEvents || []).map((e: any) => ({
          itemId: e.itemId || e.item?.id || e.id || '',
          pos: e.pos ?? 0,
          trk: !!(e.trk || e.item?.trk),
          amount: e.amount || e.amt || 0,
          date: new Date(e.date || ''),
          bnk: e.bnk || e.item?.bnk || null,
          frequency: e.frequency || 'monthly',
          periodStart: e.periodStart ? new Date(e.periodStart) : undefined,
          periodEnd: e.periodEnd ? new Date(e.periodEnd) : undefined,
          itemName: e.itemName || e.nm || '',
        }));

      autoResolveAccounts.push({
        accountId: section.accountId || '',
        accountName: section.accountName,
        transactions: newTxs,
        events,
      });
    }

    console.log(
      `[Match Transactions] [${correlationId}] Parsed ${totalTx} txs, filtered ${totalFiltered} duplicates`,
    );

    // Check if all transactions were filtered out (all duplicates)
    const hasNewTransactions = autoResolveAccounts.some(
      (a) => a.transactions.length > 0,
    );
    if (!hasNewTransactions) {
      console.log(
        `[Match Transactions] [${correlationId}] All transactions already processed - returning early`,
      );
      return c.json({
        success: true,
        matches: {},
        message:
          'All transactions have already been processed. No new matches found.',
        filtered: totalFiltered,
      });
    }

    // Deterministic match
    const { computeAutoResolveMatches } = await import(
      '../services/auto-resolve.deterministic'
    );
    const matchResult = computeAutoResolveMatches({
      accounts: autoResolveAccounts,
      existingHashes: existingHashSet,
    });

    const matchCount = matchResult.reduce(
      (sum, a) => sum + a.events.reduce((es, e) => es + e.matches.length, 0),
      0,
    );
    console.log(
      `[Match Transactions] [${correlationId}] Deterministic match: ${matchCount} matches across ${matchResult.length} accounts`,
    );

    const { recordAutoResolveInvocation } = await import(
      '../services/compare-budget.telemetry'
    );
    recordAutoResolveInvocation({
      source: 'file',
      tier: 'integrated',
      path: 'deterministic',
      matchCount,
      correlationId,
    });

    return c.json({
      success: true,
      data: matchResult,
    });
  } catch (error) {
    console.error(`[Match Transactions] [${correlationId}] Error:`, error);

    if (error instanceof HTTPException) {
      throw error;
    }

    return c.json(
      {
        error: 'Failed to match transactions',
        details: 'An internal error occurred',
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

    // Validate the AI data structure with Zod schema
    const validationResult = AICreateRequestSchema.safeParse(body);
    if (!validationResult.success) {
      return c.json(
        {
          error: 'Invalid AI data structure',
          details: validationResult.error.issues.map(
            (i) => `${i.path.join('.')}: ${i.message}`,
          ),
        },
        400,
      );
    }

    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    // Rate limit: 20 budget imports per day per user
    const aiCreateRateLimit = await checkRateLimit(
      `budget-import:${pgUser.id}`,
      RATE_LIMITS.BUDGET_IMPORT,
    );
    if (!aiCreateRateLimit.allowed) {
      throw new HTTPException(429, {
        message: `Too many requests. Please try again in ${Math.ceil(aiCreateRateLimit.resetInSeconds / 60)} minutes.`,
      });
    }

    // Use atomic operation service for bulk restore (same as AI budget creation)
    const { atomicOperations } = await import('../services/AtomicOperations');
    const result = await atomicOperations.bulkRestore(
      pgUser.id,
      validationResult.data,
      correlationId,
      user.uid, // Firebase UID for SSE routing (connections keyed by Firebase UID)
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
        details: 'An internal error occurred',
      },
      500,
    );
  }
});
