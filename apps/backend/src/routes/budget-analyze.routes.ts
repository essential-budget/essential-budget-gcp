import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { createItemRepository } from '../repositories';
import type { Item } from '@my-eb-app/shared/types/budget-tracker';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  PromptGenerationService,
  BudgetAnalysisResponseSchema,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { ensurePostgresUser } from '../utils/user-helpers';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { sql } from '../db/config';
import {
  rejectPlaidBudgetIfNotAuthorized,
  syncPlaidDataForAnalysis,
} from '../services/plaid-budget.helpers';
import { getCorrelationId } from '../middleware/correlationId';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';

// Type for user context from auth middleware
interface UserContext {
  user: DecodedIdToken;
  correlationId?: string;
  startTime?: number;
}

// Schema for optional file-uploaded transactions in analyze endpoint
const AnalyzeTransactionSchema = z.object({
  accountName: z.string().min(1).max(100),
  date: z.string().min(1),
  description: z.string().min(1).max(500),
  amount: z.number(),
});

/**
 * Budget Analyze Routes
 *
 * Extracted from budgets-ai.routes.ts for single responsibility.
 * Handles AI-powered budget analysis comparing actual spending against budget items.
 */
export const budgetAnalyzeRoutes = new Hono<{ Variables: UserContext }>();

