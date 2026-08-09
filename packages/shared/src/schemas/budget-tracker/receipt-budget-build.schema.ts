import { z } from 'zod';

/**
 * Receipt budget build - the AI Sync engine's model response contract
 * (receipt-based budgeting v2, slice S2; decisions E1/E2/E4/E8).
 *
 * This is the WIRE shape the model must emit, shared so the backend job, the
 * benchmark harness, and any client typing can never drift. Ground rules:
 *
 * - The model selects from the USER'S chart of categories or appends to it
 *   (E2). The canonical tree is only an example in the prompt and is never
 *   referenced by the response.
 * - Every reference is a small 1-based integer into a numbered list in the
 *   prompt (categories, existing flows, residue merchants/products) or into
 *   this response's own arrays. Never a database id: an LLM reliably emits a
 *   small integer but frequently garbles a 36-char UUID (the incident that
 *   shaped `product-mapping-suggest.core.ts`), and `0` means "none".
 * - The schema is STRICT (unknown keys rejected). Cross-field rules - index
 *   ranges, "exactly one placement", name collisions, the two-level category
 *   constraint - are enforced by the backend validator
 *   (`receipt-budget-build.core.ts`), which REJECTS instead of degrading: an
 *   invalid response is a retryable build failure, never a silently different
 *   result (E1).
 * - Planned amounts are NOT model output. They derive deterministically from
 *   the last 3 periods of each flow's own cadence (E6); the model only
 *   classifies the amount basis (see `RECEIPT_BUILD_AMOUNT_BASES`).
 */

// --- residue composition (E8) -----------------------------------------------

/**
 * Which uncovered products join the residue alongside their merchants (slice
 * S3). Merchant rules cover whole receipts, so most products never need their
 * own verdict; a product earns a prompt slot only when it is individually
 * budget-significant: bought repeatedly, or a single purchase large enough
 * that "budget it or skip it" is worth one explicit decision. Everything
 * below both floors stays covered by its merchant's verdict.
 */
export const RECEIPT_RESIDUE_PRODUCT_MIN_OCCURRENCES = 2;
export const RECEIPT_RESIDUE_PRODUCT_MIN_CENTS = 5000;

/**
 * Hard caps on one build's residue lists, keeping the prompt (and the number
 * of rules the model must emit) bounded. Items are ranked by observed spend,
 * so what is cut is always the least significant; anything cut re-enters the
 * residue on a later sync once rules cover the current batch (E8: cost stays
 * proportional, paid in slices).
 */
export const RECEIPT_RESIDUE_MAX_MERCHANTS = 40;
export const RECEIPT_RESIDUE_MAX_PRODUCTS = 40;

/** Evidence-list caps inside one residue row (prompt context only). */
export const RECEIPT_RESIDUE_SAMPLE_PRODUCTS = 6;
export const RECEIPT_RESIDUE_SEEN_AT = 4;

// --- cadence (E4) -----------------------------------------------------------

/** Cadences the model may propose for a flow (E4). */
export const RECEIPT_BUILD_CADENCES = [
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
] as const;
export const BuildCadenceSchema = z.enum(RECEIPT_BUILD_CADENCES);
export type BuildCadence = z.infer<typeof BuildCadenceSchema>;

// --- amount basis (E6 vocabulary) -------------------------------------------

/**
 * How the deterministic amount engine should read the flow's evidence:
 * - 'fixed': a bill-like flow whose amount is the same each period (rent, a
 *   subscription). The engine favors the most recent full period's observed
 *   amount, so a price change is not averaged into a number that was never
 *   billed.
 * - 'variable': fluctuating spend (groceries, fuel). The engine averages the
 *   last 3 full periods of the flow's own cadence.
 */
export const RECEIPT_BUILD_AMOUNT_BASES = ['fixed', 'variable'] as const;
export const BuildAmountBasisSchema = z.enum(RECEIPT_BUILD_AMOUNT_BASES);
export type BuildAmountBasis = z.infer<typeof BuildAmountBasisSchema>;

// --- response rows ----------------------------------------------------------

/**
 * A category the model appends to the user's chart. At most one parent
 * reference may be nonzero; both zero = a new top-level category.
 * `parentExisting` is a 1-based index into the prompt's numbered category
 * list (must resolve to a TOP-LEVEL category); `parentNew` is a 1-based index
 * into THIS response's `newCategories` (whose target must itself be
 * top-level - the chart is exactly two levels deep).
 */
export const BuildResponseNewCategorySchema = z
  .object({
    name: z.string().min(1).max(50),
    parentExisting: z.number().int().min(0),
    parentNew: z.number().int().min(0),
  })
  .strict();
export type BuildResponseNewCategory = z.infer<
  typeof BuildResponseNewCategorySchema
>;

/**
 * One proposed flow (a "proposal row"). Exactly one of `existingCategory`
 * (1-based index into the prompt's category list, subcategories included) and
 * `newCategory` (1-based index into `newCategories`) must be nonzero.
 */
export const BuildResponseFlowSchema = z
  .object({
    name: z.string().min(1).max(50),
    existingCategory: z.number().int().min(0),
    newCategory: z.number().int().min(0),
    cadence: BuildCadenceSchema,
    amountBasis: BuildAmountBasisSchema,
  })
  .strict();
export type BuildResponseFlow = z.infer<typeof BuildResponseFlowSchema>;

/**
 * A durable routing verdict for one residue merchant (E8). At most one of
 * `existingFlow` (1-based index into the prompt's flow list) and `newFlow`
 * (1-based index into this response's `flows`) may be nonzero; both zero =
 * "do not budget this" (a one-off), which is still recorded as a rule so the
 * merchant never re-enters the residue.
 */
export const BuildResponseMerchantRuleSchema = z
  .object({
    merchant: z.number().int().min(1),
    existingFlow: z.number().int().min(0),
    newFlow: z.number().int().min(0),
  })
  .strict();
export type BuildResponseMerchantRule = z.infer<
  typeof BuildResponseMerchantRuleSchema
>;

/** As `BuildResponseMerchantRuleSchema`, for one residue product. */
export const BuildResponseProductRuleSchema = z
  .object({
    product: z.number().int().min(1),
    existingFlow: z.number().int().min(0),
    newFlow: z.number().int().min(0),
  })
  .strict();
export type BuildResponseProductRule = z.infer<
  typeof BuildResponseProductRuleSchema
>;

/**
 * The complete model response. Every residue merchant and product in the
 * prompt must receive exactly one rule; every proposed flow must be the
 * target of at least one rule (a flow no evidence routes to has no amount
 * basis, E6). Enforced by the backend validator.
 */
export const ReceiptBudgetBuildResponseSchema = z
  .object({
    newCategories: z.array(BuildResponseNewCategorySchema),
    flows: z.array(BuildResponseFlowSchema),
    merchantRules: z.array(BuildResponseMerchantRuleSchema),
    productRules: z.array(BuildResponseProductRuleSchema),
  })
  .strict();
export type ReceiptBudgetBuildResponse = z.infer<
  typeof ReceiptBudgetBuildResponseSchema
>;
