/**
 * Receipt -> event association orchestrator (slices 3a + 3b, plan D1-D4).
 *
 * `computeProposedAssociation` (3a) reads a receipt's data under RLS and hands it
 * to the pure `buildProposedAssociation` builder - a READ-only preview that
 * commits nothing.
 *
 * `confirmAssociation` (3b) is the COMMIT: it rebuilds the proposal server-side
 * (so a client can never inject an amount or an event it has no access to),
 * validates it (D4: every real product line mapped; every bucket has a chosen
 * event), turns tracking ON for every involved Flow (D4), and posts one
 * transaction per Flow toward its chosen event through the shared
 * accumulate-then-resolve engine. Re-confirming reverses the prior postings then
 * reposts (idempotent via the existing hash + receipt_id).
 *
 * Balance (slice 3c / D8): a confirmed posting MOVES the bank balance like a
 * manual transaction, EXCEPT when the receipt is matched to an existing bank
 * transaction (`txHash` / matched_transaction_hash) - then the Plaid feed already
 * moved that balance, so the post stays balance-inert (annotation only). The guard
 * is server-side (the client cannot override it). Each posted row RECORDS whether
 * its balance moved in its own `balance_applied` flag at apply time (migration
 * 097), and the reversal (`reverseReceiptPostings`) reads that per-row flag - not
 * the receipt's mutable matched_transaction_hash - so apply and reverse can never
 * diverge across a resolve/undo or attach/detach round trip: a re-confirm reverses
 * then reapplies the balance with no double-count, and no later receipt-column
 * change can strand a moved balance or phantom-reverse an inert one. The attach-
 * side exclusivity guard (a receipt is cash XOR bank-matched, across all history
 * states) remains, now purely as the no-double-count business rule.
 *
 * Provenance (slice 3d / Q-b'): after posting, the confirm snapshots each posted
 * transaction's per-line composition (its product lines + the synthetic
 * "Receipt taxes/fees" line) into `receipt_transaction_lines`, keyed by
 * (budget, receipt, flow). That key is 1:1 with each posting and decoupled from
 * the transaction's in_history lifecycle, so the record survives the event
 * resolving to history AND an undo, answering durably "which products composed
 * this event's spend". The receipt reversal drops the rows for the flows it
 * un-posts; a full receipt delete cascades them.
 *
 * I/O is isolated behind injectable `deps` seams (default = the real repositories
 * + the canonical `loadBudgetFlowEvents` helper + the real reverse/track/post
 * commit): the orchestration logic is unit-tested with injected fakes, the thin
 * default fetchers by the route test, and the real commit by integration tests.
 * The grouping / event-selection / allocation / validation lives in the pure
 * `receipt-association.core` builders, exhaustively unit-tested.
 *
 * pgUserId is used for ALL DB ops; RepositoryOptions only carries firebaseUid (SSE)
 * + correlationId + an injectable sql client.
 */

