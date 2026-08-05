import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createFlowRepository,
  createCategoryRepository,
} from '../repositories';
import type { Flow, Category } from '@my-eb-app/shared/types/budget-tracker';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  PromptGenerationService,
  BudgetAnalysisAIResponseSchema,
} from '@my-eb-app/shared';
import { z } from 'zod';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { getAuthenticatedPgUser } from '../utils/user-helpers';
import { createSubscriptionService } from '../lib/services/subscription.service';
import { MONTHLY_AI_BUDGET_CENTS } from '../lib/config/ai-pricing.config';
import { sql } from '../db/config';
import {
  rejectPlaidBudgetIfNotAuthorized,
  syncPlaidDataForAnalysis,
  getBudgetPlaidLinkState,
  type PlaidAnalysisData,
} from '../services/plaid-budget.helpers';
import {
  computeCompareBudgetForPlaid,
  filterTransactionsForAIPrompt,
  computeAmountChangesForFile,
  computeInactiveForFile,
  toCompareBudgetFlow,
  type CompareBudgetTransaction,
  type CompareBudgetFlow,
} from '../services/compare-budget.deterministic';
import {
  recordCompareBudgetInvocation,
  type CompareBudgetPath,
} from '../services/compare-budget.telemetry';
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
 * Plaid-linked budgets use the deterministic compute path; file uploads use a
 * hybrid path (deterministic for amount-changes + inactive, AI for new-item
 * periodicity on the post-suppression remainder). See plan §3e, §4 Phase 1.
 */
export const budgetAnalyzeRoutes = new Hono<{ Variables: UserContext }>();

