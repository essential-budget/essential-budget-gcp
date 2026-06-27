import { z } from 'zod';

/**
 * Receipt insight schemas - receipt Plan 2, Phase 2.0a (personal analytics).
 *
 * These are read-only DISPLAY payloads computed at query time from the
 * user's own `receipt_line_items` (no new tables, no pre-aggregation). They
 * are the contract between the backend insight engine
 * (`receipt-insights.service.ts` / `receipt-insights.compute.ts`) and the
 * mobile Insights dashboard.
 *
 * Eligibility (enforced in the service, not here): only completed
 * (`parse_status = 'C'`), NOT-needs-review receipts feed any computation
 * (B-3 hard rule); shrinkflation additionally excludes user-corrected rows
 * (accuracy beats coverage). All amounts are integer cents, unsigned.
 *
 * Tiering: Plan 2 decision 10 makes personal analytics FREE for everyone, so
 * every card (the inflation hero and the rest) is computed regardless of
 * `tier` - `tier` rides along only as a conversion-telemetry signal, never as
 * a gate. The card fields stay nullable for sparse-data / backward-compat
 * reasons (an empty or too-thin basket yields null), NOT because a free viewer
 * is locked out.
 */

/** Shared "how solid is this number" footer for cards that need one. */
export const InsightConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type InsightConfidence = z.infer<typeof InsightConfidenceSchema>;

export const InsightBasisSchema = z.object({
  receipts: z.number().int(), // eligible receipts feeding this insight
  products: z.number().int(), // distinct products in the basket
  months: z.number().int(), // calendar months spanned
  conf: InsightConfidenceSchema,
  /** "based on 3 receipts; scan 5 more for a confident number", or omitted. */
  hint: z.string().optional(),
});
export type InsightBasis = z.infer<typeof InsightBasisSchema>;

// 1. Your Grocery Inflation (hero) -------------------------------------------

/** One month of the basket-weighted index (100 = the user's own baseline). */
export const InflationPointSchema = z.object({
  month: z.string(), // 'YYYY-MM'
  value: z.number(), // index value, baseline = 100
});
export type InflationPoint = z.infer<typeof InflationPointSchema>;

export const InflationInsightSchema = z.object({
  /** 'ready' has a headline; 'sparse' has some data but no confident trend;
   * 'empty' has no eligible receipts. */
  state: z.enum(['ready', 'sparse', 'empty']),
  /** Percent vs the user's own baseline (e.g. 4.2 = +4.2%); null unless ready. */
  headlinePct: z.number().nullable(),
  /** "vs your first 3 months" / "vs your Jan-Mar baseline". */
  baselineLabel: z.string(),
  series: z.array(InflationPointSchema),
  /** Community comparison (Plan 2.5). Null until community data exists. */
  comparisonPct: z.number().nullable(),
  cur: z.string().length(3),
  basis: InsightBasisSchema,
});
export type InflationInsight = z.infer<typeof InflationInsightSchema>;

// 2. Price Watch -------------------------------------------------------------

export const PriceWatchPointSchema = z.object({
  month: z.string(), // 'YYYY-MM'
  price: z.number().int(), // cents (effective unit price, median that month)
});
export type PriceWatchPoint = z.infer<typeof PriceWatchPointSchema>;

export const PriceWatchItemSchema = z.object({
  prod: z.string(), // product_canonical
  name: z.string(), // display name
  unit: z.string().optional(),
  current: z.number().int(), // latest effective unit price, cents
  pct: z.number(), // % change baseline -> current
  spark: z.array(PriceWatchPointSchema), // up to 6 trailing months
  best: z.number().int(), // lowest price seen, cents
  bestStore: z.string(),
  bestDate: z.string(), // 'YYYY-MM-DD'
  count: z.number().int(), // purchase count
});
export type PriceWatchItem = z.infer<typeof PriceWatchItemSchema>;

// 3. Shrinkflation Alerts ----------------------------------------------------

export const ShrinkflationAlertSchema = z.object({
  prod: z.string(),
  name: z.string(),
  store: z.string(), // merchant display
  oldSize: z.number(),
  newSize: z.number(),
  unit: z.string(),
  /** Percent the per-unit cost rose between the two sizes. */
  unitCostPct: z.number(),
  since: z.string(), // 'YYYY-MM-DD' of the smaller (newer) purchase
});
export type ShrinkflationAlert = z.infer<typeof ShrinkflationAlertSchema>;

// 4. Store Showdown ----------------------------------------------------------

export const StoreShowdownStoreSchema = z.object({
  store: z.string(), // merchant display
  total: z.number().int(), // basket total over the compared products, cents
  coverage: z.number().int(), // compared products this store priced
  count: z.number().int(), // purchase count at this store
});
export type StoreShowdownStore = z.infer<typeof StoreShowdownStoreSchema>;

