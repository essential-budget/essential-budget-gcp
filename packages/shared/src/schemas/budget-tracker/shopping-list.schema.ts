import { z } from 'zod';
import {
  ItemSetEntrySchema,
  ItemPriceSchema,
  BasketSummarySchema,
} from './item-set.schema';

/**
 * Shopping list schemas (shopping-list + recipes plan, sections 6.1, 9). A
 * shopping list is an item set you check off. Budget-scoped; sharing is
 * inherited from the budget (D1). Abbreviated keys match the receipt schema.
 *
 * Prices are computed at read time in the holder's context (D8): the stored
 * shapes (`ShoppingList`, `ShoppingListItem`) carry NO price; the read payload
 * (`EnrichedShoppingListItem`, `ShoppingListDetail`) merges the computed
 * estimate on. SSE carries the stored shape only.
 */

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

// --- Stored item (no price) -------------------------------------------------

/**
 * A stored list item: the shared entry plus check/assign/manual-price state and
 * server-assigned fields. `taxonomyVer` pins the taxonomy that produced `prod`
 * so matching stays version-consistent (plan section 5.1).
 */
export const ShoppingListItemSchema = ItemSetEntrySchema.extend({
  id: z.string(),
  listId: z.string(),
  bgt: z.string(), // budget_id (denormalized for RLS)
  taxonomyVer: z.number().int().default(1),
  chk: z.boolean().default(false), // is_checked
  chkBy: z.string().optional(), // checked_by_user_id
  chkAt: isoDate.optional(), // checked_at
  addBy: z.string().optional(), // added_by_user_id
  asgn: z.string().optional(), // assigned_to_user_id
  manPrice: z.number().int().optional(), // manual_unit_price, cents
  sort: z.number().int().default(0),
  cre: isoDate,
  upd: isoDate,
  ver: z.number().int().positive(),
});
export type ShoppingListItem = z.infer<typeof ShoppingListItemSchema>;

/** A stored list item with its computed price enrichment (read payload). */
export const EnrichedShoppingListItemSchema =
  ShoppingListItemSchema.merge(ItemPriceSchema);
export type EnrichedShoppingListItem = z.infer<
  typeof EnrichedShoppingListItemSchema
>;

// --- Stored list header -----------------------------------------------------

export const ShoppingListSchema = z.object({
  id: z.string(),
  bgt: z.string(), // budget_id
  nm: z.string(), // name
  by: z.string().optional(), // created_by_user_id
  arch: z.boolean().default(false), // archived
  sort: z.number().int().default(0),
  itemCount: z.number().int().default(0), // denormalized for list rows / SSE
  cre: isoDate,
  upd: isoDate,
  ver: z.number().int().positive(),
});
export type ShoppingList = z.infer<typeof ShoppingListSchema>;

/**
 * Estimate-vs-actual summary from the most recent receipt close-out on a list
 * (plan section 7.2, Phase 3). Surfaced on the detail payload so the user sees
 * "you planned ~$X, the receipt's prices come to ~$Y" after a scan auto-checks
 * matched items. Computed from the items' stored close-out data; absent until a
 * receipt closes some out.
 */
export const CloseoutSummarySchema = z.object({
  receiptId: z.string(),
  matchedCount: z.number().int(),
  plannedTotal: z.number().int(), // cents, the estimate at close-out over matched items
  actualTotal: z.number().int(), // cents, receipt unit prices x your quantities
  cur: z.string().length(3),
  at: isoDate, // when the close-out happened (latest matched checked_at)
});
export type CloseoutSummary = z.infer<typeof CloseoutSummarySchema>;

/** Full list detail: header + enriched items + live basket total (read payload). */
export const ShoppingListDetailSchema = z.object({
  list: ShoppingListSchema,
  items: z.array(EnrichedShoppingListItemSchema),
  basket: BasketSummarySchema,
  closeout: CloseoutSummarySchema.optional(),
});
export type ShoppingListDetail = z.infer<typeof ShoppingListDetailSchema>;

/**
 * Summary carried by `shopping-list` SSE events (plan section 10): a complete,
 * version-stamped header, enough to render a list row without a fetch. Item
 * rows travel as their own `shopping-list-item` events (the full stored item).
 */
