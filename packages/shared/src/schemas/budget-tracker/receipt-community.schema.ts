import { z } from 'zod';

/**
 * Community prices shared types (Plan 2.5, kept through the reports rebuild).
 *
 * The community read surface now lives INSIDE the receipt reports (the area
 * medians on Stores & Savings and the weekly band on Price History; see
 * `receipt-reports.schema.ts`), so the old dashboard/store-grid/series
 * payload schemas are gone. What remains here are the building blocks the
 * backend gate + cell machinery and the sharing settings still share:
 *
 * - the k-anonymity threshold (display only, never a gate),
 * - the coarse build-your-area progress (decision 6: nearest-25%, never an
 *   invertible raw count),
 * - the geo level + area + access-gate shapes,
 * - one published cell (geo-fallback-resolved).
 *
 * The backend serves ONLY published, k-anonymized aggregates
 * (community_price_rollups); it never exposes a raw contributor count.
 * Access is gated server-side on the data-for-data exchange (decision 8):
 * pooled data is included ONLY when the viewer is currently sharing AND has
 * contributed a legitimate receipt in the last 30 days.
 */

/** Threshold mirrored from the backend, so the app can phrase progress copy.
 * Display only - never a gate. */
export const COMMUNITY_K_THRESHOLD = 20;

/**
 * Build-your-area progress as a COARSE percentage rounded to the nearest 25%
 * (0/25/50/75/100). Kept non-invertible by the rounding so a single new
 * contributor cannot move the value except at a bucket edge. Below k it is
 * capped under 100, so a full 100% always means the area is unlocked.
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
  /** sharing && hasRecentReceipt - the community unlock (decision 8). */
  eligible: z.boolean(),
});
export type CommunityAccess = z.infer<typeof CommunityAccessSchema>;

/** One published cell, geo-fallback-resolved for the viewer's area. Since
 * migration 108 the prices are rates per CANONICAL unit (fractional cents)
 * keyed by the canonical class token ('oz'/'floz'/'ea'). */
export const CommunityPriceCellSchema = z.object({
  level: CommunityGeoLevelSchema, // which geo level published (postal..national)
  median: z.number(), // rate per canonical unit, cents (may be fractional)
  p25: z.number().nullable(),
  p75: z.number().nullable(),
  /** k-anonymity met: always true for a published cell; kept as a flag so the
   * wire contract is self-describing (never the raw contributor count). */
  meetsThreshold: z.boolean(),
  week: z.string(), // 'YYYY-MM-DD' (week start of the published cell)
});
export type CommunityPriceCell = z.infer<typeof CommunityPriceCellSchema>;
