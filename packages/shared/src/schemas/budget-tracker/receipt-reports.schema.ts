import { z } from 'zod';

/**
 * Receipt reports (rebuild) - the contract between the report engine
 * (`receipt-reports.compute.ts` / `.service.ts`) and the four receipt reports
 * under Reports: Overview, Spending, Price History, and Stores & Savings.
 *
 * Ground rules the payloads encode:
 * - Money AMOUNTS (spend, totals, savings) are integer cents, unsigned.
 * - Price RATES (per unit / per package) are cents but may be fractional:
 *   a rate is a ratio, not a money amount. Fields carrying rates say so.
 * - Every rate carries its basis (measure class + display unit, or package).
 *   Numbers computed from mixed bases do not exist in this contract.
 * - Every derived number states its window and sample so the UI can disclose
 *   it ("based on 14 purchases over 8 months"). Below-floor computations are
 *   suppressed to a 'building' state, never shipped as a confident number.
 * - Refund/adjustment receipts and held/failed/needs-review parses are
 *   excluded from every number (enforced in the service eligibility query).
 */

// --- shared -----------------------------------------------------------------

export const ReceiptUnitClassSchema = z.enum(['weight', 'volume', 'count']);
export type ReceiptUnitClassValue = z.infer<typeof ReceiptUnitClassSchema>;

/** The typed price basis for one product's aggregates. */
export const ReportPriceBasisSchema = z.object({
  kind: z.enum(['measure', 'package']),
  /** Present when kind = 'measure'. */
  unitClass: ReceiptUnitClassSchema.optional(),
  /** Display unit label ('gal', 'lb', 'each', 'package'). */
  displayUnit: z.string(),
  /** Percent (0-100) of this product's priced purchases on this basis. */
  coveragePct: z.number().int(),
});
export type ReportPriceBasis = z.infer<typeof ReportPriceBasisSchema>;

/** Disclosure footer: what a number is based on. */
export const ReportWindowSchema = z.object({
  receipts: z.number().int(),
  firstDate: z.string().nullable(), // 'YYYY-MM-DD'
  lastDate: z.string().nullable(),
});
export type ReportWindow = z.infer<typeof ReportWindowSchema>;

// --- 1. Overview ------------------------------------------------------------

export const OverviewTileStateSchema = z.enum(['ready', 'building', 'empty']);

export const OverviewMonthSpendSchema = z.object({
  month: z.string(), // 'YYYY-MM'
  totalCents: z.number().int(),
  receipts: z.number().int(),
});
export type OverviewMonthSpend = z.infer<typeof OverviewMonthSpendSchema>;

export const OverviewMoverSchema = z.object({
  prod: z.string(),
  name: z.string(),
  /** Percent change, recent window vs baseline window (same basis). */
  pct: z.number(),
  /** Current typical rate (cents, may be fractional) per displayUnit. */
  rate: z.number(),
  displayUnit: z.string(),
  purchases: z.number().int(),
});
export type OverviewMover = z.infer<typeof OverviewMoverSchema>;

export const ReceiptOverviewReportSchema = z.object({
  cur: z.string().length(3),
  window: ReportWindowSchema,
  /** Calendar-month spend, oldest first, trailing 12 months with data. */
  months: z.array(OverviewMonthSpendSchema),
  thisMonth: z.object({
    month: z.string(),
    totalCents: z.number().int(),
    receipts: z.number().int(),
    /** vs the prior calendar month; null when the prior month has no data. */
    deltaPct: z.number().nullable(),
  }),
  priceTrend: z.object({
    state: OverviewTileStateSchema,
    /** Spend-weighted percent change of repeat products, recent vs baseline.
     * Null unless state = 'ready'. */
    pct: z.number().nullable(),
    /** Products that met the floors and fed the number. */
    products: z.number().int(),
    /** Plain-language description of the comparison window. */
    label: z.string(),
  }),
  potentialSavings: z.object({
    state: OverviewTileStateSchema,
    /** Estimated cents per year if each product were bought at its cheapest
     * observed store (and area median when eligible). Null unless ready. */
    centsPerYear: z.number().int().nullable(),
    products: z.number().int(),
  }),
  /** Top price movers (up or down) that met the trend floors. */
  movers: z.array(OverviewMoverSchema),
});
export type ReceiptOverviewReport = z.infer<typeof ReceiptOverviewReportSchema>;

