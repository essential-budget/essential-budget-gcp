import { z } from 'zod';
import {
  BuildCadenceSchema,
  BuildAmountBasisSchema,
} from './receipt-budget-build.schema';
import { nameSchema } from '../validation-helpers';

/**
 * Receipt sync job - the wire contract between the AI Sync engine's proposal
 * job (`receipt-budget-sync.service.ts`, slice S4) and the Sync surfaces
 * (trigger button, computing/failed states, and the S7 Build review).
 *
 * Ground rules the payload encodes:
 * - The job is ASYNC (parse-queue pattern): the trigger returns immediately,
 *   progress and completion arrive over SSE (`receipt-sync` events), and the
 *   status GET returns this payload at any time.
 * - Planned amounts are DETERMINISTIC (E6): computed from the last
 *   `RECEIPT_SYNC_AMOUNT_PERIODS` periods of each proposed flow's own
 *   cadence, never proposed by the model. Money is integer cents; proposed
 *   amounts are whole dollars in cents (rounded up).
 * - An AI failure is a RETRYABLE build failure (E1): `state: 'failed'` with
 *   `retryable: true`, never a silently different (degraded) proposal.
 * - A repeat sync with nothing new is free (E8): the residue hash keys a
 *   cached validated build, so `ready` can be served with no AI call.
 */

// --- dials (E6) -------------------------------------------------------------

/** Planned amounts derive from this many trailing periods of the flow's own
 * proposed cadence (E6). */
export const RECEIPT_SYNC_AMOUNT_PERIODS = 3;

/** The apply backdates a created schedule by at most this many events of the
 * flow's OWN proposed cadence (E5). Evidence older than the cap is neither
 * backdated nor attached - the flow still starts going forward. */
export const RECEIPT_SYNC_BACKDATE_EVENTS = 3;

/** An existing flow reads as obsolete only after this many FULL periods of
 * its OWN cadence with no receipt evidence, measured against the budget's
 * NEWEST receipt - never the clock, so a user who stopped scanning is never
 * told everything is obsolete (E9). A yearly bill survives two quiet months;
 * a monthly one does not. Successor of the flat 60-day rule
 * (`RECEIPT_BUILD_OBSOLETE_DAYS`, deterministic engine, retired with it). */
export const RECEIPT_SYNC_OBSOLETE_PERIODS = 2;

// --- job phase --------------------------------------------------------------

/**
 * Where a running job is (SSE progress + status GET):
 * - 'evidence': gathering receipts, rules, and the residue.
 * - 'model': the AI call is in flight (the long pole).
 * - 'finalize': validating the response and storing the result.
 */
export const ReceiptSyncPhaseSchema = z.enum(['evidence', 'model', 'finalize']);
export type ReceiptSyncPhase = z.infer<typeof ReceiptSyncPhaseSchema>;

// --- proposal rows ----------------------------------------------------------

/** A category the build appends to the user's chart. Exactly one of
 * `parentCategoryId` (an existing top-level category) and `parentRef`
 * (another appended top-level category, by `ref`) may be set; both null =
 * a new top-level category. */
export const SyncProposedCategorySchema = z.object({
  /** 1-based position within `newCategories` (rule/flow references use it). */
  ref: z.number().int().positive(),
  name: z.string(),
  parentCategoryId: z.string().nullable(),
  parentRef: z.number().int().positive().nullable(),
});
export type SyncProposedCategory = z.infer<typeof SyncProposedCategorySchema>;