export const ShoppingListSummarySchema = z.object({
  id: z.string(),
  bgt: z.string(),
  ver: z.number().int(),
  nm: z.string(),
  arch: z.boolean(),
  sort: z.number().int(),
  itemCount: z.number().int(),
});
export type ShoppingListSummary = z.infer<typeof ShoppingListSummarySchema>;

// --- Mutation inputs --------------------------------------------------------

export const CreateShoppingListSchema = z.object({
  nm: z.string().min(1).max(200),
});
export type CreateShoppingList = z.infer<typeof CreateShoppingListSchema>;

export const UpdateShoppingListSchema = z.object({
  nm: z.string().min(1).max(200).optional(),
  arch: z.boolean().optional(),
  sort: z.number().int().optional(),
  ver: z.number().int().positive().optional(), // optimistic concurrency
});
export type UpdateShoppingList = z.infer<typeof UpdateShoppingListSchema>;

/** Input for adding a list item: the shared entry plus optional manual price / assignee. */
export const CreateShoppingListItemSchema = ItemSetEntrySchema.partial({
  qty: true,
}).extend({
  manPrice: z.number().int().optional(),
  asgn: z.string().optional(),
});
export type CreateShoppingListItem = z.infer<
  typeof CreateShoppingListItemSchema
>;

export const UpdateShoppingListItemSchema = z.object({
  nm: z.string().min(1).max(300).optional(),
  prod: z.string().nullable().optional(),
  brand: z.string().nullable().optional(),
  qty: z.number().positive().optional(),
  unit: z.string().nullable().optional(),
  catHint: z.string().nullable().optional(),
  note: z.string().nullable().optional(),
  chk: z.boolean().optional(), // check-off / un-check
  asgn: z.string().nullable().optional(),
  manPrice: z.number().int().nullable().optional(),
  sort: z.number().int().optional(),
  ver: z.number().int().positive().optional(), // optimistic concurrency
});
export type UpdateShoppingListItem = z.infer<
  typeof UpdateShoppingListItemSchema
>;

// --- Autocomplete (purchase-history + taxonomy, plan sections 7.2, cold-start 3) ---

/**
 * One add-item autocomplete suggestion. Purchase-history suggestions (from the
 * holder's `receipt_line_items`) carry a real `catHint` (aisle) + typical
 * `unit` + `brand` and a positive `freq`; taxonomy cold-start suggestions (so
 * the bar works with zero receipts, cold-start doc section 3) carry only the
 * canonical name with `freq: 0`. Always computed, never stored.
 */
export const ShoppingSuggestionSchema = z.object({
  prod: z.string().optional(), // product_canonical (taxonomy key), absent for free-text history
  nm: z.string(), // display name to insert
  brand: z.string().optional(),
  unit: z.string().optional(), // the holder's typical purchase unit, when known
  catHint: z.string().optional(), // aisle hint carried from receipt history
  freq: z.number().int().nonnegative(), // purchase frequency; 0 = taxonomy-only (not yet bought)
});
export type ShoppingSuggestion = z.infer<typeof ShoppingSuggestionSchema>;

export const ShoppingSuggestionsResponseSchema = z.object({
  suggestions: z.array(ShoppingSuggestionSchema),
});
export type ShoppingSuggestionsResponse = z.infer<
  typeof ShoppingSuggestionsResponseSchema
>;

// --- Phase 3 intelligence read payloads (all computed, never stored) --------

/**
 * The list's trip plan (plan section 7.2). Two views over the holder's own
 * per-store receipt history, priced at the quantities on the list: the cheapest
 * single store (one stop) and a per-item multi-store breakdown (each item where
 * it is cheapest), with the split total. `state: 'sparse'` means there are not
 * yet two comparable stores, and the trip plan is simply not offered.
 */
export const ListStorePerItemSchema = z.object({
  prod: z.string(),
  name: z.string(),
  unit: z.string().nullable(),
  store: z.string(), // cheapest store display name for this item
  qty: z.number(), // quantity on the list
  price: z.number().int(), // cents, per unit at that store
  lineTotal: z.number().int(), // cents, price x qty
  /** Per-unit price at the one-stop store, null when it does not carry this. */
  onestopPrice: z.number().int().nullable(),
});
export type ListStorePerItem = z.infer<typeof ListStorePerItemSchema>;

export const ListStoreOptionSchema = z.object({
  store: z.string(), // display name
  total: z.number().int(), // cents, over the basket items this store can price
  coverage: z.number().int(), // basket items this store can price
});
export type ListStoreOption = z.infer<typeof ListStoreOptionSchema>;

