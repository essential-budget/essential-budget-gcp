import { z } from 'zod';

/**
 * Product -> budget Item mapping schemas (product-budget-item-mapping +
 * tracked-posting plan, section 4.1, Step 2). The remembered rule that closes
 * the receipt -> budget loop: each canonical product maps to ONE budget Item
 * (M1), keyed per budget per `product_canonical` (M2) so you map a product at
 * most once and future receipts auto-apply it. A product may map to ANY Item
 * (M6); whether it posts actuals depends on that Item's tracking at close-out
 * (Step 3), not here. Abbreviated keys match the rest of the budget schemas.
 *
 * The stored shape doubles as the SSE payload (small, version-stamped); clients
 * apply an event only when `ver` exceeds the local version (D15).
 */

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

export const ProductBudgetMappingSchema = z.object({
  id: z.string(),
  bgt: z.string(), // budget_id
  prod: z.string(), // product_canonical (the taxonomy key)
  taxonomyVer: z.number().int().default(1), // which taxonomy produced prod
  itemId: z.string(), // mapped budget item id (M1)
  by: z.string().optional(), // created_by_user_id
  src: z.enum(['M', 'A']), // 'M' manual | 'A' ai-confirmed (M4)
  cre: isoDate,
  upd: isoDate,
  ver: z.number().int().positive(),
});
export type ProductBudgetMapping = z.infer<typeof ProductBudgetMappingSchema>;

/**
 * All of a budget's mappings. The picker holds these and resolves a product's
 * Item locally (by `prod` within `taxonomyVer`); posting (Step 3) and the
 * forecast (Step 4) resolve server-side from the same rows.
 */
export const ProductBudgetMappingsResponseSchema = z.object({
  mappings: z.array(ProductBudgetMappingSchema),
});
export type ProductBudgetMappingsResponse = z.infer<
  typeof ProductBudgetMappingsResponseSchema
>;

/**
 * Upsert one mapping - the picker's "always" path (M8). Keyed by canonical, so
 * re-setting a product replaces its Item. `taxonomyVer` defaults to the server's
 * current taxonomy when omitted (the picker passes the source product's version
 * so the rule matches that product's stored key). `src` defaults to manual; the
 * premium AI-confirm path (Step 6) sends 'A'.
 */
export const SetProductMappingSchema = z.object({
  prod: z.string().min(1).max(200),
  taxonomyVer: z.number().int().positive().optional(),
  itemId: z.string().min(1),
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
 * target Item is not in this budget (the atomic guard rejected them). A skip is
 * not an error - the client re-targets those products and retries - so the call
 * still succeeds (200) and reports both sets.
 */
export const BulkSetProductMappingsResultSchema = z.object({
  mappings: z.array(ProductBudgetMappingSchema),
  skipped: z.array(z.string()), // canonicals whose Item was not in this budget
});
export type BulkSetProductMappingsResult = z.infer<
  typeof BulkSetProductMappingsResultSchema
>;

/**
 * Reassign every product mapped to one Item over to another Item (M10, Step 5).
 * Used when deleting a budget Item that has mappings: rather than let the delete
 * cascade-unmap those products, the user can move them to another Item first.
 * Every mapping repoints (a canonical maps to exactly one Item, so there is no
 * conflict). `from` and `to` must differ.
 */
export const ReassignProductMappingsSchema = z
  .object({
    from: z.string().min(1), // source item id (the one being deleted)
    to: z.string().min(1), // target item id (receives the mappings)
  })
  .refine((v) => v.from !== v.to, {
    message: 'Cannot reassign an Item to itself',
    path: ['to'],
  });
export type ReassignProductMappings = z.infer<
  typeof ReassignProductMappingsSchema
>;

export const ReassignProductMappingsResultSchema = z.object({
  reassigned: z.number().int(), // mappings repointed to the target Item
});
export type ReassignProductMappingsResult = z.infer<
  typeof ReassignProductMappingsResultSchema
>;

/**
 * AI placement (M4, Step 6, PREMIUM): ask the model which budget Item each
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

/** One AI suggestion: the Item the product maps to (null = no confident match)
 * plus a 0..1 confidence. Doubles as the schema validating the model's output. */
export const ProductMappingSuggestionSchema = z.object({
  prod: z.string(),
  itemId: z.string().nullable(),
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
