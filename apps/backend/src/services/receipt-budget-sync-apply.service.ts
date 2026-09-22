/**
 * Receipt sync proposal APPLY (receipt-based budgeting v2, slice S5;
 * decisions E5/E7/E8) - the confirmed Build review becomes structure AND
 * history. Successor of the deterministic apply, deleted in S8; its generic
 * paying-account and sort-order helpers survive in
 * `receipt-budget-apply.helpers.ts`.
 *
 * What one apply does, in order:
 *
 * 1. RESOLVE the reviewed proposal: the request echoes the residue hash and
 *    the server re-reads the CACHED VALIDATED BUILD for it (migration 127).
 *    Only what that build actually proposed can be applied - targets are
 *    never client-sent, and a review whose cache row expired gets a 409,
 *    never a silently different write.
 *
 * 2. STRUCTURE + RULES, in ONE transaction under the budget FOR UPDATE lock
 *    (edit permission embedded, the legacy apply's TOCTOU pattern):
 *    - the explicit paying account (existing-in-budget verified, or one
 *      manual account created, same-name reused);
 *    - confirmed new categories (same-name expense categories reused, new
 *      parents created before their children, two-level chart preserved);
 *    - confirmed flows at their PROPOSED CADENCE with tracking ON
 *      (`prg`/`rng`), the schedule backdated up to
 *      RECEIPT_SYNC_BACKDATE_EVENTS events when evidence supports it (E5);
 *      a same-name flow from an earlier apply of this proposal is ADOPTED,
 *      never duplicated, so a re-apply (or a crash between the two phases)
 *      completes instead of erroring;
 *    - every confirmed verdict written durably (E8): merchant routes/skips
 *      and product skips as source-'A' sync rules (write-time precedence:
 *      never over a user rule), product routes as source-'A'
 *      product_budget_mappings (skipped when the user mapped the product
 *      since the build).
 *
 * 3. HISTORY BACKFILL (E7), composed through the EXISTING association/
 *    posting engine after the structure commits (the engine owns its own
 *    transactions - the same layered-transaction stance as
 *    `confirmAssociation`, where every intermediate state is consistent and
 *    a re-apply completes idempotently):
 *    - each evidence receipt is ATTACHED to the event of its period
 *      (dominant share; receipts older than the backdated start are neither
 *      posted nor attached, E5);
 *    - itemized actuals post per (receipt, flow) through
 *      `bulkResolveTransactions` with the association engine's deterministic
 *      hash(receiptId, flowId), so re-applies dedup and a later re-confirm
 *      through the association flow reverses cleanly;
 *    - postings are BALANCE-INERT (`skipBalanceImpact`): the account balance
 *      the user just entered (or the bank feed maintains) was measured AFTER
 *      these past purchases happened, so it already owns them - the same
 *      "already reflected elsewhere" rationale as the engine's bank-matched
 *      case. Backfilling months of history must never rewrite a present
 *      balance;
 *    - per-line provenance snapshots persist for each posted transaction
 *      (`receipt_transaction_lines`, the association engine's shape);
 *    - every FULLY PAST period with receipts resolves into History with its
 *      actual spend (the engine auto-resolves at-or-over-budget periods; the
 *      rest resolve explicitly through the same history-builder +
 *      `createHistoryEntry` machinery). Periods without receipts stay
 *      unresolved; the current period stays open.
 *
 * Money is integer cents end to end. pgUserId for ALL DB ops; firebaseUid
 * only rides RepositoryOptions for SSE routing. Standard per-entity SSE
 * events publish after each commit (category/flow creates, the engine's
 * composite, per-resolve history events).
 *
 * Test seam: `receiptSyncApplyDeps` (the deps-holder pattern, D-035) - unit
 * tests stub the transaction boundary, repositories, and engine here instead
 * of mock.module-ing their modules.
 */