import { BaseRepository } from '../../repositories/base.repository';
import type { RepositoryOptions } from '../../repositories/base.repository';
import { createReceiptRepository } from '../../repositories/receipt.repository';
import { createProductMappingRepository } from '../../repositories/product-mapping.repository';
import { createReceiptTransactionLinesRepository } from '../../repositories/receipt-transaction-lines.repository';
import { createTransactionRepository } from '../../repositories/transaction.repository';
import { atomicOperations } from '../AtomicOperations';
import {
  reverseReceiptPostings,
  queueVacatedEventsComposite,
} from '../receipt-posting-reversal';
import { EntityHasher } from '@my-eb-app/shared';
import {
  buildProposedAssociation,
  buildCommitPlan,
  toCommitEventOverrides,
  type BuildProposalInput,
  type ProposalEvent,
  type ProposalFlow,
  type CommitMatch,
  type CommitLineComposition,
} from './receipt-association.core';
import {
  loadBudgetFlowEvents,
  type BudgetFlowEvents,
} from './budget-flow-events.loader';
import type {
  AssociationEventChoice,
  ProposedAssociation,
  ConfirmAssociationResponse,
  ConfirmRejectReason,
  Receipt,
  ReceiptLineItem,
  ProductFlowMapping,
  SetProductMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';

/** Receipts are dated at/before today; a short horizon plus the calculator's
 * from-schedule-start backfill always covers the receipt's period. */
const FORECAST_MONTHS = 2;

export interface ComputeProposalOpts {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  /**
   * PREVIEW-ONLY: the page edit mode's un-saved mapping picks, overlaid on the
   * persisted rules when computing the proposal so the client can preview what
   * its drafts would produce. The confirm commit strips these defensively - a
   * commit is always computed from what is actually persisted.
   */
  draftRules?: SetProductMapping[];
}

/** I/O seam for the proposal read: the real implementations read the DB; tests
 * inject fakes. Shared by the proposal preview AND the confirm commit. */
export interface ProposalDeps {
  loadReceipt: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<Receipt | null>;
  loadLines: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<ReceiptLineItem[]>;
  resolveMappings: (
    opts: ComputeProposalOpts,
    canonicals: string[],
    repoOptions?: RepositoryOptions,
  ) => Promise<ProductFlowMapping[]>;
  loadEvents: (
    pgUserId: string,
    budgetId: string,
    opts: { forecastMonths: number },
    repoOptions?: RepositoryOptions,
  ) => Promise<BudgetFlowEvents>;
  /** Whether this receipt already has posted transactions (its split was confirmed
   * and not since reversed) - drives the UI's settled "Added to budget" state. */
  hasPostings: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<boolean>;
  /** The Flow ids of this receipt's postings RESOLVED into History. History
   * is immutable, so a non-empty list locks the split (UI, with a per-card
   * badge naming the filed Flows) and rejects a confirm (server) until the
   * resolved event(s) are undone. Read off the transactions table (durable),
   * never the TTL'd transaction_hashes registry. */
  resolvedPostingFlowIds: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<string[]>;
}

const DEFAULT_DEPS: ProposalDeps = {
  loadReceipt: (o, ro) =>
    createReceiptRepository(ro).findById(o.pgUserId, o.budgetId, o.receiptId),
  loadLines: (o, ro) =>
    createReceiptRepository(ro).getLineItems(
      o.pgUserId,
      o.budgetId,
      o.receiptId,
    ),
  resolveMappings: (o, canonicals, ro) =>
    createProductMappingRepository(ro).resolveForCanonicals(
      o.pgUserId,
      o.budgetId,
      canonicals,
    ),
  loadEvents: loadBudgetFlowEvents,
  hasPostings: (o, ro) =>
    createReceiptTransactionLinesRepository(ro).hasForReceipt(
      o.pgUserId,
      o.budgetId,
      o.receiptId,
    ),
  // The repository method keeps its DB-mirroring item name until the DB rename
  // slice; the ids it returns are the budget parent (Flow) ids.
  resolvedPostingFlowIds: (o, ro) =>
    createTransactionRepository(ro).resolvedReceiptPostingFlowIds(
      o.pgUserId,
      o.budgetId,
      o.receiptId,
    ),
};

/**
 * Overlay preview-only draft picks on the persisted rules, one rule per
 * canonical (a draft re-points an existing rule or adds a new one). A draft
 * whose target Flow is not in the budget needs no filtering here: the pure
 * builder already treats such a rule as unmapped. Mappings and drafts both
 * carry `flowId` (the legacy `itemId` window closed in slice 5.1).
 */
function overlayDraftRules(
  mappings: ProductFlowMapping[],
  draftRules: SetProductMapping[] | undefined,
): BuildProposalInput['rules'] {
  const rules = mappings.map((m) => ({
    prod: m.prod,
    taxonomyVer: m.taxonomyVer,
    flowId: m.flowId,
  }));
  if (!draftRules?.length) return rules;
  const byKey = new Map(rules.map((r) => [`${r.taxonomyVer}|${r.prod}`, r]));
  for (const d of draftRules) {
    const taxonomyVer = d.taxonomyVer ?? PRODUCT_TAXONOMY_VERSION;
    const existing = byKey.get(`${taxonomyVer}|${d.prod}`);
    if (existing) {
      existing.flowId = d.flowId;
    } else {
      const added = {
        prod: d.prod,
        taxonomyVer,
        flowId: d.flowId,
      };
      rules.push(added);
      byKey.set(`${taxonomyVer}|${d.prod}`, added);
    }
  }
  return rules;
}

/** The pure builder's input plus the header values the commit also needs. */
interface LoadedProposal {
  input: BuildProposalInput;
  receiptDateIso: string | null;
  description: string;
  /** D8: true when the receipt is matched to an existing bank transaction, so the
   * confirm posts balance-inert (the feed owns that balance). */
  bankMatched: boolean;
}

/**
 * Fetch a receipt's data under RLS and shape it into the pure builder's input,
 * or null when the receipt is not accessible to this user (RLS returns no row).
 * Shared by the proposal preview and the confirm commit so the two never drift.
 */
async function loadProposalInput(
  opts: ComputeProposalOpts,
  deps: ProposalDeps,
  repoOptions?: RepositoryOptions,
): Promise<LoadedProposal | null> {
  const receipt = await deps.loadReceipt(opts, repoOptions);
  if (!receipt) return null;

  const lineItems = await deps.loadLines(opts, repoOptions);

  // Resolve remembered rules only for the real product canonicals (discounts and
  // non-product lines never map; their value reconciles via the D2 pool, Q-a).
  const canonicals = [
    ...new Set(
      lineItems.filter((l) => !l.disc && !!l.prod).map((l) => l.prod as string),
    ),
  ];
  const mappings = await deps.resolveMappings(opts, canonicals, repoOptions);

  const { flows, events } = await deps.loadEvents(
    opts.pgUserId,
    opts.budgetId,
    { forecastMonths: FORECAST_MONTHS },
    repoOptions,
  );

  // receipt.dt is normalized to noon UTC by the repository, so the date part is
  // stable across timezones (never near a midnight boundary) - matches the posting
  // engine's text read of receipt_date.
  const receiptDateIso = receipt.dt
    ? receipt.dt.toISOString().slice(0, 10)
    : null;

  const input: BuildProposalInput = {
    receiptId: opts.receiptId,
    receiptDateIso,
    totals: {
      sub: receipt.sub ?? null,
      tax: receipt.tax ?? null,
      tip: receipt.tip ?? null,
      tot: receipt.tot ?? null,
    },
    lines: lineItems.map((l) => ({
      id: l.id,
      ...(l.prod && { prod: l.prod }),
      taxonomyVer: l.taxonomyVer,
      tot: l.tot,
      disc: l.disc,
      ...(l.nm && { nm: l.nm }),
    })),
    rules: overlayDraftRules(mappings, opts.draftRules),
    flows: flows.map(
      (f): ProposalFlow => ({ id: f.id, nm: f.nm, trk: f.trk ?? undefined }),
    ),
    events: events as ProposalEvent[],
  };

  return {
    input,
    receiptDateIso,
    description: receipt.mer ?? 'Receipt',
    // D8: txHash is present only when matched_transaction_hash is set.
    bankMatched: !!receipt.txHash,
  };
}

/**
 * Build the proposed-association preview for one receipt, or null when the receipt
 * does not exist / is not accessible to this user. The route maps null -> 404.
 */
export async function computeProposedAssociation(
  opts: ComputeProposalOpts,
  repoOptions?: RepositoryOptions,
  deps: ProposalDeps = DEFAULT_DEPS,
): Promise<ProposedAssociation | null> {
  const loaded = await loadProposalInput(opts, deps, repoOptions);
  if (!loaded) return null;
  // The builder is a pure preview (associated:false); the DB knows whether this
  // receipt's split has already posted / been filed, so stamp the real values.
  const [associated, resolvedFlowIds] = await Promise.all([
    deps.hasPostings(opts, repoOptions),
    deps.resolvedPostingFlowIds(opts, repoOptions),
  ]);
  const built = buildProposedAssociation(loaded.input);
  return {
    ...built,
    associated,
    resolvedPostings: resolvedFlowIds.length > 0,
    resolvedFlowIds,
    // History is immutable: a receipt with resolved postings cannot be
    // re-confirmed (the server rejects it too), no matter how complete the
    // mapping is. Undo the resolved event(s) first.
    canConfirm: built.canConfirm && resolvedFlowIds.length === 0,
  };
}

// ---------------------------------------------------------------------------
// Confirm (commit) - slice 3b.
// ---------------------------------------------------------------------------

export interface ConfirmAssociationOpts extends ComputeProposalOpts {
  /**
   * Per-bucket event re-targets (D3) in their wire shape (`flowId` per
   * choice); omit to accept each bucket's default.
   */
  overrides?: AssociationEventChoice[];
}

/** The discriminated outcome the route maps to HTTP (null -> 404). */
export type ConfirmAssociationResult =
  | { status: 'ok'; response: ConfirmAssociationResponse }
  | { status: 'rejected'; reason: ConfirmRejectReason };

interface CommitArgs {
  pgUserId: string;
  budgetId: string;
  receiptId: string;
  matches: CommitMatch[];
  flowsToTrack: string[];
  /** Slice 3d (Q-b'): per-line composition to snapshot for each posted transaction. */
  compositions: CommitLineComposition[];
  receiptDateIso: string;
  description: string;
  /** D8: skip the bank-balance impact when the receipt is bank-matched. */
  bankMatched: boolean;
}

/** I/O seam for the confirm commit (real reverse + track + engine post). */
export interface ConfirmDeps {
  loadInput: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<LoadedProposal | null>;
  /** Resolved-postings gate: History is immutable, so a receipt with postings
   * filed to History rejects the confirm ('resolved-postings') until they are
   * undone. Durable check on the transactions table, not the TTL'd registry. */
  hasResolvedPostings: (
    opts: ComputeProposalOpts,
    repoOptions?: RepositoryOptions,
  ) => Promise<boolean>;
  commit: (
    args: CommitArgs,
    repoOptions?: RepositoryOptions,
  ) => Promise<{ posted: number; resolved: number }>;
}

/**
 * The real commit: reverse any prior postings for this receipt AND turn tracking
 * ON for the involved Flows in ONE transaction (a clean re-confirm baseline),
 * then post the allocated per-event transactions through the shared engine.
 *
 * Balance (D8): the engine applies the bank-balance impact unless the receipt is
 * bank-matched (`args.bankMatched` -> `skipBalanceImpact`), in which case the post
 * is balance-inert (the feed owns that balance) and each row is stamped
 * balance_applied=false. The reverse phase (`reverseReceiptPostings`) reads that
 * per-row flag, so a re-confirm reverses then reapplies with no double-count. The two phases run in
 * separate transactions, but every intermediate is a consistent state: a first
 * confirm's reverse is a no-op (atomic apply in phase 2), and a re-confirm that
 * fails after phase 1 leaves the receipt fully UNPOSTED with its balance reversed
 * (equivalent to "never confirmed"), never a partial balance.
 */
async function defaultCommit(
  args: CommitArgs,
  repoOptions?: RepositoryOptions,
): Promise<{ posted: number; resolved: number }> {
  const { pgUserId, budgetId, receiptId, matches, flowsToTrack } = args;
  const correlationId = repoOptions?.correlationId;
  const firebaseUid = repoOptions?.firebaseUid;

  // Phase 1: reverse prior postings (idempotent re-confirm) + enable tracking on
  // every involved Flow (D4a). Re-targeting an event changes (schedule, position)
  // but not the deterministic hash(receiptId, flowId), so reverse-first is what
  // lets a re-confirm move the transaction instead of colliding on the old hash.
  await BaseRepository.withTransaction(
    async (tx, txOptions) => {
      // Slice 7b-3 / D9: pass this transaction's SSE context so a re-confirm that
      // moves a Flow's spend to a DIFFERENT account broadcasts the VACATED
      // account's restored balance (phase 2's composite only carries the accounts
      // it re-posts to). Own-action only; queued into this transaction.
      const reversal = await reverseReceiptPostings({
        pgUserId,
        budgetId,
        receiptId,
        sql: tx,
        firebaseUid: txOptions.firebaseUid,
        correlationId: txOptions.correlationId,
        eventQueue: txOptions.eventQueue,
      });

      // VACATED events: tuples the reversal emptied that this commit does NOT
      // re-post (a product moved to a different Flow, or an event re-target).
      // Phase 2's composite only refreshes the events it posts to, so without
      // this the old Flow's event keeps showing the deleted transaction on
      // every connected client until a full refetch.
      const reposted = new Set(matches.map((m) => `${m.flowId}|${m.pos}`));
      await queueVacatedEventsComposite({
        pgUserId,
        budgetId,
        receiptId,
        sql: tx,
        firebaseUid: txOptions.firebaseUid,
        correlationId: txOptions.correlationId,
        eventQueue: txOptions.eventQueue,
        vacated: reversal.reversedEvents.filter(
          (e) => !reposted.has(`${e.flowId}|${e.position}`),
        ),
      });

      if (flowsToTrack.length > 0) {
        // RLS-atomic: only flips Flows in this budget the user can edit; the
        // track-already-on rows are no-ops via the `= false` guard.
        await tx`
          UPDATE flows i
          SET track_actuals = true, version = i.version + 1, updated_at = now()
          WHERE i.id = ANY(${flowsToTrack}::uuid[])
            AND i.budget_id = ${budgetId}::uuid
            AND i.track_actuals = false
            AND EXISTS (
              SELECT 1 FROM budget_access ba
              WHERE ba.budget_id = i.budget_id
                AND ba.shared_with_user_id = ${pgUserId}::uuid
                AND ba.accepted_at IS NOT NULL
                AND ba.permission IN ('edit', 'owner')
            )
        `;
      }
    },
    { correlationId, firebaseUid },
  );

  // Phase 2: post the allocated per-event transactions. Each carries the
  // deterministic hash + receipt_id so reversal/idempotency can find them.
  // The engine keeps its legacy `itemId` input key (and the hash keeps its
  // `i` field NAME and Flow-id VALUE - the hash bytes must never change).
  const engineMatches = await Promise.all(
    matches.map(async (m) => ({
      itemId: m.flowId,
      scheduleId: m.schId,
      eventPos: m.pos,
      eventDueDate: m.dueDate,
      isTracking: true,
      transaction: {
        amount: m.amountCents,
        date: args.receiptDateIso,
        description: args.description,
        hash: (await EntityHasher.hash({ r: receiptId, i: m.flowId })).slice(
          0,
          16,
        ),
        source: 'manual',
        receiptId,
      },
      matchReason: 'receipt-itemized',
      confidence: 1,
    })),
  );
  const result = await atomicOperations.bulkResolveTransactions(
    pgUserId,
    budgetId,
    engineMatches,
    correlationId,
    firebaseUid,
    // D8: move the bank balance like a manual transaction, unless the receipt is
    // bank-matched (the feed already moved it -> balance-inert annotation).
    // Slice 7b / D9: tag the balance-change signal as 'receipt' so the mobile
    // balance toast can attribute it (only fires when balance actually moves, so
    // a bank-matched confirm emits no balance change and shows no toast).
    { skipBalanceImpact: args.bankMatched, balanceSource: 'receipt' },
  );

  // Phase 3 (slice 3d / Q-b'): snapshot the per-line composition for each posted
  // transaction, keyed by (budget, receipt, flow) so it survives the event
  // resolving to history and an undo. The upsert overwrites a re-confirm's prior
  // snapshot in place; phase 1's reverse already dropped the rows for any flow it
  // un-posted. This is provenance, not money: it runs after the balance-bearing
  // post so a posted transaction is never missing because of a snapshot failure
  // (the reverse-then-repost guarantees money correctness on its own).
  await createReceiptTransactionLinesRepository({
    correlationId,
    firebaseUid,
  }).upsertCompositions(
    pgUserId,
    budgetId,
    receiptId,
    args.compositions.map((c) => ({
      flowId: c.flowId,
      schId: c.schId,
      pos: c.pos,
      amountCents: c.amountCents,
      composition: {
        lines: c.productLines.map((l) => ({
          lineId: l.lineId,
          ...(l.nm !== undefined && { nm: l.nm }),
          ...(l.prod !== undefined && { prod: l.prod }),
          amt: l.amtCents,
        })),
        fee: { label: c.fee.label, amt: c.fee.amtCents },
        prodSub: c.prodSubtotalCents,
      },
    })),
  );

  return {
    posted: result.transactionsAddedCount,
    resolved: result.resolvedCount,
  };
}

const DEFAULT_CONFIRM_DEPS: ConfirmDeps = {
  loadInput: (opts, repoOptions) =>
    loadProposalInput(opts, DEFAULT_DEPS, repoOptions),
  hasResolvedPostings: async (opts, repoOptions) =>
    (await DEFAULT_DEPS.resolvedPostingFlowIds(opts, repoOptions)).length > 0,
  commit: defaultCommit,
};

/**
 * Confirm a receipt's proposed association: post the split into event
 * transactions. Returns null when the receipt is not accessible (-> 404), a
 * `rejected` result when D4 is not satisfied (-> 400), or `ok` with what posted.
 * A receipt that maps to nothing is a no-op success (posted 0).
 */
export async function confirmAssociation(
  opts: ConfirmAssociationOpts,
  repoOptions?: RepositoryOptions,
  deps: Partial<ConfirmDeps> = {},
): Promise<ConfirmAssociationResult | null> {
  const d = { ...DEFAULT_CONFIRM_DEPS, ...deps };
  // A commit is ALWAYS computed from persisted rules: drop any preview-only
  // draft rules a caller might have left on the opts.
  const loaded = await d.loadInput(
    { ...opts, draftRules: undefined },
    repoOptions,
  );
  if (!loaded) return null;
  // Wire choices target a bucket by `flowId`.
  const overrides = toCommitEventOverrides(opts.overrides ?? []);

  // History is immutable: once any of this receipt's postings resolve into
  // History, the reversal can no longer move them, so a re-confirm would leave
  // the resolved actual in place AND post the receipt again (double count).
  // The user undoes the resolved event(s) first; the UI mirrors this lock via
  // the proposal's `resolvedPostings` flag.
  if (await d.hasResolvedPostings(opts, repoOptions)) {
    return { status: 'rejected', reason: 'resolved-postings' };
  }

  const plan = buildCommitPlan(loaded.input, overrides);
  if (!plan.valid) {
    // 'empty' (nothing maps to a Flow) is a benign no-op, not a user-facing
    // error; the UI never offers Confirm for it. 'unmapped'/'missing-event'
    // block the confirm and surface a reason.
    if (plan.reason === 'empty') {
      return {
        status: 'ok',
        response: {
          posted: 0,
          resolved: 0,
          flowsTracked: [],
        },
      };
    }
    return { status: 'rejected', reason: plan.reason as ConfirmRejectReason };
  }

  const { posted, resolved } = await d.commit(
    {
      pgUserId: opts.pgUserId,
      budgetId: opts.budgetId,
      receiptId: opts.receiptId,
      matches: plan.matches,
      flowsToTrack: plan.flowsToTrack,
      compositions: plan.compositions, // slice 3d (Q-b')
      // valid plan => every bucket resolved an event => a receipt date exists.
      receiptDateIso: loaded.receiptDateIso as string,
      description: loaded.description,
      bankMatched: loaded.bankMatched, // D8 guard, enforced server-side
    },
    repoOptions,
  );

  return {
    status: 'ok',
    response: {
      posted,
      resolved,
      flowsTracked: plan.flowsToTrack,
    },
  };
}
