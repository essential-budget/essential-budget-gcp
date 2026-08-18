/**
 * Receipt sync proposal job (receipt-based budgeting v2, slice S4; decisions
 * E1/E2/E4/E6/E8): the async build/sync computation behind the Sync button.
 *
 * Follows the parse-queue pattern for its SHAPE: the trigger route enqueues
 * and returns immediately, the job publishes `receipt-sync` SSE
 * progress/completion events (publish-only - the incident-hardened
 * connection layer is untouched), and a failure lands in a RETRYABLE failed
 * state (E1: an AI failure is never a silently different result).
 *
 * Job STATE is durable and instance-independent (`receipt_sync_jobs`,
 * migration 128), like parse status lives on the receipts rows: prod runs
 * multiple API instances, so a status poll routed to a different instance
 * must still answer 'running' truthfully - an in-process marker would fall
 * through to 'idle' mid-job, tear down the client's running UI, and invite a
 * re-tap that double-pays for the same residue. The trigger CLAIMS the
 * budget's job row atomically (single-flight across instances: a concurrent
 * second trigger joins, never double-spends), the job's own writes are
 * scoped to its claim token, and the status GET reaps a crashed instance's
 * stale 'running' row into a retryable failure past the max-runtime horizon
 * (the failStaleParses pattern). The durable artifacts on success are the
 * residue-hash-keyed build cache (migration 127), which any instance serves
 * `ready` from, and SSE fans out via Redis to every instance's clients. A
 * crash mid-job strands nothing: no result rows are written until the
 * validated build is cached in one statement, and the stranded job row reaps
 * to a retryable failure.
 *
 * Cost is proportional to new information (E8):
 * - zero residue -> `ready` (the empty caught-up proposal), NO AI call;
 * - a cache hit on the residue hash -> `ready` from the cache, NO AI call;
 * - only a genuinely new residue reaches the model (`receipt-budget-build`,
 *   routed by ai-model-policy.config.ts), through the TRACKED provider, so
 *   the call draws
 *   the user's unified AI credit budget exactly like a scan (D7/D8).
 *
 * The model call runs at the SAME parameters the benchmark measures
 * (reasoning 'high', temperature 0.2, the shared structured-output schema):
 * what is measured is what ships.
 *
 * Test seam: `receiptBudgetSyncDeps` (the receiptQuotaContextDeps pattern) -
 * unit tests swap factories directly instead of mock.module, which is
 * process-global and leaks across the pinned-order suite (D-034/D-035).
 */

import type postgres from 'postgres';
import { HTTPException } from 'hono/http-exception';
import { sql as defaultSql } from '../db/config';
import type {
  ReceiptSyncPhase,
  ReceiptSyncStatus,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  fetchReportFacts,
  scopeToDominantCurrency,
} from './receipt-reports.service';
import { fetchBudgetStructure } from './receipt-budget.service';
import {
  computeResidue,
  hashReceiptBudgetBuildInput,
  type SyncRuleLite,
} from './receipt-budget-residue.core';
import {
  buildReceiptBudgetBuildMessages,
  receiptBudgetBuildJsonSchema,
  validateReceiptBudgetBuildResponse,
  type ReceiptBudgetBuildInput,
} from './receipt-budget-build.core';
import {
  assembleReceiptSyncProposal,
  composeBuildInput,
  emptyReceiptSyncProposal,
  type SyncHistoryPreviewFn,
} from './receipt-budget-sync.core';
import { planScheduleBackdate } from './receipt-budget-apply.core';
import { computeSyncUpdate } from './receipt-budget-update.core';
import {
  isBuildStubEnabled,
  stubReceiptBudgetBuildContent,
  STUB_BUILD_MODEL,
} from './receipt-budget-build.stub';
import { todayDateOnly } from '../utils/date-only';
import { createReceiptSyncJobRepository } from '../repositories/receipt-sync-job.repository';
import { createReceiptSyncRuleRepository } from '../repositories/receipt-sync-rule.repository';
import { createProductMappingRepository } from '../repositories/product-mapping.repository';
import { createReceiptRepository } from '../repositories/receipt.repository';
import { createTrackedAIProvider } from '../lib/services/ai-provider-tracked.service';
import {
  MONTHLY_AI_BUDGET_CENTS,
  RECEIPT_BUDGET_BUILD_AI_ENDPOINT,
} from '../lib/config/ai-pricing.config';
import type { ReportFacts } from './receipt-reports.compute';
import type { ExistingStructure } from './receipt-budget-structure';
import type { ResidueComputation } from './receipt-budget-residue.core';
import type { RepositoryOptions } from '../repositories/base.repository';