// POST /api/budgets/:budgetId/analyze - Compare Budget
budgetAnalyzeRoutes.post('/:budgetId/analyze', async (c) => {
  const correlationId = getCorrelationId(c);
  const budgetId = c.req.param('budgetId');

  // Validate UUID format
  if (
    !budgetId ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
      budgetId,
    )
  ) {
    return c.json({ error: 'Invalid budget ID format' }, 400);
  }

  try {
    const user = c.get('user');
    const options = getRepositoryOptions(c);
    const pgUser = await getAuthenticatedPgUser(c, options);

    console.log(
      `[Budget Analyze] [${correlationId}] Request for budget: ${budgetId}`,
    );

    // Rate limit: 5 requests/minute per user (endpoint triggers Plaid API calls)
    const rateLimitResult = await checkRateLimit(
      `analyze:${pgUser.id}`,
      RATE_LIMITS.BUDGET_ANALYSIS,
    );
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
    let fileTransactions: z.infer<typeof AnalyzeTransactionSchema>[] | null =
      null;
    const contentType = c.req.header('content-type') || '';
    if (contentType.includes('application/json')) {
      try {
        const body = await c.req.json();
        if (body?.transactions && Array.isArray(body.transactions)) {
          const parsed = z
            .array(AnalyzeTransactionSchema)
            .safeParse(body.transactions);
          if (!parsed.success) {
            return c.json(
              {
                error: 'Invalid transactions format',
                details: parsed.error.issues,
              },
              400,
            );
          }
          fileTransactions = parsed.data;
        }
      } catch {
        // No JSON body or parse error — proceed with Plaid path
      }
    }

    // Determine routing: Plaid-deterministic if any active linked account AND
    // no file upload override. File upload always wins when present.
    const linkState = await getBudgetPlaidLinkState(budgetId, pgUser.id);
    const useDeterministicPlaid =
      !fileTransactions && linkState.activeLinkedAccountCount > 0;

    const hashOnly = c.req.query('hashOnly') === 'true';
    const promptOnly = c.req.query('promptOnly') === 'true';

    // promptOnly only makes sense for paths that build an AI prompt. Plaid
    // deterministic skips the AI entirely, so there's no prompt to return.
    if (promptOnly && useDeterministicPlaid) {
      return c.json(
        {
          error: 'Prompt not available on the deterministic path',
          details:
            "This budget's bank-linked accounts produce a deterministic comparison — no AI prompt is generated. Use the analyze endpoint without promptOnly.",
        },
        400,
      );
    }

    // Free tier gets zero general-AI tokens: only the actual AI comparison
    // path is premium-gated. The deterministic Plaid path, hashOnly, and
    // promptOnly modes don't consume AI, so they stay available to everyone and
    // are excluded here.
    const willConsumeAI = !hashOnly && !promptOnly && !useDeterministicPlaid;
    if (willConsumeAI) {
      const subscriptionStatus =
        await createSubscriptionService().getSubscriptionStatus(pgUser.id);
      if (!subscriptionStatus.isPremium) {
        return c.json(
          {
            error: 'Premium subscription required',
            code: 'SUBSCRIPTION_REQUIRED',
            message:
              'AI budget analysis requires an active premium subscription.',
            isPremium: false,
            subscriptionTier: subscriptionStatus.tier,
          },
          403,
        );
      }
    }

    // Load budget flows / categories (shared by all paths)
    const flowRepo = createFlowRepository(options);
    const budgetFlowsRaw = await flowRepo.findByBudgetId(pgUser.id, budgetId);
    const validBudgetFlows = budgetFlowsRaw.filter(
      (flow): flow is Flow => flow !== null,
    );
    const categoryRepo = createCategoryRepository(options);
    const categoryTree = await categoryRepo.findByBudgetId(pgUser.id, budgetId);

    // Cache Plaid sync data across hash check + full call within the same
    // request — `syncPlaidDataForAnalysis` triggers external Plaid API calls,
    // running it twice per request is wasted work and double rate-limit cost.
    let plaidDataCache: PlaidAnalysisData | null | undefined;
    const getPlaidData = async (): Promise<PlaidAnalysisData | null> => {
      if (plaidDataCache !== undefined) return plaidDataCache;
      plaidDataCache = await syncPlaidDataForAnalysis(
        pgUser.id,
        budgetId,
        correlationId,
      );
      return plaidDataCache;
    };

    // ========================================================================
    // PLAID DETERMINISTIC PATH
    // ========================================================================
    if (useDeterministicPlaid) {
      const plaidData = await getPlaidData();
      if (!plaidData) {
        return c.json({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'No bank accounts linked to this budget.',
          analysisPath: 'plaid-deterministic' satisfies CompareBudgetPath,
        });
      }

      // Hash deterministic inputs — flow ids+versions+amounts, stream
      // ids+lastAmounts, transaction-coverage window. This is what actually
      // determines the output; hashing the AI prompt text would be a misleading
      // proxy on the deterministic path. NOTE: the `items` key below is part
      // of the hash input, so renaming it would change dataHash for identical
      // data and spuriously invalidate client caches — keep it.
      const deterministicHashInput = JSON.stringify({
        items: validBudgetFlows
          .map(
            (i) =>
              `${i.id}:${i.ver ?? 0}:${i.sch?.[0]?.amt ?? 0}:${i.bnk ?? ''}:${i.plaidStreamId ?? ''}:${i.rng ?? false}`,
          )
          .sort(),
        streams: plaidData.analysisStreams
          .map((s) => `${s.streamId}:${s.lastAmount}:${s.status}`)
          .sort(),
        coverage: `${plaidData.syncStatus.oldestTransactionDate?.toISOString() ?? 'none'}:${plaidData.syncStatus.newestTransactionDate?.toISOString() ?? 'none'}`,
        syncOk: `${plaidData.syncStatus.recurringSyncSucceededForAllItems}:${plaidData.syncStatus.transactionSyncSucceededForAllItems}`,
      });
      const crypto = await import('crypto');
      const dataHash = crypto
        .createHash('sha256')
        .update(deterministicHashInput)
        .digest('hex')
        .substring(0, 16);

      if (hashOnly) {
        return c.json({
          newFlows: [],
          updates: [],
          removals: [],
          summary: '',
          dataHash,
          analysisPath: 'plaid-deterministic' satisfies CompareBudgetPath,
        });
      }

      const flows: CompareBudgetFlow[] =
        validBudgetFlows.map(toCompareBudgetFlow);
      const result = computeCompareBudgetForPlaid({
        budgetFlows: flows,
        streams: plaidData.analysisStreams,
        recentTransactions: plaidData.recentTransactions.map((t) => ({
          date: t.date,
          description: t.description,
          amount: t.amount,
          budgetAccountId: t.budgetAccountId,
        })),
        accountMap: new Map(),
        syncStatus: plaidData.syncStatus,
      });

      // Translate the stream's accountName (passed through from streams) on
      // newFlows back into the account-name string the frontend expects —
      // already correct from computeNewFlows, no remapping needed.

      recordCompareBudgetInvocation({
        source: 'plaid',
        tier: 'integrated',
        path: 'plaid-deterministic',
        hasResults:
          result.newFlows.length +
            result.updates.length +
            result.removals.length >
          0,
        findingCounts: {
          new: result.newFlows.length,
          update: result.updates.length,
          removal: result.removals.length,
        },
        correlationId,
      });

      console.log(
        `[Budget Analyze] [${correlationId}] Deterministic Plaid: ${result.newFlows.length} new, ${result.updates.length} updates, ${result.removals.length} removals`,
      );

      return c.json({
        ...result,
        dataHash,
        analysisPath: 'plaid-deterministic' satisfies CompareBudgetPath,
      });
    }

    // ========================================================================
    // FILE / AI HYBRID PATH
    // ========================================================================

    // Build account context (file path builds from input; non-Plaid no-file
    // path queries budget accounts directly).
    let accountSections: Array<{ accountName: string; transactions: string }>;
    let promptStreams: Array<{
      streamId: string;
      merchant: string;
      frequency: string;
      amount: number;
      accountName: string;
    }>;
    let accountIdToName: Map<string, string>;
    let accountNameToId: Map<string, string>;
    let fileTxByBudgetAccountId: CompareBudgetTransaction[] = [];

    if (fileTransactions) {
      console.log(
        `[Budget Analyze] [${correlationId}] Using ${fileTransactions.length} file-uploaded transactions`,
      );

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
      accountNameToId = new Map(budgetAccounts.map((a) => [a.name, a.id]));

      // Translate file transactions into the deterministic compute's shape.
      // Skip transactions whose account name doesn't map to a budget account
      // (caller error rather than ours to enforce, but we don't silently
      // corrupt the suppression set).
      for (const tx of fileTransactions) {
        const budgetAccountId = accountNameToId.get(tx.accountName);
        if (!budgetAccountId) continue;
        fileTxByBudgetAccountId.push({
          budgetAccountId,
          date: new Date(tx.date),
          description: tx.description,
          amount: tx.amount,
        });
      }

      promptStreams = []; // no streams from file uploads
    } else {
      // No Plaid and no file → check if non-Plaid budget paid path is wanted.
      // Without transactions there's nothing to analyze.
      const plaidData = await getPlaidData(); // may be null
      if (!plaidData) {
        return c.json({
          newFlows: [],
          updates: [],
          removals: [],
          summary: 'No bank accounts linked to this budget.',
          analysisPath: 'ai' satisfies CompareBudgetPath,
        });
      }
      accountSections = plaidData.accountSections;
      promptStreams = plaidData.promptStreams;
      accountIdToName = plaidData.accountIdToName;
      accountNameToId = new Map(
        Array.from(accountIdToName.entries()).map(([id, name]) => [name, id]),
      );
      fileTxByBudgetAccountId = plaidData.recentTransactions.map((t) => ({
        budgetAccountId: t.budgetAccountId,
        date: t.date,
        description: t.description,
        amount: t.amount,
      }));
    }

    // Deterministic suppression (file path): flows that match transactions
    // by bnk/nm in the same account must NOT be sent to the AI as "new
    // candidates" — that's the v2.2 file-path bug.
    const compareFlows: CompareBudgetFlow[] =
      validBudgetFlows.map(toCompareBudgetFlow);
    const filteredFileTxs = filterTransactionsForAIPrompt(
      fileTxByBudgetAccountId,
      compareFlows,
    );

    // Rebuild AI prompt input from the filtered transaction set.
    if (fileTransactions) {
      const txByAccountName = new Map<string, string[]>();
      for (const tx of filteredFileTxs) {
        const accountName = accountIdToName.get(tx.budgetAccountId);
        if (!accountName) continue;
        const lines = txByAccountName.get(accountName) || [];
        const dateStr = tx.date.toISOString().split('T')[0];
        const amountDollars = (tx.amount / 100).toFixed(2);
        lines.push(`${dateStr},${tx.description},${amountDollars}`);
        txByAccountName.set(accountName, lines);
      }
      accountSections = Array.from(txByAccountName.entries()).map(
        ([accountName, lines]) => ({
          accountName,
          transactions: lines.join('\n'),
        }),
      );
    } else {
      const txByAccountName = new Map<string, string[]>();
      for (const tx of filteredFileTxs) {
        const accountName = accountIdToName.get(tx.budgetAccountId);
        if (!accountName) continue;
        const lines = txByAccountName.get(accountName) || [];
        const dateStr = tx.date.toISOString().split('T')[0];
        const amountDollars = (tx.amount / 100).toFixed(2);
        lines.push(`${dateStr},${tx.description},${amountDollars}`);
        txByAccountName.set(accountName, lines);
      }
      accountSections = Array.from(txByAccountName.entries()).map(
        ([accountName, lines]) => ({
          accountName,
          transactions: lines.join('\n'),
        }),
      );
    }

    if (accountSections.length === 0 && fileTransactions) {
      return c.json({
        newFlows: [],
        updates: [],
        removals: [],
        summary: 'No new transactions to analyze.',
        analysisPath: 'file-hybrid' satisfies CompareBudgetPath,
      });
    }

    // 5. Format budget flows for prompt
    const getFrequencyLabel = (flow: Flow): string => {
      if (!flow.sch?.length) return 'unknown';
      const sch = flow.sch[0];
      if (!sch.rep) return 'one-time';
      if (sch.weekly && (sch.evy === 1 || !sch.evy)) return 'weekly';
      if (sch.weekly && sch.evy === 2) return 'biweekly';
      if (!sch.weekly && sch.dts?.length === 2) return 'semi-monthly';
      if (!sch.weekly && (sch.evy === 1 || !sch.evy)) return 'monthly';
      if (!sch.weekly && sch.evy === 3) return 'quarterly';
      if (!sch.weekly && sch.evy === 12) return 'annually';
      return 'monthly';
    };

    // `flowId` is the wire label the prompt/output protocol keys off (5.1).
    const promptFlows = validBudgetFlows.map((flow) => ({
      flowId: flow.id,
      name: flow.nm,
      amount: flow.sch?.[0]?.amt || 0,
      frequency: getFrequencyLabel(flow),
      accountName: accountIdToName.get(flow.act) || 'Unknown',
      bnk: flow.bnk,
      isTracking: flow.rng || false,
      plaidStreamId: flow.plaidStreamId,
    }));

    // Flatten category tree
    const promptCategories: Array<{
      name: string;
      parentName?: string | null;
      type: 'I' | 'E' | 'T';
    }> = [];
    const collectCategories = (cats: Category[], parentName?: string) => {
      for (const cat of cats) {
        promptCategories.push({ name: cat.nm, parentName, type: cat.typ });
        if (cat.children?.length) collectCategories(cat.children, cat.nm);
      }
    };
    collectCategories(categoryTree);

    // 6. Generate prompt and call AI
    const prompt = PromptGenerationService.generateBudgetAnalysisPrompt(
      promptFlows,
      accountSections,
      promptStreams,
      promptCategories,
    );

    const crypto = await import('crypto');
    const dataHash = crypto
      .createHash('sha256')
      .update(prompt)
      .digest('hex')
      .substring(0, 16);

    const analysisPath: CompareBudgetPath = fileTransactions
      ? 'file-hybrid'
      : 'ai';

    if (hashOnly) {
      return c.json({
        newFlows: [],
        updates: [],
        removals: [],
        summary: '',
        dataHash,
        analysisPath,
      });
    }

    if (promptOnly) {
      return c.json({ prompt, dataHash, analysisPath });
    }

    const trackedAIProvider = createTrackedAIProvider(options);
    const aiResponse = await trackedAIProvider.getCompletion(
      pgUser.id,
      'budget-analyze',
      [
        {
          role: 'system',
          content: PromptGenerationService.getBudgetAnalysisSystemContext(),
        },
        { role: 'user', content: prompt },
      ],
      'high',
      undefined,
      correlationId,
      undefined,
      { firebaseUid: user.uid, limitCents: MONTHLY_AI_BUDGET_CENTS },
    );

    if (!aiResponse?.content) {
      console.warn(
        `[Budget Analyze] [${correlationId}] AI returned empty content`,
      );
      return c.json(
        { error: 'Analysis returned no results. Please try again.' },
        502,
      );
    }

    let parsed: Record<string, unknown>;
    try {
      const cleaned = aiResponse.content
        .replace(/```json?\s*/g, '')
        .replace(/```\s*/g, '')
        .trim();
      parsed = JSON.parse(cleaned);
    } catch {
      console.warn(
        `[Budget Analyze] [${correlationId}] Failed to parse AI response as JSON`,
      );
      return c.json(
        { error: 'Analysis failed to parse. Please try again.' },
        502,
      );
    }

    const validation = BudgetAnalysisAIResponseSchema.safeParse(parsed);
    if (!validation.success) {
      const issues = validation.error.issues.map(
        (i) => `${i.path.join('.') || '<root>'}: ${i.message}`,
      );
      console.warn(
        `[Budget Analyze] [${correlationId}] Validation failed: ${JSON.stringify(issues)}`,
      );
      return c.json(
        { error: 'Analysis produced invalid results. Please try again.' },
        502,
      );
    }

    const validFlowIds = new Set(validBudgetFlows.map((f) => f.id));
    const result = validation.data;
    result.updates = result.updates.filter((u) => validFlowIds.has(u.flowId));
    result.removals = result.removals.filter((r) => validFlowIds.has(r.flowId));

    // File-hybrid: replace AI's amount-changes and removals with the
    // deterministic versions. AI keeps responsibility ONLY for new-flow
    // periodicity detection on the post-suppression remainder.
    if (fileTransactions) {
      result.updates = computeAmountChangesForFile(
        compareFlows,
        fileTxByBudgetAccountId,
      );
      result.removals = computeInactiveForFile(
        compareFlows,
        fileTxByBudgetAccountId,
      );
    } else {
      // Non-Plaid without file = pure AI path (legacy). Stream-active
      // protection from §4 Phase 1 still applies.
      const activeStreamIds = new Set(promptStreams.map((s) => s.streamId));
      const streamLinkedFlowIds = new Set(
        validBudgetFlows
          .filter(
            (f) => f.plaidStreamId && activeStreamIds.has(f.plaidStreamId),
          )
          .map((f) => f.id),
      );
      result.removals = result.removals.filter(
        (r) => !streamLinkedFlowIds.has(r.flowId),
      );
    }

    console.log(
      `[Budget Analyze] [${correlationId}] ${analysisPath}: ${result.newFlows.length} new, ${result.updates.length} updates, ${result.removals.length} removals`,
    );

    recordCompareBudgetInvocation({
      source: fileTransactions ? 'file' : 'plaid',
      tier: 'integrated',
      path: analysisPath,
      hasResults:
        result.newFlows.length +
          result.updates.length +
          result.removals.length >
        0,
      findingCounts: {
        new: result.newFlows.length,
        update: result.updates.length,
        removal: result.removals.length,
      },
      correlationId,
    });

    return c.json({ ...result, dataHash, analysisPath });
  } catch (error) {
    console.error(`[Budget Analyze] [${correlationId}] Error:`, error);
    if (error instanceof HTTPException) throw error;
    throw new HTTPException(500, { message: 'Budget analysis failed' });
  }
});
