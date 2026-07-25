import { z } from 'zod';

/**
 * Receipt recap schemas - Year + Month in Receipts (reports rebuild).
 *
 * Read-only DISPLAY payloads computed ON DEMAND from the user's own eligible
 * line items, scoped to a calendar period. Eligibility is the same hard rule
 * as the reports (enforced in the service, not here): completed, reviewed,
 * dated, non-refund, non-duplicate receipts; non-discount lines with a
 * canonical product feed the product stats. No new tables: the recap derives
 * at query time and the client caches the rendered result (a closed past
 * period never changes).
 *
 * Tiering: recaps are FREE for everyone (decision 10; they are the shareable
 * acquisition artifact). `tier` rides along only as a telemetry signal.
 * Rich-stat fields are nullable for sparse periods, never nulled by tier.
 *
 * Money amounts are integer cents. Price RATES (mover current/baseline) are
 * cents but may be fractional and are always per the mover's `displayUnit`:
 * a rate is a ratio, not a money amount.
 */

export const RecapPeriodSchema = z.enum(['year', 'month']);
export type RecapPeriod = z.infer<typeof RecapPeriodSchema>;

export const RecapConfidenceSchema = z.enum(['low', 'medium', 'high']);
export type RecapConfidence = z.infer<typeof RecapConfidenceSchema>;

/** "How solid is this" footer for the deck. */
export const RecapBasisSchema = z.object({
  receipts: z.number().int(),
  products: z.number().int(),
  months: z.number().int(),
  conf: RecapConfidenceSchema,
  hint: z.string().optional(),
});
export type RecapBasis = z.infer<typeof RecapBasisSchema>;

/**
 * A product whose typical price moved between the period and the user's
 * pre-period history, on the product's dominant price basis only. Ships only
 * when both windows have >= 2 conforming purchases.
 */
export const RecapMoverSchema = z.object({
  prod: z.string(),
  name: z.string(),
  pct: z.number(),
  current: z.number(), // period median rate, cents per displayUnit (fractional)
  baseline: z.number(), // pre-period median rate
  displayUnit: z.string(), // 'gal', 'lb', 'each', 'package'
});
export type RecapMover = z.infer<typeof RecapMoverSchema>;

/** The store the user visited most in the period. */
export const RecapTopStoreSchema = z.object({
  store: z.string(),
  visits: z.number().int(),
  spend: z.number().int(), // cents
});
export type RecapTopStore = z.infer<typeof RecapTopStoreSchema>;

/** A most-spend product of the period. */
export const RecapTopProductSchema = z.object({
  prod: z.string(),
  name: z.string(),
  total: z.number().int(), // cents
  count: z.number().int(),
});
export type RecapTopProduct = z.infer<typeof RecapTopProductSchema>;

/** One "delight" stat ("you bought bananas 47 times"). */
export const RecapDelightSchema = z.object({
  kind: z.enum([
    'most-bought', // name x value (times)
    'biggest-haul', // value = a single receipt's total, cents
    'busiest-month', // name = month label, value = receipts (year only)
    'stores-visited', // value = distinct stores (year only)
  ]),
  name: z.string().optional(),
  value: z.number().int().min(0),
  unit: z.enum(['times', 'money', 'receipts', 'stores']).optional(),
});
export type RecapDelight = z.infer<typeof RecapDelightSchema>;

export const ReceiptRecapSchema = z.object({
  period: RecapPeriodSchema,
  /** '2025' (year) or '2025-05' (month). */
  key: z.string(),
  tier: z.enum(['free', 'premium']),
  /** 'ready' has enough receipts to be fun; 'sparse' degrades to a scan-more
   * nudge; 'empty' has no eligible receipts in the period. */
  state: z.enum(['ready', 'sparse', 'empty']),
  cur: z.string().length(3),

  // Headline counters (the share hook).
  receiptsScanned: z.number().int(),
  itemsBought: z.number().int(),
  totalSpend: z.number().int(), // cents; what was paid (receipt totals)
  storesVisited: z.number().int(),

  // Rich stats; nullable only when the period is too sparse.
  topStore: RecapTopStoreSchema.nullable(),
  topProducts: z.array(RecapTopProductSchema).nullable(),
  /** Spend-weighted price change of qualifying repeat products, period vs
   * the user's pre-period history (year recap only; needs
   * >= RECAP_TREND_MIN_PRODUCTS qualifying products, else null). */
  priceTrendPct: z.number().nullable(),
  movers: z.array(RecapMoverSchema).nullable(),
  delights: z.array(RecapDelightSchema).nullable(),

  basis: RecapBasisSchema,
});
export type ReceiptRecap = z.infer<typeof ReceiptRecapSchema>;

/** Tunables shared by the engine, the mobile deck, and fixtures. */
export const RECAP_MIN_RECEIPTS = 3;
export const RECAP_MAX_MOVERS = 5;
export const RECAP_MAX_TOP_PRODUCTS = 5;
/** A mover needs this many conforming purchases in BOTH windows. */
export const RECAP_MOVER_MIN_PURCHASES = 2;
/** The year price-trend stat needs this many qualifying products. */
export const RECAP_TREND_MIN_PRODUCTS = 3;