/** Disclosure for one proposed amount: what fed the number (E6). */
export const SyncFlowBasisSchema = z.object({
  /** Receipts that contributed evidence to this flow. */
  receipts: z.number().int().nonnegative(),
  /** 'YYYY-MM-DD' bounds of the flow's evidence; null with no evidence. */
  firstDate: z.string().nullable(),
  lastDate: z.string().nullable(),
  /** Trailing periods of the flow's cadence fully covered by the budget's
   * receipt history (0..RECEIPT_SYNC_AMOUNT_PERIODS). 0 = the evidence span
   * is shorter than one full period: the amount is the observed spend,
   * NEVER scaled up (the short-span over-estimate class E6 retired). */
  coveredPeriods: z.number().int().nonnegative(),
  /** Observed spend per examined period, newest first (integer cents). */
  periodTotalsCents: z.array(z.number().int().nonnegative()),
  /** Total observed spend routed to this flow (integer cents). */
  observedTotalCents: z.number().int().nonnegative(),
});
export type SyncFlowBasis = z.infer<typeof SyncFlowBasisSchema>;

/**
 * What applying this flow will write into the past (S7's backdate/History
 * preview): computed server side with the SAME grid the apply uses
 * (`planScheduleBackdate`, E5/E7), so the review can never promise a
 * different history than the apply writes.
 */
export const SyncFlowHistoryPreviewSchema = z.object({
  /** Past events the created schedule reaches back (0..
   * RECEIPT_SYNC_BACKDATE_EVENTS, E5). */
  backdatedEvents: z.number().int().nonnegative(),
  /** Fully past periods holding receipts: the ones the apply posts and
   * resolves into History (E7). Gap periods stay unresolved. */
  resolvedPeriods: z.number().int().nonnegative(),
});
export type SyncFlowHistoryPreview = z.infer<
  typeof SyncFlowHistoryPreviewSchema
>;

/** One proposed flow. Exactly one of `categoryId` (existing category, either
 * level) and `newCategoryRef` (a `SyncProposedCategory.ref`) is set. */
export const SyncProposedFlowSchema = z.object({
  /** 1-based position within `flows` (rule references use it). */
  ref: z.number().int().positive(),
  name: z.string(),
  categoryId: z.string().nullable(),
  newCategoryRef: z.number().int().positive().nullable(),
  cadence: BuildCadenceSchema,
  amountBasis: BuildAmountBasisSchema,
  /** Proposed amount PER OCCURRENCE of `cadence`: integer cents, whole
   * dollars, rounded up (E6). */
  amountCents: z.number().int().nonnegative(),
  basis: SyncFlowBasisSchema,
  history: SyncFlowHistoryPreviewSchema,
});
export type SyncProposedFlow = z.infer<typeof SyncProposedFlowSchema>;

/** One durable routing verdict the build proposes (E8). Both targets null =
 * "do not budget this" (still recorded on apply, so the item never re-enters
 * the residue). */
export const SyncProposalRuleSchema = z.object({
  kind: z.enum(['merchant', 'product']),
  /** Canonical rule key (merchant key or product canonical). */
  key: z.string(),
  /** Display name for the review UI (as receipts show it). */
  name: z.string(),
  existingFlowId: z.string().nullable(),
  /** A `SyncProposedFlow.ref`. */
  newFlowRef: z.number().int().positive().nullable(),
});
export type SyncProposalRule = z.infer<typeof SyncProposalRuleSchema>;

// --- update mode (S6; E6 + E9) ----------------------------------------------

/**
 * An amount revision for an EXISTING flow (update mode, E6): the flow's
 * planned amount recomputed from the last `RECEIPT_SYNC_AMOUNT_PERIODS`
 * periods of the flow's OWN cadence (derived from its schedule), over the
 * receipt evidence its durable routing rules feed it. Deterministic - no AI
 * involved - and applied through the ordinary flow-update pipeline only
 * after the user confirms.
 */
export const SyncAmountRevisionSchema = z.object({
  flowId: z.string(),
  flowName: z.string(),
  categoryId: z.string(),
  /** The flow's category display name (what the user sees). */
  categoryName: z.string(),
  scheduleId: z.string(),
  /** The flow's own cadence, derived from its schedule shape. */
  cadence: BuildCadenceSchema,
  /** Current amount PER OCCURRENCE of `cadence` (integer cents). */
  currentAmountCents: z.number().int().nonnegative(),
  /** Recomputed amount per occurrence: integer cents, whole dollars,
   * rounded up (E6). */
  proposedAmountCents: z.number().int().nonnegative(),
  basis: SyncFlowBasisSchema,
});
export type SyncAmountRevision = z.infer<typeof SyncAmountRevisionSchema>;