export const ListStoreComparisonSchema = z.object({
  state: z.enum(['ready', 'sparse']),
  cur: z.string().length(3),
  basketCount: z.number().int(), // basket products with a canonical
  pricedCount: z.number().int(), // basket products with >= 1 store price
  cheapestStore: z.string().nullable(), // best single-store pick (display)
  cheapestStoreTotal: z.number().int(), // cents, over the items it carries
  cheapestStoreCoverage: z.number().int(),
  splitTotal: z.number().int(), // cents, sum of per-item cheapest
  savedBySplitting: z.number().int(), // cents, one-stop vs split over shared items
  perItem: z.array(ListStorePerItemSchema),
  stores: z.array(ListStoreOptionSchema),
});
export type ListStoreComparison = z.infer<typeof ListStoreComparisonSchema>;

/**
 * Auto-replenish (plan section 7.2): a product the holder is due to rebuy, with
 * the cadence derived from their own purchase history. Surfaced as a card the
 * user taps to add; never auto-added (respects "don't assume list contents").
 */
export const ReplenishItemSchema = z.object({
  prod: z.string(),
  nm: z.string(),
  unit: z.string().nullable(),
  lastDate: z.string(), // 'YYYY-MM-DD' of the most recent purchase
  cadenceDays: z.number().int(), // average days between purchases
  daysSince: z.number().int(), // days since the last purchase
  overdueDays: z.number().int(), // daysSince - cadenceDays (>0 = overdue)
});
export type ReplenishItem = z.infer<typeof ReplenishItemSchema>;

export const ReplenishResultSchema = z.object({
  state: z.enum(['ready', 'empty']),
  items: z.array(ReplenishItemSchema),
});
export type ReplenishResult = z.infer<typeof ReplenishResultSchema>;

/**
 * Per-Flow budget forecast for a list (product-flow-mapping +
 * tracked-posting plan, M7, Step 4). Each list product is resolved to its mapped
 * budget Flow via the remembered rule, priced in the holder's context, and the
 * projected draw is summed per Flow: "this list will pull ~$80 from Groceries,
 * ~$20 from Home Improvement." Pure compute, no posting (actuals still post from
 * the receipt at close-out, Step 3). Replaces the retired budget-comparison-by-
 * category card.
 *
 * Every mapped Flow's draw posts toward its event when you scan the receipt
 * (transaction tracking retired: all flow events hold transactions).
 * `unmappedCount` is list products that carry a
 * canonical but have no Flow rule yet (the actionable "map these" count);
 * `unpricedCount` is mapped products with no price estimate (no draw added).
 *
 * Wire keys renamed with slice 5.1 (`flowId`, `flows`; formerly `itemId`,
 * `items`).
 */
export const ListForecastFlowSchema = z.object({
  flowId: z.string(),
  nm: z.string(), // budget Flow name
  typ: z.enum(['I', 'E', 'T']), // category type (income / expense / transfer)
  draw: z.number().int(), // cents, projected draw = sum of this Flow's mapped line totals
});
export type ListForecastFlow = z.infer<typeof ListForecastFlowSchema>;

export const ListBudgetForecastSchema = z.object({
  state: z.enum(['ready', 'empty']), // 'empty' = no priced + mapped products yet
  cur: z.string().length(3),
  total: z.number().int(), // cents, sum of all per-Flow draws
  flows: z.array(ListForecastFlowSchema), // per-Flow draws, biggest first
  mappedCount: z.number().int(), // list products resolved to a Flow
  unmappedCount: z.number().int(), // canonical products with no Flow rule (actionable)
  unpricedCount: z.number().int(), // mapped products with no price estimate
});
export type ListBudgetForecast = z.infer<typeof ListBudgetForecastSchema>;

/**
 * Drag-and-drop / add-receipts payload (D16): materialize one or more PAST
 * receipts' product line items into a shopping list, merged by canonical, with
 * NO scaling (receipt quantities are actual). Discount / non-product lines are
 * excluded server-side. Mirrors `AddRecipesToListSchema` (recipe.schema).
 */
export const AddReceiptsToListSchema = z.object({
  receiptIds: z.array(z.string()).min(1).max(20),
});
export type AddReceiptsToList = z.infer<typeof AddReceiptsToListSchema>;