/** Model-call parameters, pinned to what the benchmark measures. */
export const RECEIPT_SYNC_REASONING_LEVEL = 'high' as const;
export const RECEIPT_SYNC_TEMPERATURE = 0.2;

/** User-facing failure copy (E1: always retryable; no dollars, D7). */
export const SYNC_FAILED_MESSAGE =
  'The sync could not finish. Nothing was changed. Try again.';
export const SYNC_INVALID_RESPONSE_MESSAGE =
  'The sync result could not be used. Nothing was changed. Try again.';

/**
 * Injectable dependencies (unit-test seam). Call-time wrappers so bun's
 * live-binding module rewires still apply.
 */
export const receiptBudgetSyncDeps = {
  getSql: (() => defaultSql) as () => postgres.Sql | postgres.TransactionSql,
  fetchReportFacts: ((...args: Parameters<typeof fetchReportFacts>) =>
    fetchReportFacts(...args)) as typeof fetchReportFacts,
  fetchBudgetStructure: ((...args: Parameters<typeof fetchBudgetStructure>) =>
    fetchBudgetStructure(...args)) as typeof fetchBudgetStructure,
  createReceiptSyncJobRepository: ((options?: RepositoryOptions) =>
    createReceiptSyncJobRepository(
      options,
    )) as typeof createReceiptSyncJobRepository,
  createReceiptSyncRuleRepository: ((options?: RepositoryOptions) =>
    createReceiptSyncRuleRepository(
      options,
    )) as typeof createReceiptSyncRuleRepository,
  createProductMappingRepository: ((options?: RepositoryOptions) =>
    createProductMappingRepository(
      options,
    )) as typeof createProductMappingRepository,
  createReceiptRepository: ((options?: RepositoryOptions) =>
    createReceiptRepository(options)) as typeof createReceiptRepository,
  createTrackedAIProvider: ((options?: RepositoryOptions) =>
    createTrackedAIProvider(options)) as typeof createTrackedAIProvider,
};

// --- build context (the reads every path shares) ----------------------------

export interface SyncBuildContext {
  facts: ReportFacts;
  cur: string;
  structure: ExistingStructure;
  rules: SyncRuleLite[];
  /** product canonical -> flow id (stored product_budget_mappings). */
  mappedProductFlows: Map<string, string>;
  residue: ResidueComputation;
  input: ReceiptBudgetBuildInput;
  residueHash: string;
}

/**
 * Everything a build (or a status read) needs, RLS-scoped to the member.
 * Facts, structure, rules, and mappings are independent reads: concurrent.
 */
export async function gatherSyncBuildContext(
  pgUserId: string,
  budgetId: string,
  options?: RepositoryOptions,
): Promise<SyncBuildContext> {
  const sql = receiptBudgetSyncDeps.getSql();
  const [raw, structure, rules, mappings] = await Promise.all([
    receiptBudgetSyncDeps.fetchReportFacts(pgUserId, budgetId, sql),
    receiptBudgetSyncDeps.fetchBudgetStructure(pgUserId, budgetId, sql),
    receiptBudgetSyncDeps
      .createReceiptSyncRuleRepository(options)
      .getRules(pgUserId, budgetId),
    receiptBudgetSyncDeps
      .createProductMappingRepository(options)
      .getMappings(pgUserId, budgetId),
  ]);
  const { facts, cur } = scopeToDominantCurrency(raw);
  const mappedProductFlows = new Map(
    mappings.map((mapping) => [mapping.prod, mapping.flowId]),
  );
  const residue = computeResidue(
    facts,
    rules,
    new Set(mappedProductFlows.keys()),
  );
  const input = composeBuildInput(structure, residue);
  return {
    facts,
    cur,
    structure,
    rules,
    mappedProductFlows,
    residue,
    input,
    residueHash: hashReceiptBudgetBuildInput(input),
  };
}

