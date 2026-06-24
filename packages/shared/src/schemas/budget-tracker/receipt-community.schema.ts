import { z } from 'zod';

/**
 * Community prices ("Shared Receipts") - the pooled, geo-queryable comparison
 * surface (receipt Plan 2, phase 2.5). The mobile reads these to render "you vs
 * your area": the Community Price Check on product detail, the hero comparison
 * line, the Price Watch over/under badges, and the suppressed-area
 * "build your area" recruiting surface.
 *
 * The backend serves ONLY published, k-anonymized aggregates
 * (community_price_rollups); it never exposes a raw count (published cells carry
 * the coarse `meetsThreshold` flag, not a contributor/sample count), and "build
 * your area" progress is a coarse percentage rounded to the nearest 25%
 * (decision 6, revised 2026-06-19). Access is gated server-side on the
 * data-for-data exchange (decision 8): pooled data is included ONLY when the
 * viewer is currently sharing AND has contributed a legitimate receipt in the
 * last 30 days. A non-eligible member still gets a 200 with `eligible:false`
 * and no pooled data, so the app can render the locked / opt-in state.
 */

/** Threshold mirrored from the backend, so the app can phrase the progress copy
 * ("most of the way to unlocking your area"). Display only - never a gate. */
export const COMMUNITY_K_THRESHOLD = 20;

/**
 * Build-your-area progress as a COARSE percentage rounded to the nearest 25%
 * (0/25/50/75/100). Decision 6 first replaced the raw percentage with a named
 * tier because a fine percentage was invertible to the exact small-area
 * contributor count (with k=20, percent = count * 5); revised 2026-06-19 (owner)
 * back to a percentage, kept non-invertible by the nearest-25% rounding so a
 * single new contributor cannot move the value except at a bucket edge. Below k
 * it is capped under 100, so a full 100% always means the area is unlocked
 * (k reached); an empty local area reports 0, never the always-present national
 * figure. Display only, never a gate.
 */
export const CommunityAreaProgressSchema = z.union([
  z.literal(0),
  z.literal(25),
  z.literal(50),
  z.literal(75),
  z.literal(100),
]);
export type CommunityAreaProgress = z.infer<typeof CommunityAreaProgressSchema>;

export const CommunityGeoLevelSchema = z.enum(['N', 'S', 'C', 'P']);
export type CommunityGeoLevel = z.infer<typeof CommunityGeoLevelSchema>;

export const CommunityAreaSchema = z.object({
  country: z.string().nullable(),
  state: z.string().nullable(),
  city: z.string().nullable(),
  postal: z.string().nullable(),
});
export type CommunityArea = z.infer<typeof CommunityAreaSchema>;

export const CommunityAccessSchema = z.object({
  /** The account-level "share my receipts" toggle is currently on. */
  sharing: z.boolean(),
  /** A legitimate receipt was contributed in the rolling 30-day window. */
  hasRecentReceipt: z.boolean(),
  /** sharing && hasRecentReceipt - the Shared mode unlock (decision 8). */
  eligible: z.boolean(),
});
export type CommunityAccess = z.infer<typeof CommunityAccessSchema>;

/** One published cell, geo-fallback-resolved for the viewer's area. */
export const CommunityPriceCellSchema = z.object({
  level: CommunityGeoLevelSchema, // which geo level published (postal..national)
  median: z.number().int(), // cents
  p25: z.number().int().nullable(),
  p75: z.number().int().nullable(),
  /** k-anonymity met: the cell aggregates >= COMMUNITY_K_THRESHOLD distinct
   * contributors. A coarse flag, NOT the raw contributor/sample count (which
   * would be more disclosure than the "never exposes a raw count" invariant
   * allows); the app renders "based on COMMUNITY_K_THRESHOLD+ shoppers" from it.
   * Always true for a published cell (the backend only publishes k-passing
   * cells); kept as a flag so the wire contract is self-describing. */
  meetsThreshold: z.boolean(),
  week: z.string(), // 'YYYY-MM-DD' (week start of the published cell)
});
export type CommunityPriceCell = z.infer<typeof CommunityPriceCellSchema>;

/** "You vs your area" for one of the viewer's repeat products. The per-user
 * fields (median / count / annual spend) come from a single SQL `GROUP BY`
 * aggregate over `receipt_line_items` (never a raw-row scan into app memory),
 * so the savings-finder and waterfall charts read them directly. */
export const CommunityComparisonItemSchema = z.object({
  prod: z.string(),
  name: z.string(),
  unit: z.string().nullable(),
  level: CommunityGeoLevelSchema,
  communityMedian: z.number().int(), // cents
  p25: z.number().int().nullable(),
  p75: z.number().int().nullable(),
  yourPrice: z.number().int(), // the viewer's latest effective unit price, cents
  yourMedian: z.number().int(), // the viewer's median effective unit price, cents
  yourCount: z.number().int(), // the viewer's purchase count of this product
  yourAnnualSpend: z.number().int(), // annualized spend on this product, cents
  deltaPct: z.number(), // (yourMedian - communityMedian) / communityMedian * 100
  /** k-anonymity met for the community cell behind this comparison (>= k
   * distinct contributors); a coarse flag, never the raw count. */
  meetsThreshold: z.boolean(),
});
export type CommunityComparisonItem = z.infer<
  typeof CommunityComparisonItemSchema