/**
 * An existing flow whose receipts have stopped (update mode, E9): no
 * evidence for at least `RECEIPT_SYNC_OBSOLETE_PERIODS` full periods of the
 * flow's OWN cadence, measured against the budget's newest receipt. The
 * planned amount is suggested for removal; applying deletes the FLOW through
 * the canonical `flowRepo.delete`, which keeps the category and the history
 * rows (SET NULL) but CASCADES the transactions filed with those past events
 * (`fk_tx_active_item`), ending undo on those rows.
 */
export const SyncObsoleteFlowSchema = z.object({
  flowId: z.string(),
  flowName: z.string(),
  categoryId: z.string(),
  /** The flow's category display name (what the user sees). */
  categoryName: z.string(),
  scheduleId: z.string(),
  /** The flow's own cadence, derived from its schedule shape. */
  cadence: BuildCadenceSchema,
  /** Current amount PER OCCURRENCE of `cadence` (integer cents). */
  currentAmountCents: z.number().int().nonnegative(),
  /** 'YYYY-MM-DD' of the newest receipt evidence routed to this flow. */
  lastReceiptDate: z.string(),
  /** Full periods of the flow's cadence with no evidence, counted back from
   * the budget's newest receipt (>= RECEIPT_SYNC_OBSOLETE_PERIODS; capped
   * for display). */
  quietPeriods: z.number().int().nonnegative(),
});
export type SyncObsoleteFlow = z.infer<typeof SyncObsoleteFlowSchema>;

/** Update-mode payload (S6): only changes to EXISTING flows, computed from
 * durable routing state (stored rules + product mappings) - a proposed but
 * unconfirmed build never moves an existing flow's numbers. */
export const SyncUpdateSchema = z.object({
  amountRevisions: z.array(SyncAmountRevisionSchema),
  obsoleteFlows: z.array(SyncObsoleteFlowSchema),
});
export type SyncUpdate = z.infer<typeof SyncUpdateSchema>;

/**
 * The assembled build proposal: the validated model output resolved against
 * the user's real chart, plus deterministic per-flow amounts (E6), plus the
 * update-mode diff for existing flows (S6). An EMPTY proposal (no flows, no
 * rules, empty update) means everything in the receipts is already covered
 * by rules - the budget is caught up.
 */
export const ReceiptSyncProposalSchema = z.object({
  /** Hash of the complete build input this proposal was computed from (E8):
   * the apply echoes it so a stale review can never write. */
  residueHash: z.string(),
  /** Model that produced the cached build; null for the empty (no-AI)
   * proposal. */
  model: z.string().nullable(),
  cur: z.string().length(3),
  newCategories: z.array(SyncProposedCategorySchema),
  flows: z.array(SyncProposedFlowSchema),
  rules: z.array(SyncProposalRuleSchema),
  /** Existing-flow diff (always present; empty arrays on an unbuilt
   * budget). */
  update: SyncUpdateSchema,
});
export type ReceiptSyncProposal = z.infer<typeof ReceiptSyncProposalSchema>;

// --- status -----------------------------------------------------------------

/** What the sync had to work with (status disclosure + empty states). */
export const SyncEvidenceSchema = z.object({
  /** Eligible receipts in the dominant currency (the reports' eligibility). */
  receipts: z.number().int().nonnegative(),
  /** Residue merchants/products awaiting a verdict (E8). */
  residueMerchants: z.number().int().nonnegative(),
  residueProducts: z.number().int().nonnegative(),
});
export type SyncEvidence = z.infer<typeof SyncEvidenceSchema>;

/**
 * The sync status payload (GET):
 * - 'idle': no job running and no current-input result - a sync would call
 *   the model (or there is nothing to sync from: `evidence.receipts` 0).
 * - 'running': a job is in flight (`phase` says where it is).
 * - 'failed': the last job failed; `retryable` is always true (E1), and
 *   `blocked: 'credits'` marks the out-of-credits case (purchase surface).
 * - 'ready': `proposal` is present - served from the residue-hash cache (or
 *   the empty caught-up proposal), with no AI call.
 */
