import { z } from 'zod';
import { CommunityGeoLevelSchema } from './receipt-community.schema';

/**
 * The shared "item set" backbone (shopping-list + recipes plan, section 5).
 *
 * An item set is an ordered collection of canonical-keyed entries. A shopping
 * list is an item set you check off; a recipe is an item set plus title /
 * instructions / servings. Both surfaces share these primitives, so they live
 * here and `shopping-list.schema.ts` / `recipe.schema.ts` build on them.
 *
 * Keys are abbreviated, matching the receipt schema convention. Prices are
 * NEVER stored on item sets: they are computed at read time for whoever holds
 * the set (plan D8), so the price fields here describe a COMPUTED read payload,
 * not a persisted shape.
 */

/**
 * One canonical-keyed entry: the atom shared by list items and recipe
 * ingredients (plan section 5). `prod` is the taxonomy key matched within
 * `taxonomyVer`; matching is ALWAYS by `prod`, never by display name.
 */
export const ItemSetEntrySchema = z.object({
  prod: z.string().optional(), // product_canonical (taxonomy key)
  nm: z.string(), // display name
  raw: z.string().optional(), // raw_input, exactly as typed/printed
  brand: z.string().optional(),
  qty: z.number().default(1), // quantity (purchase terms for lists, cooking terms for recipes)
  unit: z.string().optional(),
  catHint: z.string().optional(), // category_hint / aisle grouping hint, advisory only
  note: z.string().optional(),
});
export type ItemSetEntry = z.infer<typeof ItemSetEntrySchema>;

/**
 * Where a computed price estimate came from (plan section 7.1 fallback chain).
 * 'manual' is an explicit user/publisher-set price; 'none' = unpriced (the item
 * is still shown).
 */
export const EstSourceSchema = z.enum([
  'personal',
  'community',
  'manual',
  'none',
]);
export type EstSource = z.infer<typeof EstSourceSchema>;

/**
 * The computed price enrichment merged onto a stored item at read time
 * (plan section 9). Resolved in the holder's context (D8); never persisted and
 * never sent over SSE.
 */
export const ItemPriceSchema = z.object({
  estUnitPrice: z.number().int().optional(), // cents, per the item's unit / typical purchase
  estSource: EstSourceSchema,
  communityLevel: CommunityGeoLevelSchema.optional(), // set when estSource = 'community'
  approx: z.boolean().optional(), // recipe cross-dimension coarse estimate (D13)
  aboveNorm: z.boolean().optional(), // above the holder's typical price (Phase 3)
  lineTotal: z.number().int().optional(), // cents; estUnitPrice applied to qty
});
export type ItemPrice = z.infer<typeof ItemPriceSchema>;

/**
 * Live basket total for a shopping list (plan section 9). Totals are "for the
 * items we could price"; `unpricedCount` drives the explicit "N not yet priced"
 * indicator that improves as the holder scans more.
 */
export const BasketSummarySchema = z.object({
  total: z.number().int(), // cents, summed over priced items only
  pricedCount: z.number().int(),
  unpricedCount: z.number().int(),
  cur: z.string().length(3),
});
export type BasketSummary = z.infer<typeof BasketSummarySchema>;

/**
 * "Cost to make" for a recipe (plan section 7.3). An estimate: cooking units
 * are converted to purchase units within-dimension and coarsen otherwise
 * (D13), so `approxCount` counts the cross-dimension estimates folded in.
 */
export const RecipeCostSchema = z.object({
  total: z.number().int(), // cents, summed over priced ingredients
  pricedCount: z.number().int(),
  unpricedCount: z.number().int(),
  approxCount: z.number().int(), // priced but cross-dimension coarsened (D13)
  perServing: z.number().int().optional(), // cents, total / servings when servings known
  cur: z.string().length(3),
});
export type RecipeCost = z.infer<typeof RecipeCostSchema>;

/**
 * One photo inside a published snapshot (recipe photos plan, locked decision 4).
 *
 * Deliberately NOT a `RecipeImage`: the published copy is a different object in
 * a different id space, and it carries only what a viewer needs to lay the
 * gallery out. No sha256 (an integrity check for the publisher's own storage, of
 * no use to a reader), no byte count, no creation time.
 *
 * `id` addresses the PUBLISHED copy under `published/{publishedId}/`, not the
 * publisher's budget-scoped original. It reuses the source image's id, which is
 * what lets the copy be derived without storing a path (locked decision 8).
 */
export const PublishedSnapshotImageSchema = z.object({
  id: z.string().uuid(),
  sort: z.number().int(),
  prim: z.boolean(),
  w: z.number().int(),
  h: z.number().int(),
});
export type PublishedSnapshotImage = z.infer<
  typeof PublishedSnapshotImageSchema
>;

/**
 * The public, read-only snapshot a publish freezes (plan sections 5, 8). Carries
 * items by canonical + name + qty + unit + brand + note and NEVER personal
 * prices or stores (D8). `kind` distinguishes a list from a recipe; recipe
 * metadata carries instructions + servings. This is the import + publish
 * interchange our internal model serializes to / from.
 */
export const PublishedSnapshotSchema = z.object({
  kind: z.enum(['list', 'recipe']),
  title: z.string(),
  items: z.array(ItemSetEntrySchema),
  /**
   * Photos travelling with a published recipe (recipe photos plan, decision 4).
   *
   * OPTIONAL, not `.default([])`, unlike `RecipeDetail.images`. That field is
   * rebuilt by our code on every read, so defaulting it makes every constructor
   * supply it. A snapshot is the opposite: a frozen historical document read
   * straight out of jsonb, and every row published before this feature genuinely
   * has no `images` key. Defaulting would let the TYPE claim an array while the
   * stored value is undefined, which is the shape of bug that surfaces as a
   * crash on the oldest data.
   */
  images: z.array(PublishedSnapshotImageSchema).optional(),
  // Recipe-only metadata (omitted for lists).
  instructions: z.string().optional(),
  servings: z.number().int().optional(),
  prepMinutes: z.number().int().optional(),
  cookMinutes: z.number().int().optional(),
  sourceUrl: z.string().optional(), // provenance/attribution (plan 8.5)
  // Optional publisher-disclosed extras (explicit opt-ins, plan section 6.3).
  headlineTotal: z.number().int().optional(), // a rounded total the publisher chose to show
});
export type PublishedSnapshot = z.infer<typeof PublishedSnapshotSchema>;