const isZeroResidue = (context: SyncBuildContext): boolean =>
  context.input.merchants.length === 0 && context.input.products.length === 0;

/**
 * The S7 backdate/History preview, computed with the APPLY's own grid
 * (`planScheduleBackdate`): what the review promises is what the apply
 * writes. Injected into the proposal assembly because the sync core cannot
 * import the apply core (import direction).
 */
const historyPreview: SyncHistoryPreviewFn = (cadence, evidenceDates) => {
  const plan = planScheduleBackdate(cadence, evidenceDates, todayDateOnly());
  return {
    backdatedEvents: plan.backdatedPeriods,
    resolvedPeriods: plan.pastPeriodsWithEvidence,
  };
};

// --- status (GET) -----------------------------------------------------------

const IDLE_FIELDS = {
  phase: null,
  evidence: null,
  proposal: null,
  error: null,
  retryable: null,
  blocked: null,
  /** Overridden with the real structure answer on every non-running path;
   * only the fast job-row 'running' answer leaves it unknown. */
  built: null,
} satisfies Partial<ReceiptSyncStatus>;

/**
 * The sync status for a budget member. EVERY answer derives from durable,
 * instance-independent state (any instance answers identically): the
 * migration-128 job row -> 'running' (with its live phase) or a recorded
 * 'failed'; current residue + cache row -> 'ready'; otherwise 'idle'. A
 * stale 'running' row from a crashed instance is reaped to a retryable
 * failure first (write-on-read, the failStaleParses pattern), so the
 * client's poll converges on an honest failed state instead of an eternal
 * spinner. A cached build outranks a recorded failure: a completed retry's
 * result must win over the failure it healed.
 */
export async function getReceiptSyncStatus(
  pgUserId: string,
  budgetId: string,
  options?: RepositoryOptions,
): Promise<ReceiptSyncStatus> {
  const jobRepo = receiptBudgetSyncDeps.createReceiptSyncJobRepository(options);
  await jobRepo.reapStale(budgetId, SYNC_FAILED_MESSAGE);
  const job = await jobRepo.getJob(pgUserId, budgetId);
  if (job?.state === 'running') {
    return { ...IDLE_FIELDS, state: 'running', phase: job.phase };
  }

  const context = await gatherSyncBuildContext(pgUserId, budgetId, options);
  const evidence = {
    receipts: context.facts.receipts.length,
    residueMerchants: context.residue.merchants.length,
    residueProducts: context.residue.products.length,
  };
  // Structure presence, for the Create Budget dialog's already-collecting
  // notice: false = a receipts-first container still in its collecting phase.
  const built =
    context.structure.categories.length > 0 ||
    context.structure.flows.length > 0;
  // Update mode (S6): existing-flow revisions + obsolete flags, from the
  // DURABLE routing state only - identical whether or not a build is cached.
  const update = computeSyncUpdate(
    context.facts,
    context.structure,
    context.rules,
    context.mappedProductFlows,
  );

  if (isZeroResidue(context)) {
    // Nothing new to place. With receipts this is "caught up" (an empty
    // proposal the review can show, carrying any update diff); with none
    // there is nothing to sync from and the client shows its empty state
    // off `evidence.receipts`.
    return {
      ...IDLE_FIELDS,
      state: 'ready',
      evidence,
      built,
      proposal: emptyReceiptSyncProposal(
        context.cur,
        context.residueHash,
        update,
      ),
    };
  }

  const cached = await receiptBudgetSyncDeps
    .createReceiptSyncRuleRepository(options)
    .getCachedBuild(pgUserId, budgetId, context.residueHash);
  if (cached) {
    return {
      ...IDLE_FIELDS,
      state: 'ready',
      evidence,
      built,
      proposal: assembleReceiptSyncProposal(
        context.facts,
        context.cur,
        cached.result,
        context.rules,
        context.mappedProductFlows,
        context.residue,
        context.residueHash,
        cached.model,
        update,
        historyPreview,
      ),
    };
  }

  if (job?.state === 'failed') {
    return {
      ...IDLE_FIELDS,
      state: 'failed',
      evidence,
      built,
      error: job.error ?? SYNC_FAILED_MESSAGE,
      retryable: true,
      blocked: job.blocked,
    };
  }

  return { ...IDLE_FIELDS, state: 'idle', evidence, built };
}