export const ReceiptSyncStatusSchema = z.object({
  state: z.enum(['idle', 'running', 'failed', 'ready']),
  phase: ReceiptSyncPhaseSchema.nullable(),
  evidence: SyncEvidenceSchema.nullable(),
  proposal: ReceiptSyncProposalSchema.nullable(),
  error: z.string().nullable(),
  retryable: z.boolean().nullable(),
  blocked: z.enum(['credits']).nullable(),
  /** Whether the budget has ANY structure (categories or flows). False = a
   * receipts-first container still in its collecting phase; the Create
   * Budget dialog's already-collecting notice reads exactly this. Null only
   * while 'running' (the fast job-row answer skips the structure read). */
  built: z.boolean().nullable(),
});
export type ReceiptSyncStatus = z.infer<typeof ReceiptSyncStatusSchema>;

/** The trigger (POST) response: the job is running (or already was). */
export const TriggerReceiptSyncResponseSchema = z.object({
  state: z.literal('running'),
  /** True when the POST found a job already in flight and joined it. */
  alreadyRunning: z.boolean(),
});
export type TriggerReceiptSyncResponse = z.infer<
  typeof TriggerReceiptSyncResponseSchema
>;

// --- apply (POST .../receipts/sync/apply, slice S5; E5/E7) ------------------

/**
 * The explicit paying-account step: pick an existing account in this budget,
 * or create ONE manual checking account with a starting balance. The account
 * is never inferred. (Inherited from the deterministic apply's D10 contract;
 * the sync apply keeps the exact same step.)
 */
export const ApplyProposalAccountSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('existing'), id: z.uuid() }),
  z.object({
    kind: z.literal('new'),
    nm: nameSchema,
    /** Starting balance: integer cents (negative allowed, like any manual
     * account). */
    balCents: z.number().int(),
  }),
]);
export type ApplyProposalAccount = z.infer<typeof ApplyProposalAccountSchema>;

/** One confirmed proposed flow (checkbox semantics: only confirmed refs are
 * created). `amountCents` is the user-confirmed per-occurrence amount. */
export const ApplySyncFlowSelectionSchema = z.object({
  /** A `SyncProposedFlow.ref` from the reviewed proposal. */
  ref: z.number().int().positive(),
  /** Confirmed amount per occurrence of the flow's cadence: integer cents,
   * greater than zero. */
  amountCents: z.number().int().positive(),
});
export type ApplySyncFlowSelection = z.infer<
  typeof ApplySyncFlowSelectionSchema
>;

/** One confirmed routing verdict, identified by its proposal identity. The
 * targets are NEVER client-sent: the server re-reads them from the cached
 * validated build, so a tampered request cannot re-point a rule. */
export const ApplySyncRuleSelectionSchema = z.object({
  kind: z.enum(['merchant', 'product']),
  /** The `SyncProposalRule.key` (canonical merchant key / product canonical). */
  key: z.string().min(1),
});
export type ApplySyncRuleSelection = z.infer<
  typeof ApplySyncRuleSelectionSchema
>;

/**
 * One confirmed amount revision on an EXISTING flow (update mode, S6/E6).
 * `amountCents` is the user-confirmed per-occurrence amount (editable in the
 * review, like a proposed flow's amount). The server re-verifies the whole
 * chain inside the apply transaction - the schedule must still belong to the
 * flow, the flow to the budget, and the shape must still read as a clean
 * cadence - so a stale review gets a 409, never a silent overwrite.
 */
export const ApplySyncRevisionSelectionSchema = z.object({
  flowId: z.string(),
  scheduleId: z.string(),
  /** Confirmed amount per occurrence of the flow's own cadence: integer
   * cents, greater than zero. */
  amountCents: z.number().int().positive(),
});
export type ApplySyncRevisionSelection = z.infer<
  typeof ApplySyncRevisionSelectionSchema
