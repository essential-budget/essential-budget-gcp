import { z } from 'zod';
import { RECEIPT_DEPARTMENTS } from '../../constants/product-departments';
import { nameSchema } from '../validation-helpers';

/**
 * Receipt budget proposal (receipt-first workflow, plan 2026-08-06) - the
 * contract between the deterministic proposal engine
 * (`receipt-budget.compute.ts` / `receipt-budget.service.ts`) and the
 * receipt-first surfaces (the Receipts journey card, Setup's build card, and
 * the Build review flow).
 *
 * Ground rules the payload encodes:
 * - Deterministic, no AI (D9): amounts aggregate eligible receipts at the
 *   department level (the fixed taxonomy rollup), never per product.
 * - Money is integer cents; proposed amounts are whole dollars in cents
 *   (rounded UP, D9).
 * - Every proposed amount carries its basis (receipts, span, method) so the
 *   UI can disclose it ("from 23 receipts across 6 weeks").
 * - One state field drives every surface: 'collecting' (progress toward the
 *   unlock), 'ready' (initial build proposals), 'built' (update diff against
 *   the budget's existing structure).
 */

// --- unlock thresholds (D8 dials - the ONE place these numbers live) --------

/** The initial build unlocks once receipts span at least this many days. */
export const RECEIPT_BUILD_MIN_SPAN_DAYS = 14;
/** ...and at least this many eligible receipts exist. */
export const RECEIPT_BUILD_MIN_RECEIPTS = 10;
/** ...and at least this many departments are proposable. */
export const RECEIPT_BUILD_MIN_DEPARTMENTS = 2;
/** A department is proposable with at least this many receipts. */
export const RECEIPT_BUILD_DEPT_MIN_RECEIPTS = 4;

// --- shapes -----------------------------------------------------------------

/** How a proposed amount was computed (D9). */
export const ProposalAmountMethodSchema = z.enum(['early', 'median']);
export type ProposalAmountMethod = z.infer<typeof ProposalAmountMethodSchema>;

/** Disclosure for one proposed amount: what fed the number. */
export const ProposalBasisSchema = z.object({
  /** Eligible receipts that contributed spend to this department. */
  receipts: z.number().int(),
  /** The receipt window the amount was computed over. */
  firstDate: z.string(), // 'YYYY-MM-DD'
  lastDate: z.string(), // 'YYYY-MM-DD'
  /** Inclusive days between firstDate and lastDate. */
  spanDays: z.number().int(),
  /**
   * 'early': observed daily rate scaled to a month (< 2 full calendar
   * months of history) - an early estimate. 'median': median of monthly
   * totals over the full calendar months observed.
   */
  method: ProposalAmountMethodSchema,
  /** Full calendar months the median drew from (0 for 'early'). */
  months: z.number().int(),
});
export type ProposalBasis = z.infer<typeof ProposalBasisSchema>;

/** One proposed budget category (a proposable department, D8/D9). */
export const ProposedCategorySchema = z.object({
  /** Department id (RECEIPT_DEPARTMENTS). */
  dept: z.string(),
  /** Department display label - the proposed category name. */
  name: z.string(),
  /** Proposed monthly amount: integer cents, whole dollars, rounded up. */
  amountCents: z.number().int().nonnegative(),
  /** Total observed spend allocated to this department (integer cents). */
  observedTotalCents: z.number().int().nonnegative(),
  basis: ProposalBasisSchema,
});
export type ProposedCategory = z.infer<typeof ProposedCategorySchema>;

/**
 * Update mode (D10): a proposed amount revision for a category the budget
 * already has. Only cleanly matched structures qualify (one flow with one
 * monthly repeating schedule); the revision applies through the existing
 * flow-update pipeline.
 */
export const ProposalAmountRevisionSchema = z.object({
  dept: z.string(),
  /** The existing category's display name (what the user sees). */
  categoryName: z.string(),
  categoryId: z.string(),
  flowId: z.string(),
  flowName: z.string(),
  scheduleId: z.string(),
  /** The flow's current monthly amount (integer cents). */
  currentAmountCents: z.number().int().nonnegative(),
  /** The newly computed D9 amount (integer cents, whole dollars). */
  proposedAmountCents: z.number().int().nonnegative(),
  basis: ProposalBasisSchema,
});
export type ProposalAmountRevision = z.infer<
  typeof ProposalAmountRevisionSchema
>;

/** Update mode payload: only changes, never a rebuild (D10). */
export const ProposalUpdateSchema = z.object({
  /** Proposable departments with no matching category (or a matching
   * expense category with no flows yet - the apply reuses it). */
  newCategories: z.array(ProposedCategorySchema),
  /** Amount changes for cleanly matched existing categories. */
  amountRevisions: z.array(ProposalAmountRevisionSchema),
});
export type ProposalUpdate = z.infer<typeof ProposalUpdateSchema>;