// --- trigger (POST) ---------------------------------------------------------

/**
 * Start the sync job for a budget, single-flight per budget ACROSS
 * instances: the durable job row (migration 128) is claimed in one atomic
 * statement, so of any number of concurrent triggers - same instance or
 * not - exactly one starts a job and the rest join it instead of
 * double-paying for the same residue (E8). A failed row or a stale running
 * row from a crashed instance is reclaimed by the same statement.
 * Fire-and-forget: the caller returns 202 and the outcome arrives over SSE
 * (with the status GET as the durable backstop).
 */
export async function triggerReceiptSync(
  pgUserId: string,
  budgetId: string,
  options: RepositoryOptions,
): Promise<{ started: boolean }> {
  const jobRepo = receiptBudgetSyncDeps.createReceiptSyncJobRepository(options);
  const jobId = await jobRepo.claim(pgUserId, budgetId);
  if (!jobId) return { started: false };
  void runSyncJob(jobId, pgUserId, budgetId, options);
  return { started: true };
}

// --- the job ----------------------------------------------------------------

async function runSyncJob(
  jobId: string,
  pgUserId: string,
  budgetId: string,
  options: RepositoryOptions,
): Promise<void> {
  const receiptRepo = receiptBudgetSyncDeps.createReceiptRepository(options);
  const jobRepo = receiptBudgetSyncDeps.createReceiptSyncJobRepository(options);
  // Events are best-effort: a publish failure must never fail (or wedge) the
  // job - the status GET remains the fallback source of truth.
  const publish = async (
    operation: 'progress' | 'complete',
    data: Parameters<typeof receiptRepo.publishSyncEvent>[3],
  ): Promise<void> => {
    try {
      await receiptRepo.publishSyncEvent(operation, pgUserId, budgetId, data);
    } catch (publishError) {
      console.warn(
        `[Receipt Sync] SSE publish failed for budget ${budgetId} (non-fatal):`,
        publishError instanceof Error ? publishError.message : publishError,
      );
    }
  };
  // The durable phase marker is best-effort too: a transient write failure
  // on a progress breadcrumb must never kill a paid model call in flight.
  const setPhase = async (phase: ReceiptSyncPhase): Promise<void> => {
    try {
      await jobRepo.setPhase(jobId, phase);
    } catch (phaseError) {
      console.warn(
        `[Receipt Sync] phase write failed for budget ${budgetId} (non-fatal):`,
        phaseError instanceof Error ? phaseError.message : phaseError,
      );
    }
  };
  const failJob = async (
    error: string,
    blocked: 'credits' | null,
  ): Promise<void> => {
    try {
      await jobRepo.failJob(jobId, error, blocked);
    } catch (dbError) {
      // The row stays 'running' until the status reaper flips it past the
      // horizon - degraded to slower convergence, never an unhandled throw.
      console.warn(
        `[Receipt Sync] failure-state write failed for budget ${budgetId} (reaper converges):`,
        dbError instanceof Error ? dbError.message : dbError,
      );
    }
    await publish('complete', {
      state: 'failed',
      error,
      ...(blocked ? { blocked } : {}),
    });
  };

  try {
    await publish('progress', { phase: 'evidence' });
    const context = await gatherSyncBuildContext(pgUserId, budgetId, options);
    const ruleRepo =
      receiptBudgetSyncDeps.createReceiptSyncRuleRepository(options);

    // E8 short-circuits: zero residue, or a cached result for this exact
    // input. Both are `ready` with NO AI call and 0 credits.
    if (isZeroResidue(context)) {
      await jobRepo.completeJob(jobId);
      await publish('complete', {
        state: 'ready',
        residueHash: context.residueHash,
      });
      return;
    }
    const cached = await ruleRepo.getCachedBuild(
      pgUserId,
      budgetId,
      context.residueHash,
    );
    if (cached) {
      await jobRepo.completeJob(jobId);
      await publish('complete', {
        state: 'ready',
        residueHash: context.residueHash,
      });
      return;
    }

    await setPhase('model');
    await publish('progress', { phase: 'model' });
    let content: string;
    let model: string;
    let onInvalidResponse: (reason: string) => Promise<void> = async () => {};
    if (isBuildStubEnabled()) {
      // E2E stub (E2E_STUB_BUILD=1, mirroring E2E_STUB_PARSE): deterministic
      // response generated from the REAL build input, validated below by the
      // SAME strict validator as a model response. No network, no credits.
      content = stubReceiptBudgetBuildContent(context.input);
      model = STUB_BUILD_MODEL;
    } else {
      const tracked = receiptBudgetSyncDeps.createTrackedAIProvider(options);
      let response: Awaited<ReturnType<typeof tracked.getCompletion>>;
      try {
        response = await tracked.getCompletion(
          pgUserId,
          RECEIPT_BUDGET_BUILD_AI_ENDPOINT,
          buildReceiptBudgetBuildMessages(context.input),
          RECEIPT_SYNC_REASONING_LEVEL,
          RECEIPT_SYNC_TEMPERATURE,
          options.correlationId,
          receiptBudgetBuildJsonSchema,
          // The pro call draws the shared AI credit budget: publish the
          // ai-quota meter event so the menu bar updates as the sync spends.
          options.firebaseUid
            ? {
                firebaseUid: options.firebaseUid,
                limitCents: MONTHLY_AI_BUDGET_CENTS,
              }
            : undefined,
        );
      } catch (error) {
        // The tracked provider throws HTTPException 429 when the credit budget
        // (or token backstop) blocks the call: that is the purchase surface,
        // not a transient failure. Everything else is a retryable AI failure
        // (E1) that billed nothing.
        if (error instanceof HTTPException && error.status === 429) {
          await failJob(error.message, 'credits');
        } else {
          console.error(
            `[Receipt Sync] AI call failed for budget ${budgetId}:`,
            error instanceof Error ? error.message : error,
          );
          await failJob(SYNC_FAILED_MESSAGE, null);
        }
        return;
      }
      content = response.content;
      model = response.model;
      // Billed but unusable: record the rejection on the usage row (like the
      // parse worker).
      onInvalidResponse = (reason) =>
        tracked.updateUsageError(
          response.requestId,
          `Build response rejected: ${reason}`,
        );
    }

    await setPhase('finalize');
    await publish('progress', { phase: 'finalize' });
    const validation = validateReceiptBudgetBuildResponse(
      content,
      context.input,
    );
    if (!validation.ok) {
      // Fail RETRYABLY - never degrade (E1).
      await onInvalidResponse(validation.reason);
      console.warn(
        `[Receipt Sync] Response rejected for budget ${budgetId}: ${validation.reason}`,
      );
      await failJob(SYNC_INVALID_RESPONSE_MESSAGE, null);
      return;
    }

    await ruleRepo.storeCachedBuild(
      pgUserId,
      budgetId,
      context.residueHash,
      model,
      validation.value,
    );
    await jobRepo.completeJob(jobId);
    await publish('complete', {
      state: 'ready',
      residueHash: context.residueHash,
    });
  } catch (error) {
    // Any throw - including a failed completion write after a cached build -
    // lands the durable row in a retryable failure; a cached build still
    // outranks it at status time, and a retry converges via the cache with
    // no second AI call (E8). A crashed process cannot reach this catch:
    // that is what the status reaper is for.
    console.error(`[Receipt Sync] Job failed for budget ${budgetId}:`, error);
    await failJob(SYNC_FAILED_MESSAGE, null);
  }
}