// --- 2. Spending ------------------------------------------------------------

export const SpendingMonthSchema = z.object({
  month: z.string(), // 'YYYY-MM'
  /** What was actually paid: receipt totals (incl. tax) allocated across the
   * month. Integer cents. */
  totalCents: z.number().int(),
  receipts: z.number().int(),
  /** Department id -> allocated cents. Keys are RECEIPT_DEPARTMENTS ids. */
  byDepartment: z.record(z.string(), z.number().int()),
  /** Store display name -> cents. */
  byStore: z.record(z.string(), z.number().int()),
});
export type SpendingMonth = z.infer<typeof SpendingMonthSchema>;

export const SpendingTotalSchema = z.object({
  key: z.string(), // department id or store name
  label: z.string(),
  totalCents: z.number().int(),
});
export type SpendingTotal = z.infer<typeof SpendingTotalSchema>;

export const ReceiptSpendingReportSchema = z.object({
  cur: z.string().length(3),
  window: ReportWindowSchema,
  months: z.array(SpendingMonthSchema), // oldest first
  /** Legend orders, largest first, across the whole window. */
  departments: z.array(SpendingTotalSchema),
  stores: z.array(SpendingTotalSchema),
});
export type ReceiptSpendingReport = z.infer<typeof ReceiptSpendingReportSchema>;

// --- 3. Price History -------------------------------------------------------

export const PriceTrendSchema = z.object({
  state: z.enum(['ready', 'building']),
  /** Recent typical rate vs baseline typical rate, percent. Null unless ready. */
  pct: z.number().nullable(),
  /** Purchases in the recent / baseline windows (disclosure). */
  recentPurchases: z.number().int(),
  baselinePurchases: z.number().int(),
});
export type PriceTrend = z.infer<typeof PriceTrendSchema>;

export const PriceProductSummarySchema = z.object({
  prod: z.string(),
  name: z.string(),
  department: z.string(),
  basis: ReportPriceBasisSchema,
  purchases: z.number().int(), // conforming purchases
  stores: z.number().int(),
  /** Rates in cents (may be fractional) per basis.displayUnit. */
  latest: z.number(),
  latestDate: z.string(), // 'YYYY-MM-DD'
  typical: z.number(), // median over the trailing 12 months
  best: z.number(),
  bestStore: z.string(),
  bestDate: z.string(),
  trend: PriceTrendSchema,
  /** Integer cents spent on this product in the trailing 12 months. */
  spendCents: z.number().int(),
  /** Distinct printed/normalized names behind this product, most-purchased
   * first, so the UI can nest the receipt-name variants under the product. */
  names: z.array(z.object({ name: z.string(), n: z.number().int() })),
});
export type PriceProductSummary = z.infer<typeof PriceProductSummarySchema>;

export const ReceiptPricesReportSchema = z.object({
  cur: z.string().length(3),
  window: ReportWindowSchema,
  /** Sorted by trailing-12-month spend, largest first; capped server-side
   * (top 50), with `totalProducts` carrying the uncapped match count so the
   * client can say "top 50 of 312" and offer search for the rest. */
  products: z.array(PriceProductSummarySchema),
  /** Products matching the request (after any search filter) BEFORE the cap. */
  totalProducts: z.number().int(),
});
export type ReceiptPricesReport = z.infer<typeof ReceiptPricesReportSchema>;

export const PricePointSchema = z.object({
  date: z.string(), // 'YYYY-MM-DD'
  /** Rate in cents (may be fractional) per the detail's displayUnit. */
  rate: z.number(),
  store: z.string(),
  rcptId: z.string(),
  /** Printed size for the tooltip ("2 gal"), when the line carried one. */
  size: z.string().nullable(),
});
export type PricePoint = z.infer<typeof PricePointSchema>;

export const PriceStoreStatSchema = z.object({
  store: z.string(),
  median: z.number(), // rate, cents, may be fractional
  purchases: z.number().int(),
  lastDate: z.string(),
});
export type PriceStoreStat = z.infer<typeof PriceStoreStatSchema>;

/** Weekly community band, unit-matched and converted to the displayUnit. */
export const CommunityBandWeekSchema = z.object({
  week: z.string(), // 'YYYY-MM-DD' Monday
  median: z.number(),
  p25: z.number().nullable(),
  p75: z.number().nullable(),
});
export type CommunityBandWeek = z.infer<typeof CommunityBandWeekSchema>;