>;

/** One confirmed obsolete-flow removal (update mode, S6/E9): deletes the
 * FLOW (planned amount) through the canonical `flowRepo.delete`. The category
 * and the history rows stay; the transactions filed with those past events
 * cascade with the flow and undo ends on those rows. Removals are opt-in in
 * the review (never pre-checked). */
export const ApplySyncRemovalSelectionSchema = z.object({
  flowId: z.string(),
  scheduleId: z.string(),
});
export type ApplySyncRemovalSelection = z.infer<
  typeof ApplySyncRemovalSelectionSchema
>;

/**
 * The sync apply request. `residueHash` names the reviewed proposal: the
 * server applies ONLY what the cached validated build for that hash actually
 * proposed (a review whose cache row expired gets 409, never a silently
 * different write; the cached build is required only when flows or rules are
 * confirmed - revisions and removals act on existing structure and are
 * re-verified per row instead, so a caught-up budget's update-only apply
 * needs no cache row). `account` (same explicit paying-account contract as
 * the receipt-first apply) is required whenever any flow is confirmed.
 */
export const ApplyReceiptSyncProposalRequestSchema = z
  .object({
    residueHash: z.string().min(1).max(128),
    account: ApplyProposalAccountSchema.optional(),
    flows: z.array(ApplySyncFlowSelectionSchema).max(100).default([]),
    rules: z.array(ApplySyncRuleSelectionSchema).max(200).default([]),
    revisions: z.array(ApplySyncRevisionSelectionSchema).max(100).default([]),
    removals: z.array(ApplySyncRemovalSelectionSchema).max(100).default([]),
  })
  .refine(
    (r) =>
      r.flows.length > 0 ||
      r.rules.length > 0 ||
      r.revisions.length > 0 ||
      r.removals.length > 0,
    { message: 'Confirm at least one change' },
  );
export type ApplyReceiptSyncProposalRequest = z.infer<
  typeof ApplyReceiptSyncProposalRequestSchema
>;

/** What the History backfill (E7) actually did. */
export const SyncApplyBackfillResultSchema = z.object({
  /** Itemized actuals posted (one transaction per receipt per flow). */
  postedTransactions: z.number().int().nonnegative(),
  /** Fully past periods resolved into History. */
  resolvedPeriods: z.number().int().nonnegative(),
  /** Receipts linked to their period's event. */
  attachedReceipts: z.number().int().nonnegative(),
  /** Evidence receipts older than the backdate cap (E5): not posted, not
   * attached. */
  droppedReceipts: z.number().int().nonnegative(),
});
export type SyncApplyBackfillResult = z.infer<
  typeof SyncApplyBackfillResultSchema
>;

/** What the sync apply did. `skipped` rows are goals already achieved or
 * safely declined, never silent drops: the review UI shows the reasons. */
export const ApplyReceiptSyncProposalResultSchema = z.object({
  /** The paying account used for created flows (absent for rules-only
   * applies). */
  accountId: z.string().optional(),
  accountCreated: z.boolean(),
  createdCategories: z.number().int().nonnegative(),
  reusedCategories: z.number().int().nonnegative(),
  createdFlows: z.number().int().nonnegative(),
  /** Confirmed flows that already existed by name (an earlier apply of this
   * proposal): reused for the backfill instead of duplicated. */
  adoptedFlows: z.number().int().nonnegative(),
  /** Existing flows whose amount was revised (update mode, E6). */
  revisedFlows: z.number().int().nonnegative(),
  /** Existing flows removed as obsolete (update mode, E9). */
  removedFlows: z.number().int().nonnegative(),
  /** Durable routing verdicts written (sync rules + product mappings). */
  rulesWritten: z.number().int().nonnegative(),
  skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
  backfill: SyncApplyBackfillResultSchema,
});
export type ApplyReceiptSyncProposalResult = z.infer<
  typeof ApplyReceiptSyncProposalResultSchema
>;