import type postgres from 'postgres';
import { EntityHasher, PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import { FlowEventStatus } from '@my-eb-app/shared';
import type {
  ApplyReceiptSyncProposalRequest,
  ApplyReceiptSyncProposalResult,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  BaseRepository,
  type RepositoryOptions,
} from '../repositories/base.repository';
import { sql as defaultSql } from '../db/config';
import { createCategoryRepository } from '../repositories/category.repository';
import { createFlowRepository } from '../repositories/flow.repository';
import { createFlowEventChangeRepository } from '../repositories/flow-event-change.repository';
import { createHistoryRepository } from '../repositories/history.repository';
import { createTransactionRepository } from '../repositories/transaction.repository';
import { createReceiptRepository } from '../repositories/receipt.repository';
import { createReceiptSyncRuleRepository } from '../repositories/receipt-sync-rule.repository';
import { createProductMappingRepository } from '../repositories/product-mapping.repository';
import { createReceiptTransactionLinesRepository } from '../repositories/receipt-transaction-lines.repository';
import { atomicOperations } from './AtomicOperations';
import { ReceiptProposalApplyError } from '../errors/receipt.errors';
import { fetchBudgetStructure } from './receipt-budget.service';
import {
  fetchReportFacts,
  scopeToDominantCurrency,
} from './receipt-reports.service';
import {
  composeRoutingView,
  computeFlowEvidence,
  type EvidenceTargetKey,
  type FlowEvidenceEntry,
} from './receipt-budget-sync.core';
import {
  compositionForEntry,
  dominantAttachTargets,
  planScheduleBackdate,
  scheduleInputForCadence,
  selectBackfillTargets,
  type BackfillEventLite,
  type BackfillMatch,
} from './receipt-budget-apply.core';
import {
  nextSortOrders,
  resolvePayingAccount,
} from './receipt-budget-apply.helpers';
import { loadBudgetFlowEvents } from './receipt/budget-flow-events.loader';
import {
  buildFromBulkEventData,
  type BulkEventData,
} from './history-builder.service';
import { todayDateOnly } from '../utils/date-only';
import type {
  ValidatedBuildFlow,
  ValidatedBuildNewCategory,
  ValidatedBuildRule,
  ValidatedReceiptBudgetBuild,
} from './receipt-budget-build.core';

/** Injectable deps (the deps-holder pattern, D-035): read at CALL time so
 * bun's live-binding rewires still apply and unit tests stub factories
 * directly. NOTE: the paying account is created through the SHARED
 * `resolvePayingAccount` helper, which reads the legacy apply's own deps
 * holder (`receiptBudgetApplyDeps`). */
export const receiptSyncApplyDeps = {
  getSql: (() => defaultSql) as () => postgres.Sql | postgres.TransactionSql,
  withTransaction: BaseRepository.withTransaction.bind(
    BaseRepository,
  ) as typeof BaseRepository.withTransaction,
  createCategoryRepository,
  createFlowRepository,
  createFlowEventChangeRepository,
  createHistoryRepository,
  createTransactionRepository,
  createReceiptRepository,
  createReceiptSyncRuleRepository,
  createProductMappingRepository,
  createReceiptTransactionLinesRepository,
  fetchBudgetStructure: ((...args: Parameters<typeof fetchBudgetStructure>) =>
    fetchBudgetStructure(...args)) as typeof fetchBudgetStructure,
  fetchReportFacts: ((...args: Parameters<typeof fetchReportFacts>) =>
    fetchReportFacts(...args)) as typeof fetchReportFacts,
  loadBudgetFlowEvents: ((...args: Parameters<typeof loadBudgetFlowEvents>) =>
    loadBudgetFlowEvents(...args)) as typeof loadBudgetFlowEvents,
  bulkResolveTransactions: ((
    ...args: Parameters<typeof atomicOperations.bulkResolveTransactions>
  ) =>
    atomicOperations.bulkResolveTransactions(
      ...args,
    )) as typeof atomicOperations.bulkResolveTransactions,
  today: (() => todayDateOnly()) as () => string,
};

export const SYNC_APPLY_EXPIRED_MESSAGE =
  'This review has expired. Run Sync again for a fresh proposal.';
export const SYNC_APPLY_IN_PROGRESS_MESSAGE =
  'This budget is already applying a sync review. Wait a moment and refresh.';

/** A confirmed flow resolved against the cached build. */
export interface ConfirmedFlow {
  proposal: ValidatedBuildFlow;
  amountCents: number;
}

/**
 * Single-flight per budget, per instance (the parse-queue precedent): the
 * structure phase serializes on the budget lock, but the backfill spans the
 * engine's own transactions, so a double-submitted apply could otherwise
 * explicit-resolve the same past period twice (two history rows). A second
 * concurrent apply gets a clean 409 instead.
 */
const appliesInFlight = new Set<string>();

/** @internal test seam. */
export function _resetSyncAppliesForTesting(): void {
  appliesInFlight.clear();
}

/** Apply the confirmed Sync review to the budget. */
export async function applyReceiptSyncProposal(
  pgUserId: string,
  budgetId: string,
  request: ApplyReceiptSyncProposalRequest,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'> = {},
): Promise<ApplyReceiptSyncProposalResult> {
  if (appliesInFlight.has(budgetId)) {
    throw new ReceiptProposalApplyError(SYNC_APPLY_IN_PROGRESS_MESSAGE, 409);
  }
  appliesInFlight.add(budgetId);
  try {
    return await runApply(pgUserId, budgetId, request, options);
  } finally {
    appliesInFlight.delete(budgetId);
  }
}

async function runApply(
  pgUserId: string,
  budgetId: string,
  request: ApplyReceiptSyncProposalRequest,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'>,
): Promise<ApplyReceiptSyncProposalResult> {
  // --- 1. resolve the reviewed proposal against the cached build ------------
  // The cached validated build is required only when build content (flows or
  // rules) is confirmed. Update-mode selections (revisions/removals, S6->S7)
  // act on EXISTING structure and are re-verified per row inside the
  // transaction instead - a caught-up budget's update-only apply has no
  // cache row by design (the zero-residue path never stores one).
  const ruleRepo =
    receiptSyncApplyDeps.createReceiptSyncRuleRepository(options);
  const hasBuildSelections =
    request.flows.length > 0 || request.rules.length > 0;
  let build: ValidatedReceiptBudgetBuild = {
    newCategories: [],
    flows: [],
    rules: [],
  };
  if (hasBuildSelections) {
    const cached = await ruleRepo.getCachedBuild(
      pgUserId,
      budgetId,
      request.residueHash,
    );
    if (!cached) {
      throw new ReceiptProposalApplyError(SYNC_APPLY_EXPIRED_MESSAGE, 409);
    }
    build = cached.result;
  }

  const flowByIndex = new Map(build.flows.map((flow) => [flow.index, flow]));
  const confirmedFlows: ConfirmedFlow[] = request.flows.map((selection) => {
    const proposal = flowByIndex.get(selection.ref);
    if (!proposal) {
      throw new ReceiptProposalApplyError(
        'A confirmed flow is not part of this proposal. Refresh and review again.',
        400,
      );
    }
    return { proposal, amountCents: selection.amountCents };
  });
  if (new Set(request.flows.map((f) => f.ref)).size !== request.flows.length) {
    throw new ReceiptProposalApplyError(
      'A flow was confirmed twice. Refresh and review again.',
      400,
    );
  }

  const ruleByIdentity = new Map(
    build.rules.map((rule) => [
      `${rule.kind}|${rule.key}`,
      rule as ValidatedBuildRule,
    ]),
  );
  const confirmedRules = request.rules.map((selection) => {
    const rule = ruleByIdentity.get(`${selection.kind}|${selection.key}`);
    if (!rule) {
      throw new ReceiptProposalApplyError(
        'A confirmed rule is not part of this proposal. Refresh and review again.',
        400,
      );
    }
    return rule;
  });

  // Coherence: a confirmed rule may only route to a CONFIRMED flow, and a
  // confirmed flow needs at least one confirmed rule feeding it (its history
  // and future routing would otherwise be empty).
  const confirmedRefs = new Set(confirmedFlows.map((f) => f.proposal.index));
  for (const rule of confirmedRules) {
    if (rule.newFlowIndex !== null && !confirmedRefs.has(rule.newFlowIndex)) {
      throw new ReceiptProposalApplyError(
        'A confirmed rule routes to a flow that was not confirmed.',
        400,
      );
    }
  }
  const targetedRefs = new Set(
    confirmedRules
      .map((rule) => rule.newFlowIndex)
      .filter((index): index is number => index !== null),
  );
  for (const flow of confirmedFlows) {
    if (!targetedRefs.has(flow.proposal.index)) {
      throw new ReceiptProposalApplyError(
        'A confirmed flow has no confirmed rule routing receipts to it.',
        400,
      );
    }
  }
  if (confirmedFlows.length > 0 && !request.account) {
    throw new ReceiptProposalApplyError(
      'Choose a paying account before building your budget.',
      400,
    );
  }

  // --- evidence context (reads; the structure re-reads under the lock) -----
  const sqlClient = receiptSyncApplyDeps.getSql();
  const todayIso = receiptSyncApplyDeps.today();
  const [rawFacts, storedRules, mappings] = await Promise.all([
    receiptSyncApplyDeps.fetchReportFacts(pgUserId, budgetId, sqlClient),
    ruleRepo.getRules(pgUserId, budgetId),
    receiptSyncApplyDeps
      .createProductMappingRepository(options)
      .getMappings(pgUserId, budgetId),
  ]);
  const { facts } = scopeToDominantCurrency(rawFacts);
  const mappedProductFlows = new Map(
    mappings.map((mapping) => [mapping.prod, mapping.flowId]),
  );
  // Evidence routes by the CONFIRMED verdicts only (an unconfirmed rule's
  // merchant/product stays unrouted and simply re-enters a later residue).
  const routing = composeRoutingView(storedRules, mappedProductFlows, {
    newCategories: [],
    flows: [],
    rules: confirmedRules,
  });
  const evidence = computeFlowEvidence(facts, routing);

  // --- 2. structure + rules, one transaction under the budget lock ----------
  const structureOutcome = await applyStructureAndRules(
    pgUserId,
    budgetId,
    request,
    build,
    confirmedFlows,
    confirmedRules,
    evidence,
    mappedProductFlows,
    todayIso,
    options,
  );

  // --- 3. history backfill through the association/posting engine -----------
  const backfill = await backfillHistory(
    pgUserId,
    budgetId,
    structureOutcome.flowIdByRef,
    evidence,
    facts,
    todayIso,
    options,
  );

  return { ...structureOutcome.result, backfill };
}

// --- phase 2: structure + rules ---------------------------------------------

interface StructureOutcome {
  result: Omit<ApplyReceiptSyncProposalResult, 'backfill'>;
  /** Confirmed proposal ref -> real flow id (created or adopted). */
  flowIdByRef: Map<number, string>;
}

async function applyStructureAndRules(
  pgUserId: string,
  budgetId: string,
  request: ApplyReceiptSyncProposalRequest,
  build: ValidatedReceiptBudgetBuild,
  confirmedFlows: ConfirmedFlow[],
  confirmedRules: ValidatedBuildRule[],
  evidence: Map<EvidenceTargetKey, FlowEvidenceEntry[]>,
  mappedProductFlows: Map<string, string>,
  todayIso: string,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'>,
): Promise<StructureOutcome> {
  return receiptSyncApplyDeps.withTransaction(async (tx, txOptions) => {
    // Serialize concurrent applies per budget AND re-check edit permission
    // atomically (TOCTOU, the legacy apply's lock).
    const [lock] = await tx<Array<{ id: string }>>`
      SELECT b.id FROM budgets b
      WHERE b.id = ${budgetId}::uuid
        AND EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = b.id
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
      FOR UPDATE OF b
    `;
    if (!lock) {
      throw new ReceiptProposalApplyError(
        'Budget not found or access denied.',
        404,
      );
    }

    const result: Omit<ApplyReceiptSyncProposalResult, 'backfill'> = {
      accountCreated: false,
      createdCategories: 0,
      reusedCategories: 0,
      createdFlows: 0,
      adoptedFlows: 0,
      revisedFlows: 0,
      removedFlows: 0,
      rulesWritten: 0,
      skipped: [],
    };
    const flowIdByRef = new Map<number, string>();

    const structure = await receiptSyncApplyDeps.fetchBudgetStructure(
      pgUserId,
      budgetId,
      tx,
    );
    const sorts = await nextSortOrders(tx, budgetId);
    if (confirmedFlows.length > 0) {
      const paying = await resolvePayingAccount(
        tx,
        txOptions,
        pgUserId,
        budgetId,
        request.account!,
        sorts,
      );
      result.accountId = paying.id;
      result.accountCreated = paying.created;
    }

    const catByName = new Map<string, { id: string; typ: string }>();
    const catById = new Map<
      string,
      { nm: string; typ: string; parentId: string | null }
    >();
    for (const category of structure.categories) {
      const key = category.nm.trim().toLowerCase();
      if (!catByName.has(key)) {
        catByName.set(key, { id: category.id, typ: category.typ });
      }
      catById.set(category.id, {
        nm: category.nm,
        typ: category.typ,
        parentId: category.parentId ?? null,
      });
    }
    const flowByName = new Map<string, string>();
    for (const flow of structure.flows) {
      const key = flow.nm.trim().toLowerCase();
      if (!flowByName.has(key)) flowByName.set(key, flow.id);
    }

    const categoryRepo =
      receiptSyncApplyDeps.createCategoryRepository(txOptions);
    const flowRepo = receiptSyncApplyDeps.createFlowRepository(txOptions);

    // Adoption first: a same-name flow (an earlier apply of this proposal)
    // is reused for the backfill, so its category is not needed again.
    const flowsToCreate: ConfirmedFlow[] = [];
    for (const confirmed of confirmedFlows) {
      const nameKey = confirmed.proposal.name.trim().toLowerCase();
      const existingFlowId = flowByName.get(nameKey);
      if (existingFlowId) {
        flowIdByRef.set(confirmed.proposal.index, existingFlowId);
        result.adoptedFlows += 1;
      } else {
        flowsToCreate.push(confirmed);
      }
    }

    // New categories needed by the flows being created (plus their new
    // parents), parents first so a child can reference its created parent.
    const neededCategoryRefs = collectNeededCategoryRefs(build, flowsToCreate);
    const categoryIdByRef = new Map<number, string>();
    const unusableCategoryRefs = new Map<number, string>(); // ref -> reason

    for (const { ref, proposal } of neededCategoryRefs) {
      const name = proposal.name;
      const key = name.trim().toLowerCase();
      const existing = catByName.get(key);
      if (existing) {
        if (existing.typ !== 'E') {
          unusableCategoryRefs.set(
            ref,
            'An existing category with this name is not an expense.',
          );
          continue;
        }
        categoryIdByRef.set(ref, existing.id);
        result.reusedCategories += 1;
        continue;
      }
      let parentId: string | null = null;
      if (proposal.parentCategoryId !== null) {
        const parent = catById.get(proposal.parentCategoryId);
        if (!parent || parent.parentId !== null) {
          unusableCategoryRefs.set(
            ref,
            'The parent category no longer exists.',
          );
          continue;
        }
        parentId = proposal.parentCategoryId;
      } else if (proposal.parentNewIndex !== null) {
        const createdParent = categoryIdByRef.get(proposal.parentNewIndex);
        if (!createdParent) {
          unusableCategoryRefs.set(
            ref,
            'The parent category could not be created.',
          );
          continue;
        }
        parentId = createdParent;
      }
      const created = await categoryRepo.create(pgUserId, {
        bgt: budgetId,
        typ: 'E',
        nm: name,
        des: 'Created from your receipts.',
        icn: 'cart-outline',
        sort: sorts.nextCategorySort++,
        ...(parentId !== null && { par: parentId }),
      });
      categoryIdByRef.set(ref, created.id);
      catByName.set(key, { id: created.id, typ: 'E' });
      catById.set(created.id, { nm: name, typ: 'E', parentId });
      result.createdCategories += 1;
    }

    // Create the remaining confirmed flows.
    for (const { proposal, amountCents } of flowsToCreate) {
      const name = proposal.name;
      const nameKey = name.trim().toLowerCase();
      let categoryId: string | null = null;
      if (proposal.categoryId !== null) {
        const category = catById.get(proposal.categoryId);
        if (!category || category.typ !== 'E') {
          result.skipped.push({
            name,
            reason: 'Its category no longer exists. Sync again.',
          });
          continue;
        }
        categoryId = proposal.categoryId;
      } else {
        const createdId = categoryIdByRef.get(proposal.newCategoryIndex!);
        if (!createdId) {
          result.skipped.push({
            name,
            reason:
              unusableCategoryRefs.get(proposal.newCategoryIndex!) ??
              'Its category could not be created.',
          });
          continue;
        }
        categoryId = createdId;
      }

      const entries = evidence.get(`new:${proposal.index}`) ?? [];
      const plan = planScheduleBackdate(
        proposal.cadence,
        entries.map((entry) => entry.date),
        todayIso,
      );
      const created = await flowRepo.create(pgUserId, budgetId, {
        nm: name,
        act: result.accountId!,
        cat: categoryId,
        auto: false,
        // Tracking ON (E7): the flow accumulates its receipts over each
        // cadence period and shows spending progress.
        prg: true,
        rng: true,
        sort: sorts.nextFlowSort++,
        sch: [
          scheduleInputForCadence(proposal.cadence, plan.begIso, amountCents),
        ],
      } as Parameters<ReturnType<typeof createFlowRepository>['create']>[2]);
      flowIdByRef.set(proposal.index, (created as { id: string }).id);
      flowByName.set(nameKey, (created as { id: string }).id);
      result.createdFlows += 1;
    }

    // Durable verdicts (E8), inside the same transaction.
    const syncRuleRepo =
      receiptSyncApplyDeps.createReceiptSyncRuleRepository(txOptions);
    const mappingRepo =
      receiptSyncApplyDeps.createProductMappingRepository(txOptions);
    for (const rule of confirmedRules) {
      let targetFlowId: string | null = null;
      if (rule.existingFlowId !== null) {
        targetFlowId = rule.existingFlowId;
      } else if (rule.newFlowIndex !== null) {
        const resolved = flowIdByRef.get(rule.newFlowIndex);
        if (!resolved) {
          // The flow was skipped above; leave the merchant/product open so a
          // later sync re-asks.
          result.skipped.push({
            name: rule.key,
            reason: 'Its flow was not created.',
          });
          continue;
        }
        targetFlowId = resolved;
      }

      if (rule.kind === 'merchant') {
        const written = await syncRuleRepo.upsertAiRule(pgUserId, budgetId, {
          kind: 'M',
          key: rule.key,
          flowId: targetFlowId,
        });
        if (written) result.rulesWritten += 1;
        // null = a user rule already answers this merchant; nothing to do.
      } else if (targetFlowId === null) {
        const written = await syncRuleRepo.upsertAiRule(pgUserId, budgetId, {
          kind: 'P',
          key: rule.key,
          flowId: null,
          taxonomyVer: PRODUCT_TAXONOMY_VERSION,
        });
        if (written) result.rulesWritten += 1;
      } else if (mappedProductFlows.has(rule.key)) {
        // The user mapped this product since the build: their mapping IS the
        // verdict and an accepted-AI write must never overwrite it.
        result.skipped.push({
          name: rule.key,
          reason: 'Already mapped.',
        });
      } else {
        const written = await mappingRepo.upsertMapping(pgUserId, budgetId, {
          prod: rule.key,
          taxonomyVer: PRODUCT_TAXONOMY_VERSION,
          flowId: targetFlowId,
          src: 'A',
        });
        if (written) result.rulesWritten += 1;
      }
    }

    // Update-mode selections (S6 -> S7): confirmed amount revisions and
    // obsolete-flow removals on EXISTING flows, inside the same transaction
    // and budget lock. Each chain is re-verified (and held FOR UPDATE)
    // before it is touched - the review's numbers were computed from durable
    // state, so nothing here consults the cached build.
    for (const selection of request.revisions) {
      await applySyncRevision(
        tx,
        txOptions,
        pgUserId,
        budgetId,
        selection,
        result,
      );
    }
    for (const selection of request.removals) {
      await applySyncRemoval(
        tx,
        txOptions,
        pgUserId,
        budgetId,
        selection,
        result,
      );
    }

    return { result, flowIdByRef };
  }, options);
}

// --- update-mode selections (S6 -> S7): cadence-aware chain verification ----

type Tx = postgres.TransactionSql;

interface SyncChainRow {
  schedule_id: string;
  amount: number | string;
  is_repeating: boolean | null;
  is_weekly: boolean | null;
  interval_every: number | string | null;
  start_date: Date | null;
  has_end: boolean | null;
  end_date: Date | null;
  starting_position: number | string | null;
  flow_id: string;
  flow_name: string;
  sort_order: number | string;
  schedule_count: number | string;
  monthly_dates: number[] | null;
  weekly_days: number[] | null;
}

/**
 * Re-verify the WHOLE chain inside the transaction (successor of the legacy
 * apply's `verifyPlainMonthlyChain`, widened from plain-monthly to any clean
 * cadence): the schedule belongs to the flow, the flow belongs to THIS
 * budget (a flowId from another budget the user can edit must not pass the
 * route's budget check), and the chain still has a shape the update diff
 * could have been computed from - one schedule, repeating, weekly every-1 or
 * a 1/3/12-month interval with at most one monthly date (the S6
 * `scheduleCadence` reading). FOR UPDATE OF i also holds the flow row
 * against a concurrent direct edit until commit. Returns null when the chain
 * no longer exists (the caller decides whether that is a conflict or an
 * idempotent no-op).
 */
async function verifySyncCadenceChain(
  tx: Tx,
  pgUserId: string,
  budgetId: string,
  selection: { flowId: string; scheduleId: string },
): Promise<{
  chain: SyncChainRow;
  monthlyDates: number[];
  weeklyDays: number[];
} | null> {
  const [chain] = await tx<SyncChainRow[]>`
    SELECT s.id AS schedule_id, s.amount, s.is_repeating, s.is_weekly,
           s.interval_every, s.start_date, s.has_end, s.end_date,
           s.starting_position,
           i.id AS flow_id, i.name AS flow_name, i.sort_order,
           (SELECT COUNT(*) FROM schedules s2
             WHERE s2.flow_id = i.id) AS schedule_count,
           (SELECT COALESCE(
               ARRAY_AGG(smd.day_of_month ORDER BY smd.day_of_month), '{}')
             FROM schedule_monthly_dates smd
             WHERE smd.schedule_id = s.id) AS monthly_dates,
           (SELECT COALESCE(
               ARRAY_AGG(sw.day_of_week ORDER BY sw.day_of_week), '{}')
             FROM schedule_weekdays sw
             WHERE sw.schedule_id = s.id) AS weekly_days
    FROM schedules s
    INNER JOIN flows i ON i.id = s.flow_id
    WHERE s.id = ${selection.scheduleId}::uuid
      AND i.id = ${selection.flowId}::uuid
      AND i.budget_id = ${budgetId}::uuid
      AND EXISTS (
        SELECT 1 FROM budget_access ba
        WHERE ba.budget_id = i.budget_id
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
      )
    FOR UPDATE OF i
  `;
  if (!chain) return null;
  const monthlyDates = (chain.monthly_dates ?? []).map(Number);
  const weeklyDays = (chain.weekly_days ?? []).map(Number);
  const every = chain.interval_every == null ? 1 : Number(chain.interval_every);
  const cleanCadence =
    chain.is_repeating === true &&
    Number(chain.schedule_count) === 1 &&
    (chain.is_weekly === true
      ? every === 1
      : monthlyDates.length <= 1 &&
        (every === 1 || every === 3 || every === 12));
  if (!cleanCadence) {
    throw new ReceiptProposalApplyError(
      'A flow in this proposal changed since it was computed. Refresh and review the update again.',
      409,
    );
  }
  return { chain, monthlyDates, weeklyDays };
}

/** Apply one confirmed amount revision (E6) through the canonical flow-update
 * pipeline: the schedule is replaced IN PLACE with only the amount changed
 * (timing preserved, so events and customizations survive), and `sort` rides
 * along so the flows row updates and the version trigger bumps - a
 * concurrent editor holding the old version gets a clean 409 instead of
 * silently overwriting this revision. */
async function applySyncRevision(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  selection: { flowId: string; scheduleId: string; amountCents: number },
  result: Omit<ApplyReceiptSyncProposalResult, 'backfill'>,
): Promise<void> {
  const verified = await verifySyncCadenceChain(
    tx,
    pgUserId,
    budgetId,
    selection,
  );
  if (!verified) {
    throw new ReceiptProposalApplyError(
      'A flow in this proposal no longer exists in this budget. Refresh and review the update again.',
      409,
    );
  }
  const { chain, monthlyDates, weeklyDays } = verified;
  if (Number(chain.amount) === selection.amountCents) {
    // Idempotent re-apply: the amount already matches. No write, no version
    // churn.
    result.skipped.push({
      name: chain.flow_name,
      reason: 'Already up to date.',
    });
    return;
  }
  const flowRepo = receiptSyncApplyDeps.createFlowRepository(txOptions);
  await flowRepo.update(pgUserId, selection.flowId, {
    sort: Number(chain.sort_order),
    sch: [
      {
        id: chain.schedule_id,
        amt: selection.amountCents,
        rep: true,
        weekly: chain.is_weekly === true,
        evy:
          chain.interval_every == null
            ? undefined
            : Number(chain.interval_every),
        beg: chain.start_date ?? undefined,
        hasEnd: chain.has_end === true,
        end: chain.end_date ?? undefined,
        dts: monthlyDates.length > 0 ? monthlyDates : undefined,
        dys: weeklyDays.length > 0 ? weeklyDays : undefined,
        startPos:
          chain.starting_position == null
            ? undefined
            : Number(chain.starting_position),
      },
    ],
  });
  result.revisedFlows += 1;
}

/** Apply one confirmed obsolete-flow removal (E9): the flow goes through the
 * canonical repository delete (RLS embedded, unresolved receipts detached,
 * resolved receipts and history preserved via SET NULL, standard SSE); the
 * CATEGORY stays. What does NOT survive, and what the user-facing copy must
 * therefore say: `fk_tx_active_item` is ON DELETE CASCADE (kept deliberately
 * in migration 071), so the transactions this backfill filed against those
 * past events go with the flow, and undo ends on their history rows
 * ("Cannot undo: The parent flow no longer exists."). A chain that no longer
 * exists is an idempotent no-op (an earlier apply of this review already
 * removed it), surfaced in `skipped` rather than failing the whole apply. */
async function applySyncRemoval(
  tx: Tx,
  txOptions: RepositoryOptions,
  pgUserId: string,
  budgetId: string,
  selection: { flowId: string; scheduleId: string },
  result: Omit<ApplyReceiptSyncProposalResult, 'backfill'>,
): Promise<void> {
  const verified = await verifySyncCadenceChain(
    tx,
    pgUserId,
    budgetId,
    selection,
  );
  if (!verified) {
    result.skipped.push({
      name: 'A removed flow',
      reason: 'Already removed.',
    });
    return;
  }
  const flowRepo = receiptSyncApplyDeps.createFlowRepository(txOptions);
  await flowRepo.delete(pgUserId, budgetId, verified.chain.flow_id);
  result.removedFlows += 1;
}

/**
 * The new-category refs the confirmed flows need - each flow's placement ref
 * plus, for a child of a NEW top-level parent, the parent's ref - ordered
 * parents before children so creation can chain.
 */
export function collectNeededCategoryRefs(
  build: ValidatedReceiptBudgetBuild,
  confirmedFlows: ConfirmedFlow[],
): Array<{ ref: number; proposal: ValidatedBuildNewCategory }> {
  const byIndex = new Map(
    build.newCategories.map((category) => [category.index, category]),
  );
  const needed = new Set<number>();
  for (const flow of confirmedFlows) {
    const index = flow.proposal.newCategoryIndex;
    if (index === null) continue;
    needed.add(index);
    const parentNew = byIndex.get(index)?.parentNewIndex;
    if (parentNew != null) needed.add(parentNew);
  }
  return [...needed]
    .map((ref) => ({ ref, proposal: byIndex.get(ref) }))
    .filter(
      (entry): entry is { ref: number; proposal: ValidatedBuildNewCategory } =>
        entry.proposal !== undefined,
    )
    .sort((a, b) => {
      // Top-level (no new parent) first, then by ref for determinism.
      const aChild = a.proposal.parentNewIndex != null ? 1 : 0;
      const bChild = b.proposal.parentNewIndex != null ? 1 : 0;
      return aChild - bChild || a.ref - b.ref;
    });
}

// --- phase 3: history backfill (E7) -----------------------------------------

async function backfillHistory(
  pgUserId: string,
  budgetId: string,
  flowIdByRef: Map<number, string>,
  evidence: Map<EvidenceTargetKey, FlowEvidenceEntry[]>,
  facts: { receipts: Array<{ id: string; merchantDisplay: string }> },
  todayIso: string,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'>,
): Promise<ApplyReceiptSyncProposalResult['backfill']> {
  const backfill = {
    postedTransactions: 0,
    resolvedPeriods: 0,
    attachedReceipts: 0,
    droppedReceipts: 0,
  };
  if (flowIdByRef.size === 0) return backfill;

  // Fresh events AFTER the structure commit: the calculator generates every
  // occurrence from each schedule's (backdated) start.
  const { events } = await receiptSyncApplyDeps.loadBudgetFlowEvents(
    pgUserId,
    budgetId,
    { forecastMonths: 2 },
    options,
  );

  const allMatches: BackfillMatch[] = [];
  const droppedReceiptIds = new Set<string>();
  for (const [ref, flowId] of flowIdByRef) {
    const entries = evidence.get(`new:${ref}`) ?? [];
    if (entries.length === 0) continue;
    const flowEvents: BackfillEventLite[] = events
      .filter(
        (event) =>
          (event.item as { id?: string } | undefined)?.id === flowId &&
          event.sts === 'S' &&
          !!event.periodStart &&
          !!event.periodEnd,
      )
      .map((event) => ({
        flowId,
        schId: event.schId,
        pos: event.pos,
        dueDateIso: new Date(event.payOn).toISOString().slice(0, 10),
        periodStart: event.periodStart!,
        periodEnd: event.periodEnd!,
      }));
    const targets = selectBackfillTargets(flowEvents, entries, todayIso);
    allMatches.push(...targets.matches);
    for (const dropped of targets.dropped)
      droppedReceiptIds.add(dropped.rcptId);
  }
  backfill.droppedReceipts = droppedReceiptIds.size;
  if (allMatches.length === 0) return backfill;

  const merchantByReceipt = new Map(
    facts.receipts.map((receipt) => [receipt.id, receipt.merchantDisplay]),
  );

  // ATTACH first (annotation link): the resolve step stamps history onto
  // receipts attached at the event, auto-resolves included. Already-linked
  // receipts are skipped by the repository.
  const attachTargets = dominantAttachTargets(allMatches);
  if (attachTargets.length > 0) {
    const receiptRepo = receiptSyncApplyDeps.createReceiptRepository(options);
    const { attached } = await receiptRepo.bulkAttachReceipts(
      pgUserId,
      budgetId,
      attachTargets.map((target) => ({
        receiptId: target.receiptId,
        schId: target.schId,
        pos: target.pos,
      })),
    );
    backfill.attachedReceipts = attached.length;
  }

  // POST the itemized actuals through the engine (its own transaction;
  // deterministic hash dedup makes re-applies no-ops). Balance-inert: see
  // the module header.
  const engineMatches = await Promise.all(
    allMatches.flatMap((match) =>
      match.entries.map(async (entry) => ({
        itemId: match.event.flowId,
        scheduleId: match.event.schId,
        eventPos: match.event.pos,
        eventDueDate: match.event.dueDateIso,
        transaction: {
          amount: entry.cents,
          date: entry.date,
          description: merchantByReceipt.get(entry.rcptId) ?? 'Receipt',
          hash: (
            await EntityHasher.hash({ r: entry.rcptId, i: match.event.flowId })
          ).slice(0, 16),
          source: 'manual',
          receiptId: entry.rcptId,
        },
        matchReason: 'receipt-sync-backfill',
        confidence: 1,
      })),
    ),
  );
  const posted = await receiptSyncApplyDeps.bulkResolveTransactions(
    pgUserId,
    budgetId,
    engineMatches,
    options.correlationId,
    options.firebaseUid,
    { skipBalanceImpact: true, skipResolve: true, balanceSource: 'receipt' },
  );
  backfill.postedTransactions = posted.transactionsAddedCount;

  // PROVENANCE snapshots per posted (receipt, flow) transaction.
  const compositionsByReceipt = new Map<
    string,
    Array<{
      flowId: string;
      schId: string;
      pos: number;
      amountCents: number;
      composition: ReturnType<typeof compositionForEntry>;
    }>
  >();
  for (const match of allMatches) {
    for (const entry of match.entries) {
      const arr = compositionsByReceipt.get(entry.rcptId) ?? [];
      arr.push({
        flowId: match.event.flowId,
        schId: match.event.schId,
        pos: match.event.pos,
        amountCents: entry.cents,
        composition: compositionForEntry(entry),
      });
      compositionsByReceipt.set(entry.rcptId, arr);
    }
  }
  const linesRepo =
    receiptSyncApplyDeps.createReceiptTransactionLinesRepository(options);
  for (const [receiptId, entries] of compositionsByReceipt) {
    await linesRepo.upsertCompositions(pgUserId, budgetId, receiptId, entries);
  }

  // RESOLVE every fully past period with receipts (E7). The engine already
  // auto-resolved the at-or-over-budget ones; resolve the rest explicitly.
  const pastMatches = allMatches.filter((match) => match.isPast);
  if (pastMatches.length > 0) {
    const resolvedAfterPost = await queryResolvedPositions(
      pgUserId,
      budgetId,
      pastMatches,
    );
    for (const match of pastMatches) {
      const key = `${match.event.schId}|${match.event.pos}`;
      if (resolvedAfterPost.has(key)) {
        backfill.resolvedPeriods += 1; // engine auto-resolve
        continue;
      }
      const earliest = match.entries.reduce<string | null>(
        (min, entry) => (min === null || entry.date < min ? entry.date : min),
        null,
      );
      const resolved = await resolveEventToHistory(
        pgUserId,
        budgetId,
        match.event,
        earliest,
        options,
      );
      if (resolved) backfill.resolvedPeriods += 1;
    }
  }
  return backfill;
}

/** Which of the given events are already resolved (schedule positions). */
async function queryResolvedPositions(
  pgUserId: string,
  budgetId: string,
  matches: BackfillMatch[],
): Promise<Set<string>> {
  const sqlClient = receiptSyncApplyDeps.getSql();
  const scheduleIds = matches.map((match) => match.event.schId);
  const positions = matches.map((match) => match.event.pos);
  const rows = await sqlClient<
    Array<{ schedule_id: string; position: number }>
  >`
    SELECT srp.schedule_id, srp.position
    FROM schedule_resolved_positions srp
    INNER JOIN schedules s ON s.id = srp.schedule_id
    INNER JOIN flows i ON i.id = s.flow_id
    INNER JOIN budget_access ba ON ba.budget_id = i.budget_id
    WHERE i.budget_id = ${budgetId}::uuid
      AND ba.shared_with_user_id = ${pgUserId}::uuid
      AND ba.accepted_at IS NOT NULL
      AND (srp.schedule_id, srp.position) IN (
        SELECT unnest(${scheduleIds}::uuid[]), unnest(${positions}::int[])
      )
  `;
  return new Set(rows.map((row) => `${row.schedule_id}|${row.position}`));
}

/**
 * Resolve one posted past-period event into History with its ACTUAL spend -
 * the same data assembly the engine's auto-resolve uses (change record or
 * flow details -> `buildFromBulkEventData` -> `createHistoryEntry`), in one
 * transaction with the standard per-resolve SSE. Balance stays untouched:
 * the event has transactions, so `createHistoryEntry` never applies its
 * no-transaction balance move.
 */
async function resolveEventToHistory(
  pgUserId: string,
  budgetId: string,
  event: BackfillEventLite,
  earliestTransactionDate: string | null,
  options: Pick<RepositoryOptions, 'correlationId' | 'firebaseUid'>,
): Promise<boolean> {
  return receiptSyncApplyDeps.withTransaction(async (_tx, txOptions) => {
    const changeRepo =
      receiptSyncApplyDeps.createFlowEventChangeRepository(txOptions);
    const flowRepo = receiptSyncApplyDeps.createFlowRepository(txOptions);
    const transactionRepo =
      receiptSyncApplyDeps.createTransactionRepository(txOptions);

    const [changes, items, scheduleAmounts, sums] = await Promise.all([
      changeRepo.findChangesWithFullDetailsRaw(
        pgUserId,
        budgetId,
        [event.flowId],
        [event.pos],
      ),
      flowRepo.findByIdsWithFullDetailsRaw(pgUserId, [event.flowId], budgetId),
      flowRepo.findScheduleAmountsByFlowIds(pgUserId, [event.flowId]),
      transactionRepo.getSumsByFlowPositions(
        pgUserId,
        budgetId,
        [event.flowId],
        [event.pos],
      ),
    ]);
    interface ChangeDetailRow {
      id: string;
      schedule_id: string | null;
      position: number;
      name: string | null;
      description: string | null;
      amount: number | string | null;
      flow_name: string;
      flow_description: string | null;
      account_id: string | null;
      category_id: string | null;
      transfer_to_account_id: string | null;
    }
    const change = (changes as unknown as ChangeDetailRow[]).find(
      (c) => c.schedule_id === event.schId && c.position === event.pos,
    );
    const item = items[0];
    if (!change && !item) return false;

    const totalSpent = sums.get(`${event.flowId}|${event.pos}`) ?? 0;
    if (totalSpent === 0) return false; // nothing posted (engine dedup miss)

    let budgetedAmount = scheduleAmounts.get(event.flowId) ?? 0;
    if (change?.amount != null) {
      budgetedAmount = Math.abs(Number(change.amount));
    }

    const eventData: BulkEventData = change
      ? {
          name: change.name,
          flow_name: change.flow_name,
          description: change.description,
          flow_description: change.flow_description,
          account_id: change.account_id,
          category_id: change.category_id,
          transfer_to_account_id: change.transfer_to_account_id,
          amt: change.amount == null ? null : Number(change.amount),
        }
      : {
          name: null,
          flow_name: item!.name,
          description: null,
          flow_description: item!.description,
          account_id: item!.account_id,
          category_id: item!.category_id,
          transfer_to_account_id: item!.transfer_to_account_id,
          amt: budgetedAmount,
        };

    const flowEventData = buildFromBulkEventData(
      event.flowId,
      event.schId,
      event.pos,
      event.dueDateIso,
      budgetedAmount,
      totalSpent,
      eventData,
      change?.id ?? null,
      earliestTransactionDate,
    );

    const historyRepo = receiptSyncApplyDeps.createHistoryRepository(txOptions);
    await historyRepo.createHistoryEntry(
      pgUserId,
      budgetId,
      flowEventData,
      FlowEventStatus.Resolved,
    );
    return true;
  }, options);
}