export const ReceiptPriceDetailSchema = z.object({
  prod: z.string(),
  name: z.string(),
  cur: z.string().length(3),
  basis: ReportPriceBasisSchema,
  points: z.array(PricePointSchema), // oldest first, conforming basis only
  /** Index into `points` of the best (cheapest) purchase of THIS series.
   * Computed server-side on raw rates (tie: latest date wins) so the chart's
   * star and the panel's Best stat always name the same purchase; display
   * rounding on the client could pick a different one. */
  bestIdx: z.number().int(),
  /** This product's own evidence (the product basis line): DISTINCT
   * receipts behind `points`, and their first and last dates, all-time and
   * narrowed by the variant filter like the series. Receipts, purchases
   * (`points.length`) and stores (`stores.length`) are three separate
   * numbers: one receipt can hold several purchases of one product (D-123).
   * The list's `ReceiptPricesReport.window` covers every eligible receipt. */
  window: ReportWindowSchema,
  stores: z.array(PriceStoreStatSchema), // most purchases first
  /** Size history for the shrinkflation story (measure basis only). */
  sizes: z.array(
    z.object({
      date: z.string(),
      qty: z.number(),
      unit: z.string(),
    }),
  ),
  /** Community comparison band; null when the viewer is not eligible, the
   * area has no published cells, or the bases do not match. */
  community: z
    .object({
      level: z.enum(['N', 'S', 'C', 'P']),
      weeks: z.array(CommunityBandWeekSchema),
    })
    .nullable(),
});
export type ReceiptPriceDetail = z.infer<typeof ReceiptPriceDetailSchema>;

// --- 4. Stores & Savings ----------------------------------------------------

export const StoreRowStoreSchema = z.object({
  store: z.string(),
  /** Median rate (cents, may be fractional) per the row's displayUnit. */
  median: z.number(),
  purchases: z.number().int(),
});
export type StoreRowStore = z.infer<typeof StoreRowStoreSchema>;

export const StoresRowSchema = z.object({
  prod: z.string(),
  name: z.string(),
  basis: ReportPriceBasisSchema,
  /** Your typical rate across all stores (median, trailing 12 months). */
  yourTypical: z.number(),
  byStore: z.array(StoreRowStoreSchema), // most purchases first
  /** Area median rate for your area (converted to displayUnit); null when
   * not eligible / suppressed / basis mismatch. */
  areaMedian: z.number().nullable(),
  /** Cheapest reliable source: a store with >= 2 purchases, or 'area'. */
  best: z
    .object({
      source: z.string(), // store name or 'area'
      rate: z.number(),
    })
    .nullable(),
  /** Estimated cents/year saved buying this product at `best`, from your
   * actual observed quantities. 0 when you already buy at the best price. */
  potentialCentsPerYear: z.number().int(),
  /** Quantity disclosure ("about 48 gal/year"). */
  quantityLabel: z.string(),
});
export type StoresRow = z.infer<typeof StoresRowSchema>;

/**
 * Community participation state for the report's inline banner:
 * - 'off': not sharing (opt-in invitation)
 * - 'relock': sharing but no eligible receipt in 30 days
 * - 'noarea': sharing but no area set in settings
 * - 'building': eligible, area set, but no published cells for it yet
 * - 'on': area comparisons present
 */
export const CommunityStatusSchema = z.enum([
  'off',
  'relock',
  'noarea',
  'building',
  'on',
]);
export type CommunityStatus = z.infer<typeof CommunityStatusSchema>;

export const ReceiptStoresReportSchema = z.object({
  cur: z.string().length(3),
  window: ReportWindowSchema,
  communityStatus: CommunityStatusSchema,
  /** Build-your-area progress (coarse 0/25/50/75/100) when 'building'. */
  communityProgressPct: z.number().int().nullable(),
  /** Community geo level backing areaMedian values, when status is 'on'. */
  communityLevel: z.enum(['N', 'S', 'C', 'P']).nullable(),
  summary: z.object({
    state: OverviewTileStateSchema,
    potentialCentsPerYear: z.number().int(),
    productsCompared: z.number().int(),
    monthsObserved: z.number().int(),
    mostShopped: z.string().nullable(),
  }),
  stores: z.array(z.string()), // most shopped first
  rows: z.array(StoresRowSchema), // largest potential savings first
});
export type ReceiptStoresReport = z.infer<typeof ReceiptStoresReportSchema>;

