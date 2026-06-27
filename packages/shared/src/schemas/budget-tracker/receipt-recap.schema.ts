import { z } from 'zod';
import {
  SavingsInsightSchema,
  TopProductSchema,
  InsightBasisSchema,
} from './receipt-insights.schema';

/**
 * Receipt recap schemas - receipt Plan 2, Phase 2.0c (Year + Month in Receipts).
 *
 * Read-only DISPLAY payloads computed ON DEMAND from the user's own eligible
 * line items, scoped to a calendar period. Eligibility is the same hard rule as
 * the dashboard (enforced in the service, not here): only completed
 * (`parse_status = 'C'`), NOT-needs-review, non-discount lines with a canonical
 * product feed a recap. No new tables: the recap derives at query time and the
 * client caches the rendered result (a closed past period never changes).
 *
 * Tiering mirrors the dashboard: Plan 2 decision 10 makes recaps FREE for
 * everyone (they are the shareable, viral acquisition artifact), so the full
 * payload is always computed; `tier` rides along only as a telemetry signal,
 * never as a gate. The rich-stat fields stay nullable for sparse-data /
 * backward-compat reasons (a too-thin period yields null), NOT because a free
 * viewer is locked out. The "scan more" nudge in the deck is a sparse-data
 * prompt, not a paywall. Corrected/user-entered data IS included (it is the
 * user's own); only a future community pool (Plan 2.5) excludes it. All amounts
 * are integer cents, unsigned.
 */

export const RecapPeriodSchema = z.enum(['year', 'month']);
export type RecapPeriod = z.infer<typeof RecapPeriodSchema>;

/**
 * A product whose price moved between the period and the user's prior history
 * (the "price movers" slide, most useful in a month recap). `pct` is signed:
 * the period's median effective unit price vs the user's pre-period median.
 */
export const RecapMoverSchema = z.object({
  prod: z.string(),
  name: z.string(),
  pct: z.number(),
  current: z.number().int(), // period median effective unit price, cents
  baseline: z.number().int(), // pre-period median, cents
});
export type RecapMover = z.infer<typeof RecapMoverSchema>;

/** The store the user visited most in the period. */
export const RecapTopStoreSchema = z.object({
  store: z.string(), // merchant display
  visits: z.number().int(), // distinct receipts at this store
  spend: z.number().int(), // cents
});
export type RecapTopStore = z.infer<typeof RecapTopStoreSchema>;

/**
 * One "delight" stat ("you bought bananas 47 times"). Structured, not a
 * pre-rendered sentence, so the mobile deck owns the copy + currency formatting
 * (single source of truth) and the value can count up. `kind` selects the
 * sentence template; `unit` hints how the value reads.
 */
export const RecapDelightSchema = z.object({
  kind: z.enum([
    'most-bought', // name x value (times)
    'biggest-haul', // value = a single receipt's total, cents
    'busiest-month', // name = month label, value = receipts (year recap only)
    'stores-visited', // value = distinct stores (year recap only)
  ]),
  name: z.string().optional(),
  // Every kind carries an unsigned integer (times / cents / receipts / stores).
  value: z.number().int().min(0),
  unit: z.enum(['times', 'money', 'receipts', 'stores']).optional(),
});
export type RecapDelight = z.infer<typeof RecapDelightSchema>;

export const ReceiptRecapSchema = z.object({
  period: RecapPeriodSchema,
  /** '2025' (year) or '2025-05' (month): the canonical period key. */
  key: z.string(),
  tier: z.enum(['free', 'premium']),
  /** 'ready' has enough receipts to be fun; 'sparse' degrades to a scan-more
   * nudge instead of empty stats; 'empty' has no eligible receipts in the
   * period. */
  state: z.enum(['ready', 'sparse', 'empty']),
  cur: z.string().length(3),

  // Headline counters: returned for EVERYONE (the free teaser / share hook).
  receiptsScanned: z.number().int(), // distinct eligible receipts in the period
  itemsBought: z.number().int(), // eligible line items in the period
  totalSpend: z.number().int(), // cents, sum of identified line totals
  storesVisited: z.number().int(), // distinct merchants in the period

  // Rich stats (FREE for all tiers); nullable only when the period is too
  // sparse to compute them, never nulled by tier.
  topStore: RecapTopStoreSchema.nullable(),
  topProducts: z.array(TopProductSchema).nullable(),
  savings: SavingsInsightSchema.nullable(),
  /** Personal grocery inflation across the period (year recap only; null for
   * a single month, where an index has no baseline to move from). */
  inflationPct: z.number().nullable(),
  movers: z.array(RecapMoverSchema).nullable(),
  delights: z.array(RecapDelightSchema).nullable(),

  basis: InsightBasisSchema,
});
export type ReceiptRecap = z.infer<typeof ReceiptRecapSchema>;

/**
 * Tunables shared by the engine, the mobile deck, and the fixtures. A recap
 * needs at least this many eligible receipts to be 'ready'; fewer degrades to
 * a 'sparse' scan-more nudge. Movers / top products / delights are capped so
 * the deck stays a tight set of slides.
 */
export const RECAP_MIN_RECEIPTS = 3;
export const RECAP_MAX_MOVERS = 5;
export const RECAP_MAX_TOP_PRODUCTS = 5;