/** Progress toward the unlock, shown by the collecting journey card (D7). */
export const BuildProgressSchema = z.object({
  /** Eligible receipts observed. */
  receipts: z.number().int(),
  /** Inclusive days the receipts span (0 with no receipts). */
  spanDays: z.number().int(),
  /** Departments currently proposable (>= the per-department floor). */
  proposableDepartments: z.number().int(),
});
export type BuildProgress = z.infer<typeof BuildProgressSchema>;

/**
 * The proposal read payload:
 * - 'collecting': structure empty, unlock not met. `proposals` empty,
 *   `update` null.
 * - 'ready': structure empty, unlock met. `proposals` carries the initial
 *   build rows (largest amount first), `update` null.
 * - 'built': the budget has structure. `update` carries the diff (possibly
 *   empty = nothing changed), `proposals` empty.
 */
export const ReceiptBudgetProposalSchema = z.object({
  state: z.enum(['collecting', 'ready', 'built']),
  cur: z.string().length(3),
  progress: BuildProgressSchema,
  proposals: z.array(ProposedCategorySchema),
  update: ProposalUpdateSchema.nullable(),
});
export type ReceiptBudgetProposal = z.infer<typeof ReceiptBudgetProposalSchema>;

// --- apply (POST .../receipts/budget-proposal/apply, D10) -------------------

/** A department id from the fixed taxonomy (D9). Rejected up front so a
 * garbage id can never fall through `departmentLabel`'s 'Everything else'
 * fallback and create a category the user never confirmed. */
const receiptDepartmentIdSchema = z
  .string()
  .refine((id) => RECEIPT_DEPARTMENTS.some((d) => d.id === id), {
    message: 'Unknown receipt department',
  });

/**
 * One confirmed Build-review row: create this department's expense category
 * (or reuse a same-name one) plus a monthly flow due the 1st, with the
 * user-confirmed amount. The category NAME is derived server side from the
 * department, never sent by the client.
 */
export const ApplyProposalCategorySelectionSchema = z.object({
  kind: z.literal('category'),
  dept: receiptDepartmentIdSchema,
  /** User-confirmed monthly amount: integer cents, greater than zero. */
  amountCents: z.number().int().positive(),
});
export type ApplyProposalCategorySelection = z.infer<
  typeof ApplyProposalCategorySelectionSchema
>;

/**
 * One confirmed update-mode row: change a matched flow's monthly amount
 * through the existing flow-update pipeline. The server re-verifies the
 * whole chain (schedule -> flow -> THIS budget, still plain monthly) before
 * touching anything.
 */
export const ApplyProposalRevisionSelectionSchema = z.object({
  kind: z.literal('revision'),
  flowId: z.uuid(),
  scheduleId: z.uuid(),
  /** The confirmed new monthly amount: integer cents, greater than zero. */
  amountCents: z.number().int().positive(),
});
export type ApplyProposalRevisionSelection = z.infer<
  typeof ApplyProposalRevisionSelectionSchema
>;

/**
 * The explicit paying-account step (D10): pick an existing account in this
 * budget, or create ONE manual checking account with a starting balance.
 * The account is never inferred.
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

/** The apply request. `account` is required whenever any 'category'
 * selection exists (enforced by the service; revisions never need it). */
export const ApplyReceiptBudgetProposalRequestSchema = z.object({
  selections: z
    .array(
      z.discriminatedUnion('kind', [
        ApplyProposalCategorySelectionSchema,
        ApplyProposalRevisionSelectionSchema,
      ]),
    )
    .min(1)
    .max(100),
  account: ApplyProposalAccountSchema.optional(),
});
export type ApplyReceiptBudgetProposalRequest = z.infer<
  typeof ApplyReceiptBudgetProposalRequestSchema
>;

/** What the apply actually did. `skipped` rows are goals already achieved
 * (or safely declined), never silent drops: the UI shows the reasons. */
export const ApplyReceiptBudgetProposalResultSchema = z.object({
  /** The paying account used for created flows (absent for revisions-only
   * applies). */
  accountId: z.string().optional(),
  accountCreated: z.boolean(),
  createdCategories: z.number().int().nonnegative(),
  reusedCategories: z.number().int().nonnegative(),
  createdFlows: z.number().int().nonnegative(),
  revisedFlows: z.number().int().nonnegative(),
  skipped: z.array(z.object({ name: z.string(), reason: z.string() })),
});
export type ApplyReceiptBudgetProposalResult = z.infer<
  typeof ApplyReceiptBudgetProposalResultSchema
>;