// --- 5. Area Prices (the community report) ----------------------------------

/** One product's published price in the viewer's area. Products the viewer
 * does NOT buy appear too: low-receipt users browse their area's prices to
 * plan shopping before they have history of their own. Only taxonomy
 * products are listed (synthetic keys never reach the browse surface). */
export const AreaProductRowSchema = z.object({
  prod: z.string(),
  name: z.string(), // taxonomy display name
  unitClass: ReceiptUnitClassSchema,
  /** Unit the rates below are per: the viewer's own display unit when they
   * buy the product, else the class default ('lb'/'gal'/'each'). */
  displayUnit: z.string(),
  /** Latest published week's area median (cents, may be fractional). */
  median: z.number(),
  /** First vs latest published week within the window; null below the
   * weeks floor. */
  changePct: z.number().nullable(),
  weeksPublished: z.number().int(),
  /** The viewer's own trailing-year typical rate in the same displayUnit;
   * null when they do not buy it (or on a different basis). */
  yourTypical: z.number().nullable(),
});
export type AreaProductRow = z.infer<typeof AreaProductRowSchema>;

export const ReceiptAreaReportSchema = z.object({
  cur: z.string().length(3),
  communityStatus: CommunityStatusSchema,
  communityProgressPct: z.number().int().nullable(),
  /** The geo level actually served (requested if published, else finest). */
  level: z.enum(['N', 'S', 'C', 'P']).nullable(),
  /** Levels with any published cells for this area (drives the selector;
   * missing levels are still building). */
  availableLevels: z.array(z.enum(['N', 'S', 'C', 'P'])),
  /** The viewer's area (from their sharing settings) for labeling. */
  area: z
    .object({
      country: z.string().nullable(),
      state: z.string().nullable(),
      city: z.string().nullable(),
      postal: z.string().nullable(),
    })
    .nullable(),
  summary: z.object({
    state: OverviewTileStateSchema,
    /** Median of the qualifying products' changePct: the area's price
     * change over the published window. Null below the product floor. */
    changePct: z.number().nullable(),
    products: z.number().int(),
    windowWeeks: z.number().int(),
  }),
  products: z.array(AreaProductRowSchema),
});
export type ReceiptAreaReport = z.infer<typeof ReceiptAreaReportSchema>;

/** Weekly area series for one product (the Area Prices chart). */
export const ReceiptAreaSeriesSchema = z.object({
  prod: z.string(),
  name: z.string(),
  level: z.enum(['N', 'S', 'C', 'P']),
  displayUnit: z.string(),
  weeks: z.array(CommunityBandWeekSchema),
  changePct: z.number().nullable(),
  /** The viewer's own typical rate for the dashed reference line; null when
   * they do not buy the product. */
  yourTypical: z.number().nullable(),
});
export type ReceiptAreaSeries = z.infer<typeof ReceiptAreaSeriesSchema>;

// --- floors (shared by engine and tests) ------------------------------------

/** A product's area change needs this many published weeks. */
export const AREA_TREND_MIN_WEEKS = 4;
/** The area summary change needs this many qualifying products. */
export const AREA_SUMMARY_MIN_PRODUCTS = 3;

/** A product needs this many conforming purchases before any trend ships. */
export const REPORT_TREND_MIN_PURCHASES = 4;
/** ...spanning at least this many distinct months. */
export const REPORT_TREND_MIN_MONTHS = 3;
/** Recent window for trend comparisons, days. */
export const REPORT_TREND_RECENT_DAYS = 90;
/** The price-trend tile needs this many qualifying products. */
export const REPORT_TREND_MIN_PRODUCTS = 3;
/** Potential savings needs this much observed history, days. */
export const REPORT_SAVINGS_MIN_SPAN_DAYS = 90;
/** ...and this many purchases of a product. */
export const REPORT_SAVINGS_MIN_PURCHASES = 3;
/** A store must have this many purchases of a product to be a price source. */
export const REPORT_STORE_MIN_PURCHASES = 2;
/** Ignore potential savings below this (cents/year) as noise. */
export const REPORT_SAVINGS_MIN_CENTS = 100;