export const StoreShowdownSchema = z.object({
  /** 'ready' has a head-to-head; 'sparse' lacks two stores with enough overlap. */
  state: z.enum(['ready', 'sparse']),
  basketSize: z.number().int(), // products in the user's usual basket
  comparedCount: z.number().int(), // products compared across stores (common set)
  stores: z.array(StoreShowdownStoreSchema),
  cheapest: z.string().nullable(), // store display
  mostShopped: z.string().nullable(),
  /** mostShopped.total - cheapest.total, clamped >= 0 (cents, per basket). */
  savedPerBasket: z.number().int(),
  cur: z.string().length(3),
});
export type StoreShowdown = z.infer<typeof StoreShowdownSchema>;

// 5. Savings Found -----------------------------------------------------------

export const SavingsProductSchema = z.object({
  prod: z.string(),
  name: z.string(),
  saved: z.number().int(), // cents
  count: z.number().int(), // below-median purchases of this product
});
export type SavingsProduct = z.infer<typeof SavingsProductSchema>;

export const SavingsInsightSchema = z.object({
  total: z.number().int(), // cents saved below the user's own median
  count: z.number().int(), // below-median purchase count
  products: z.array(SavingsProductSchema), // top contributors
  cur: z.string().length(3),
});
export type SavingsInsight = z.infer<typeof SavingsInsightSchema>;

// 6. Top Products (promoted from the v1 Reports card) ------------------------

export const TopProductSchema = z.object({
  prod: z.string(),
  name: z.string(),
  total: z.number().int(), // cents
  count: z.number().int(),
});
export type TopProduct = z.infer<typeof TopProductSchema>;

// Dashboard envelope ---------------------------------------------------------

export const ReceiptInsightsDashboardSchema = z.object({
  tier: z.enum(['free', 'premium']),
  /** Whether the budget has any eligible receipts at all (drives empty UI). */
  hasReceipts: z.boolean(),
  cur: z.string().length(3),
  /** Hero: always present, even for free (may be in 'empty'/'sparse' state). */
  inflation: InflationInsightSchema,
  /** Analytics cards (FREE for all tiers); nullable only when the basket is too
   * sparse to compute one, never nulled by tier. */
  priceWatch: z.array(PriceWatchItemSchema).nullable(),
  shrinkflation: z.array(ShrinkflationAlertSchema).nullable(),
  storeShowdown: StoreShowdownSchema.nullable(),
  savings: SavingsInsightSchema.nullable(),
  topProducts: z.array(TopProductSchema).nullable(),
});
export type ReceiptInsightsDashboard = z.infer<
  typeof ReceiptInsightsDashboardSchema
>;

// Product detail page (Plan 2 section 3.2) -----------------------------------

export const ProductPricePointSchema = z.object({
  date: z.string(), // 'YYYY-MM-DD'
  price: z.number().int(), // effective unit price, cents
  store: z.string(),
  rcptId: z.string(), // drill to the underlying receipt
});
export type ProductPricePoint = z.infer<typeof ProductPricePointSchema>;

export const ProductStoreAvgSchema = z.object({
  store: z.string(),
  avg: z.number().int(), // cents
  count: z.number().int(),
});
export type ProductStoreAvg = z.infer<typeof ProductStoreAvgSchema>;

export const ProductSizePointSchema = z.object({
  date: z.string(),
  qty: z.number(),
  unit: z.string(),
  unitPrice: z.number().int(), // per-unit cost, cents
});
export type ProductSizePoint = z.infer<typeof ProductSizePointSchema>;

export const ReceiptProductDetailSchema = z.object({
  prod: z.string(),
  name: z.string(),
  unit: z.string().optional(),
  latest: z.number().int(), // cents
  best: z.number().int(), // cents
  bestStore: z.string(),
  bestDate: z.string(),
  points: z.array(ProductPricePointSchema), // price over time (purchase dots)
  stores: z.array(ProductStoreAvgSchema), // per-store averages
  sizes: z.array(ProductSizePointSchema), // size history (shrinkflation timeline)
  cur: z.string().length(3),
  count: z.number().int(),
});
export type ReceiptProductDetail = z.infer<typeof ReceiptProductDetailSchema>;

/**
 * Tunables shared by the engine and tests. A "repeat product" needs at least
 * this many purchases to appear in Price Watch / the basket; the basket caps
 * at this many products. Centralized so fixtures and the service agree.
 */
export const INSIGHT_MIN_PURCHASES = 2;
export const INSIGHT_BASKET_MAX = 15;
export const INSIGHT_SPARKLINE_MONTHS = 6;
/** Minimum package-size shrink (fraction) before shrinkflation will fire. */
export const SHRINKFLATION_MIN_SHRINK = 0.03;