// POST /api/budgets/:budgetId/analyze - AI-powered budget analysis
// Compares actual spending (transactions) against budget items
budgetAnalyzeRoutes.post('/:budgetId/analyze', async (c) => {
  const correlationId = getCorrelationId(c);
  const budgetId = c.req.param('budgetId');

  // Validate UUID format
  if (!budgetId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(budgetId)) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  try {
    const user = c.get('user');
    const options = getRepositoryOptions(c);
    const pgUser = await ensurePostgresUser(user.uid, user.email, options);

    console.log(`[Budget Analyze] [${correlationId}] Request for budget: ${budgetId}`);

    // Rate limit: 5 requests/minute per user (endpoint triggers Plaid API calls)
    const rateLimitResult = await checkRateLimit(`analyze:${pgUser.id}`, RATE_LIMITS.BUDGET_ANALYSIS);
    if (!rateLimitResult.allowed) {
      throw new HTTPException(429, {
        message: `Too many requests. Please try again in ${rateLimitResult.resetInSeconds} seconds.`,
      });
    }

    // 1. Verify budget access
    const [budgetAccess] = await sql<Array<{ permission: string }>>`
      SELECT ba.permission FROM budget_access ba
      WHERE ba.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUser.id}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    if (!budgetAccess) {
      return c.json({ error: 'Budget not found or access denied' }, 404);
    }

    await rejectPlaidBudgetIfNotAuthorized(budgetId, pgUser.id);

    // Check for file-uploaded transactions in request body
    let fileTransactions: z.infer<typeof AnalyzeTransactionSchema>[] | null = null;
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        const body = await c.req.json();
        if (body?.transactions && Array.isArray(body.transactions)) {
          const parsed = z.array(AnalyzeTransactionSchema).safeParse(body.transactions);
          if (!parsed.success) {
            return c.json({ error: 'Invalid transactions format', details: parsed.error.issues }, 400);
          }
          fileTransactions = parsed.data;
        }
      } catch {
        // No JSON body or parse error — proceed with Plaid path
      }
    }

    // Determine whether to return just the prompt (for BYOAI flow)
    const promptOnly = c.req.query('promptOnly') === 'true';

    let accountSections: Array<{ accountName: string; transactions: string }>;
    let promptStreams: Array<{ streamId: string; merchant: string; frequency: string; amount: number; accountName: string }>;
    let accountIdToName: Map<string, string>;

    if (fileTransactions) {
      // --- File upload path: build account sections from provided transactions ---
      console.log(`[Budget Analyze] [${correlationId}] Using ${fileTransactions.length} file-uploaded transactions`);

      // Build transaction CSV grouped by account name
      const txByAccount = new Map<string, string[]>();
      for (const tx of fileTransactions) {
        const lines = txByAccount.get(tx.accountName) || [];
        const amountDollars = (tx.amount / 100).toFixed(2);
        lines.push(`${tx.date},${tx.description},${amountDollars}`);
        txByAccount.set(tx.accountName, lines);
      }

      accountSections = Array.from(txByAccount.entries()).map(([accountName, lines]) => ({
        accountName,
        transactions: lines.join('\n'),
      }));

      // No recurring streams available from file uploads
      promptStreams = [];

      // Build accountIdToName from budget accounts
      const budgetAccounts = await sql<Array<{ id: string; name: string }>>`
        SELECT a.id, a.name FROM accounts a
        WHERE a.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = a.budget_id
              AND ba.shared_with_user_id = ${pgUser.id}::uuid
              AND ba.accepted_at IS NOT NULL
          )
      `;
      accountIdToName = new Map(budgetAccounts.map((a) => [a.id, a.name]));

      if (accountSections.length === 0) {
        return c.json({ newItems: [], updates: [], removals: [], summary: 'No transactions provided.' });
      }
    } else {
      // --- Plaid path: sync and load from database ---
      const plaidData = await syncPlaidDataForAnalysis(pgUser.id, budgetId, correlationId);

      if (!plaidData) {
        return c.json({ newItems: [], updates: [], removals: [], summary: 'No bank accounts linked to this budget.' });
      }

      accountSections = plaidData.accountSections;
      promptStreams = plaidData.promptStreams;
      accountIdToName = plaidData.accountIdToName;

      if (accountSections.length === 0) {
        return c.json({ newItems: [], updates: [], removals: [], summary: 'No recent transactions found.' });
      }
    }

    // 5. Load budget items with schedules
    const itemRepo = createItemRepository(options);
    const budgetItems = await itemRepo.findByBudgetId(pgUser.id, budgetId);

    // 6. Format budget items for prompt
    const getFrequencyLabel = (item: Item): string => {
      if (!item.sch?.length) return 'unknown';
      const sch = item.sch[0];
      if (!sch.rep) return 'one-time';
      if (sch.weekly && (sch.evy === 1 || !sch.evy)) return 'weekly';
      if (sch.weekly && sch.evy === 2) return 'biweekly';
      if (!sch.weekly && sch.dts?.length === 2) return 'semi-monthly';
      if (!sch.weekly && (sch.evy === 1 || !sch.evy)) return 'monthly';
      if (!sch.weekly && sch.evy === 3) return 'quarterly';
      if (!sch.weekly && sch.evy === 12) return 'annually';
      return 'monthly';
    };

    const validBudgetItems = budgetItems.filter((item): item is Item => item !== null);
    const promptItems = validBudgetItems.map((item) => ({
      itemId: item.id,
      name: item.nm,
      amount: item.sch?.[0]?.amt || 0,
      frequency: getFrequencyLabel(item),
      accountName: accountIdToName.get(item.act) || 'Unknown',
      bnk: item.bnk,
      isTracking: item.trk || false,
      plaidStreamId: item.plaidStreamId,
    }));

    // 7. Generate prompt and call AI
    const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
      promptItems,
      accountSections,
      promptStreams,
    );

    // Compute data hash so frontend can detect unchanged data before calling AI
    const crypto = await import('crypto');
    const dataHash = crypto.createHash('sha256').update(prompt).digest('hex').substring(0, 16);

    // If hashOnly=true, return just the hash (no AI call) for change detection
    const hashOnly = c.req.query('hashOnly') === 'true';
    if (hashOnly) {
      return c.json({ newItems: [], updates: [], removals: [], summary: '', dataHash });
    }

    // If promptOnly=true, return the prompt text for BYOAI flow (no AI call)
    if (promptOnly) {
      return c.json({ prompt, dataHash });
    }

    const trackedAIProvider = createTrackedAIProvider(options);
    const aiResponse = await trackedAIProvider.getCompletion(
      pgUser.id,
      'budget-analyze',
      [
        { role: 'system', content: PromptGenerationService.getBudgetAnalysisSystemContext() },
        { role: 'user', content: prompt },
      ],
      'high',
      undefined,
      correlationId,
      undefined,
      { firebaseUid: user.uid, limitCents: MONTHLY_AI_BUDGET_CENTS },
    );

    if (!aiResponse?.content) {
      return c.json({ newItems: [], updates: [], removals: [], summary: 'Analysis returned no results.' });
    }

    // 8. Parse and validate response
    let parsed: Record<string, unknown>;
    try {
      const cleaned = aiResponse.content.replace(/```json?\s*/g, '').replace(/```\s*/g, '').trim();
      parsed = JSON.parse(cleaned);
    } catch {
      console.warn(`[Budget Analyze] [${correlationId}] Failed to parse AI response`);
      return c.json({ newItems: [], updates: [], removals: [], summary: 'Analysis failed to parse.' });
    }

    const validation = BudgetAnalysisResponseSchema.safeParse(parsed);

    if (!validation.success) {
      console.warn(`[Budget Analyze] [${correlationId}] Validation failed:`, validation.error.issues.map((i) => i.message));
      // Don't return unvalidated data — it bypasses itemId checks and string bounds
      return c.json({ newItems: [], updates: [], removals: [], summary: 'Analysis produced invalid results. Try again.' });
    }

    // 9. Validate referenced itemIds exist
    const validItemIds = new Set(validBudgetItems.map((i) => i.id));
    const result = validation.data;
    result.updates = result.updates.filter((u) => validItemIds.has(u.itemId));
    result.removals = result.removals.filter((r) => validItemIds.has(r.itemId));

    // 10. Don't flag stream-linked items as inactive if the stream is still active
    const activeStreamIds = new Set(promptStreams.map((s) => s.streamId));
    const streamLinkedItemIds = new Set(
      validBudgetItems.filter((i) => i.plaidStreamId && activeStreamIds.has(i.plaidStreamId)).map((i) => i.id),
    );
    result.removals = result.removals.filter((r) => !streamLinkedItemIds.has(r.itemId));

    console.log(`[Budget Analyze] [${correlationId}] Complete: ${result.newItems.length} new, ${result.updates.length} updates, ${result.removals.length} removals`);

    return c.json({ ...result, dataHash });
  } catch (error) {
    console.error(`[Budget Analyze] [${correlationId}] Error:`, error);
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(500, { message: 'Budget analysis failed' });
  }
});