>;

export const CommunitySummarySchema = z.object({
  productsCompared: z.number().int(),
  cheaperThanArea: z.number().int(), // products the viewer pays below the median
  pricierThanArea: z.number().int(),
  avgDeltaPct: z.number(), // average over/under across compared products
  /** The most common geo level across the comparisons, for the hero label. */
  level: CommunityGeoLevelSchema.nullable(),
});
export type CommunitySummary = z.infer<typeof CommunitySummarySchema>;

/** The Shared Receipts panel payload. */
export const CommunityDashboardSchema = z.object({
  access: CommunityAccessSchema,
  /** The viewer's area (from their saved sharing settings). Null when not
   * eligible or no area has been set. */
  area: CommunityAreaSchema.nullable(),
  /** The geo level the comparisons were resolved at (the selected/effective
   * level). Null when not eligible or no comparison was produced. */
  level: CommunityGeoLevelSchema.nullable(),
  /** Geo levels that have published community data for the viewer's products in
   * their area, ordered coarse -> fine (subset of N/S/C/P). Drives the geo
   * selector: levels not present are "still building" and disabled. */
  availableLevels: z.array(CommunityGeoLevelSchema),
  /** Progress toward unlocking the viewer's finest area, as a coarse percentage
   * rounded to the nearest 25% (decision 6, revised 2026-06-19), computed only
   * at the viewer's finest matched geo level. Null unless eligible with a
   * suppressed local area. Coarse on purpose: never a raw count or a fine
   * percentage that could be inverted to one. */
  areaProgressPercent: CommunityAreaProgressSchema.nullable(),
  comparisons: z.array(CommunityComparisonItemSchema),
  summary: CommunitySummarySchema.nullable(),
});
export type CommunityDashboard = z.infer<typeof CommunityDashboardSchema>;

/** One week of the community price series for a product at one geo level. */
export const CommunityWeekPointSchema = z.object({
  week: z.string(), // 'YYYY-MM-DD' (week start, Monday)
  median: z.number().int(), // cents
  p25: z.number().int().nullable(),
  p75: z.number().int().nullable(),
  /** k-anonymity met for this week's published cell (>= k distinct
   * contributors); a coarse flag, never the raw count. */
  meetsThreshold: z.boolean(),
});
export type CommunityWeekPoint = z.infer<typeof CommunityWeekPointSchema>;

/**
 * The weekly community price series for one product, resolved to a single geo
 * level (chart 1, "you vs your area over time"). Read from the published,
 * k-anonymized `community_price_rollups` only, windowed to the recent weeks.
 * `suppressed` is true (and `weeks` empty) when no published cell exists for the
 * requested level / the viewer's area.
 */
export const CommunityProductSeriesSchema = z.object({
  product: z.string(),
  level: CommunityGeoLevelSchema.nullable(),
  unit: z.string().nullable(),
  weeks: z.array(CommunityWeekPointSchema),
  suppressed: z.boolean(),
});
export type CommunityProductSeries = z.infer<
  typeof CommunityProductSeriesSchema
>;

/** The product-detail Community Price Check response. */
export const CommunityProductCheckSchema = z.object({
  eligible: z.boolean(),
  area: CommunityAreaSchema.nullable(),
  cell: CommunityPriceCellSchema.nullable(), // null when suppressed for the area
});
export type CommunityProductCheck = z.infer<typeof CommunityProductCheckSchema>;

/** One product row of the store cheat-sheet (chart 3): the viewer's average
 * unit price at each of their stores, plus the area median. */
export const StoreGridRowSchema = z.object({
  prod: z.string(),
  name: z.string(),
  unit: z.string().nullable(),
  /** store display name -> the viewer's average effective unit price (cents). */
  byStore: z.record(z.string(), z.number().int()),
  /** The community median for the viewer's area (cents); null when suppressed. */
  areaMedian: z.number().int().nullable(),
});
export type StoreGridRow = z.infer<typeof StoreGridRowSchema>;

/**
 * The store cheat-sheet payload (chart 3): the viewer's repeat products against
 * their own stores plus an Area column. Per-store prices are the viewer's own
 * (RLS-scoped) aggregates; `areaMedian` is the community comparison and is gated
 * like the rest of the community surface (`eligible:false` -> no area data).
 */
export const StoreGridSchema = z.object({
  eligible: z.boolean(),
  /** Store display names present across the rows, most-shopped first. */
  stores: z.array(z.string()),
  rows: z.array(StoreGridRowSchema),
});
export type StoreGrid = z.infer<typeof StoreGridSchema>;
