import { z } from 'zod';

/**
 * Product -> budget Flow mapping schemas (product-budget-item-mapping +
 * tracked-posting plan, section 4.1, Step 2). The remembered rule that closes
 * the receipt -> budget loop: each canonical product maps to ONE budget Flow
 * (M1), keyed per budget per `product_canonical` (M2) so you map a product at
 * most once and future receipts auto-apply it. A product may map to ANY Flow
 * (M6); whether it posts actuals depends on that Flow's tracking at close-out
 * (Step 3), not here. Abbreviated keys match the rest of the budget schemas.
 *
 * Wire terminology (Item -> Flow rename, slices 3.2/5.1): the wire speaks
 * `flowId` only. Slice 3.2's transition window emitted/accepted the legacy
 * `itemId` twins; slice 5.1 removed them (complete-rename decision L5, no
 * deployed clients). The `product_budget_mappings.item_id` COLUMN renames in
 * the DB slice (6.1).
 *
 * The stored shape doubles as the SSE payload (small, version-stamped); clients
 * apply an event only when `ver` exceeds the local version (D15).
 */

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

export const ProductFlowMappingSchema = z.object({
  id: z.string(),
  bgt: z.string(), // budget_id
  prod: z.string(), // product_canonical (the taxonomy key)
  taxonomyVer: z.number().int().default(1), // which taxonomy produced prod
  /** The mapped budget Flow's id (M1); mirrors the item_id column (renames in 6.1). */
  flowId: z.string(),
  by: z.string().optional(), // created_by_user_id
  src: z.enum(['M', 'A']), // 'M' manual | 'A' ai-confirmed (M4)
  cre: isoDate,
  upd: isoDate,
  ver: z.number().int().positive(),
});
export type ProductFlowMapping = z.infer<typeof ProductFlowMappingSchema>;

/**
 * All of a budget's mappings. The picker holds these and resolves a product's
 * Flow locally (by `prod` within `taxonomyVer`); posting (Step 3) and the
 * forecast (Step 4) resolve server-side from the same rows.
 */
export const ProductBudgetMappingsResponseSchema = z.object({
  mappings: z.array(ProductFlowMappingSchema),
});
export type ProductBudgetMappingsResponse = z.infer<
  typeof ProductBudgetMappingsResponseSchema
>;

/**
 * Upsert one mapping - the picker's "always" path (M8). Keyed by canonical, so
 * re-setting a product replaces its Flow. `taxonomyVer` defaults to the server's
 * current taxonomy when omitted (the picker passes the source product's version
 * so the rule matches that product's stored key). `src` defaults to manual; the
 * premium AI-confirm path (Step 6) sends 'A'.
 *
 * The target Flow is identified by `flowId`.
 */
export const SetProductMappingSchema = z.object({
  prod: z.string().min(1).max(200),
  taxonomyVer: z.number().int().positive().optional(),
  flowId: z.string().min(1),
  src: z.enum(['M', 'A']).default('M'),
});
export type SetProductMapping = z.infer<typeof SetProductMappingSchema>;

/**
 * Bulk upsert many mappings at once - the receipt "Needs mapping" section's
 * map-many path (free bulk-manual-map + premium accept-all both land here). Every
 * row follows the same per-canonical key as the single upsert, applied in ONE
 * atomic transaction so the burst either all commits or all rolls back. `src`
 * defaults per row to manual; accept-all sends 'A'. Bounded to the same 50-product
 * batch as the AI suggest call so one screenful maps in a single request.
 */
export const BulkSetProductMappingsSchema = z.object({
  mappings: z.array(SetProductMappingSchema).min(1).max(50),
});
export type BulkSetProductMappings = z.infer<
  typeof BulkSetProductMappingsSchema
>;

/**
 * Result of a bulk upsert: every saved mapping (the same version-stamped shape
 * the single upsert returns), plus the canonicals that were SKIPPED because their
 * target Flow is not in this budget (the atomic guard rejected them). A skip is
 * not an error - the client re-targets those products and retries - so the call
 * still succeeds (200) and reports both sets.
 */
export const BulkSetProductMappingsResultSchema = z.object({
  mappings: z.array(ProductFlowMappingSchema),
  skipped: z.array(z.string()), // canonicals whose Flow was not in this budget
});
export type BulkSetProductMappingsResult = z.infer<
  typeof BulkSetProductMappingsResultSchema
>;

/**
 * Reassign every product mapped to one Flow over to another Flow (M10, Step 5).
 * Used when deleting a budget Flow that has mappings: rather than let the delete
 * cascade-unmap those products, the user can move them to another Flow first.
 * Every mapping repoints (a canonical maps to exactly one Flow, so there is no
 * conflict). `from` and `to` must differ.
 */
export const ReassignProductMappingsSchema = z
  .object({
    from: z.string().min(1), // source flow id (the one being deleted)
    to: z.string().min(1), // target flow id (receives the mappings)
  })
  .refine((v) => v.from !== v.to, {
    message: 'Cannot reassign a Flow to itself',
    path: ['to'],
  });
export type ReassignProductMappings = z.infer<
  typeof ReassignProductMappingsSchema
>;

export const ReassignProductMappingsResultSchema = z.object({
  reassigned: z.number().int(), // mappings repointed to the target Flow
});
export type ReassignProductMappingsResult = z.infer<
  typeof ReassignProductMappingsResultSchema
>;

/**
 * AI placement (M4, Step 6, PREMIUM): ask the model which budget Flow each
 * unmapped product best belongs to. Suggest-only - the user confirms (the
 * existing upsert "always" path) before anything persists. Free users map
 * manually; this request is premium-gated and draws the unified AI budget.
 * `prod` is the canonical key, `nm` the display name (both help the model).
 */
export const SuggestProductMappingsSchema = z.object({
  products: z
    .array(
      z.object({
        prod: z.string().min(1).max(200),
        nm: z.string().min(1).max(300),
      }),
    )
    .min(1)
    .max(50), // bounded batch; one picker-open is 1 product, close-out a handful
});
export type SuggestProductMappings = z.infer<
  typeof SuggestProductMappingsSchema
>;

/** One AI suggestion: the Flow the product maps to (null = no confident match)
 * plus a 0..1 confidence. Doubles as the schema validating the model's output. */
export const ProductMappingSuggestionSchema = z.object({
  prod: z.string(),
  flowId: z.string().nullable(),
  confidence: z.number(),
});
export type ProductMappingSuggestion = z.infer<
  typeof ProductMappingSuggestionSchema
>;

export const SuggestProductMappingsResponseSchema = z.object({
  suggestions: z.array(ProductMappingSuggestionSchema),
});
export type SuggestProductMappingsResponse = z.infer<
  typeof SuggestProductMappingsResponseSchema
>;
