/**
 * Calendar window math for the receipt reports' standard date range control
 * (owner direction 2026-07-24). Pure functions over an injected `now`:
 *
 * - Spending: the period is the BAR GRANULARITY (monthly / quarterly /
 *   yearly buckets aggregated from the server's monthly series), the arrows
 *   shift the window one bucket at a time.
 * - Price History: the period is a calendar ZOOM WINDOW (week / month /
 *   quarter / year) the purchase dots are filtered into.
 *
 * All keys are date-only strings compared lexicographically, so no timezone
 * arithmetic can shift a purchase across a boundary.
 */

import type { SpendingMonth } from '@my-eb-app/shared/schemas/budget-tracker';
import { formatDayKey, formatMonthKey } from './reportFormat';

export type SpendingGranularity = 'monthly' | 'quarterly' | 'yearly';
export type PriceZoom = 'weekly' | 'monthly' | 'quarterly' | 'yearly';

const PRICE_ZOOMS: ReadonlySet<string> = new Set([
  'weekly',
  'monthly',
  'quarterly',
  'yearly',
]);

/** True when `period` is a Price History zoom, not a leftover Pay Period / Daily. */
export function isPriceZoom(period: string): period is PriceZoom {
  return PRICE_ZOOMS.has(period);
}

/** Buckets shown per window, chosen so every window stays readable. */
export const SPENDING_WINDOW_BUCKETS: Record<SpendingGranularity, number> = {
  monthly: 12,
  quarterly: 8,
  yearly: 5,
};

const BUCKET_MONTHS: Record<SpendingGranularity, number> = {
  monthly: 1,
  quarterly: 3,
  yearly: 12,
};

export interface SpendingBucket {
  key: string; // '2026-07' | '2026-Q3' | '2026'
  label: string; // 'Jul 2026' | 'Q3 2026' | '2026'
  totalCents: number;
  receipts: number;
  byDepartment: Record<string, number>;
  byStore: Record<string, number>;
}

export interface SpendingWindow {
  buckets: SpendingBucket[];
  rangeLabel: string;
  canPrev: boolean;
  canNext: boolean;
}

const monthIndex = (key: string): number => {
  const [y, m] = key.split('-').map(Number);
  return y * 12 + (m - 1);
};

const bucketOfMonthIndex = (
  idx: number,
  granularity: SpendingGranularity,
): { key: string; label: string } => {
  const y = Math.floor(idx / 12);
  const m = idx - y * 12; // 0-based
  if (granularity === 'monthly') {
    const key = `${y}-${String(m + 1).padStart(2, '0')}`;
    return { key, label: formatMonthKey(key) };
  }
  if (granularity === 'quarterly') {
    const q = Math.floor(m / 3) + 1;
    return { key: `${y}-Q${q}`, label: `Q${q} ${y}` };
  }
  return { key: String(y), label: String(y) };
};

/**
 * Aggregate the server's sparse monthly series into a calendar-continuous
 * window of buckets ending at `now` shifted by `offset` buckets (offset <= 0
 * walks into the past). Missing periods render as zero buckets, never gaps.
 */
export function spendingWindow(
  months: SpendingMonth[],
  granularity: SpendingGranularity,
  offset: number,
  now: Date,
): SpendingWindow {
  const bucketMonths = BUCKET_MONTHS[granularity];
  const windowBuckets = SPENDING_WINDOW_BUCKETS[granularity];
  const nowIdx = now.getFullYear() * 12 + now.getMonth();
  // Align the end bucket to its calendar boundary, then shift by offset.
  const alignedEnd =
    Math.floor(nowIdx / bucketMonths) * bucketMonths + offset * bucketMonths;
  const startIdx = alignedEnd - (windowBuckets - 1) * bucketMonths;

  const byIndex = new Map(months.map((m) => [monthIndex(m.month), m]));
  const buckets: SpendingBucket[] = [];
  for (let b = 0; b < windowBuckets; b++) {
    const bucketStart = startIdx + b * bucketMonths;
    const id = bucketOfMonthIndex(bucketStart, granularity);
    const bucket: SpendingBucket = {
      key: id.key,
      label: id.label,
      totalCents: 0,
      receipts: 0,
      byDepartment: {},
      byStore: {},
    };
    for (let m = bucketStart; m < bucketStart + bucketMonths; m++) {
      const month = byIndex.get(m);
      if (!month) continue;
      bucket.totalCents += month.totalCents;
      bucket.receipts += month.receipts;
      for (const [k, v] of Object.entries(month.byDepartment)) {
        bucket.byDepartment[k] = (bucket.byDepartment[k] ?? 0) + v;
      }
      for (const [k, v] of Object.entries(month.byStore)) {
        bucket.byStore[k] = (bucket.byStore[k] ?? 0) + v;
      }
    }
    buckets.push(bucket);
  }

  const earliestData = months.length > 0 ? monthIndex(months[0].month) : null;
  return {
    buckets,
    rangeLabel:
      buckets.length > 0
        ? `${buckets[0].label} to ${buckets[buckets.length - 1].label}`
        : '',
    canPrev: earliestData !== null && earliestData < startIdx,
    canNext: offset < 0,
  };
}

/**
 * Compact form for narrow toolbars: two-digit years and a hyphen joiner
 * ("Aug 2025 to Jul 2026" -> "Aug '25 - Jul '26"). Labels that already fit
 * stay untouched, so a bare year renders as "2026", never a cryptic "'26".
 */
export function compactRangeLabel(label: string): string {
  if (label.length <= 14) return label;
  return label.replace(/\b20(\d\d)\b/g, "'$1").replace(' to ', ' - ');
}

export interface PriceWindow {
  /** First day of the window, 'YYYY-MM-DD'. */
  startKey: string;
  /** First day AFTER the window, 'YYYY-MM-DD' (exclusive bound). */
  endKeyExclusive: string;
  label: string;
}

const dayKey = (d: Date): string =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate(),
  ).padStart(2, '0')}`;

/**
 * The calendar window the Price History chart zooms to: the week (Monday
 * start), month, quarter, or year containing `now`, shifted by `offset`
 * periods (offset <= 0 walks into the past).
 */
export function priceWindow(
  zoom: PriceZoom,
  offset: number,
  now: Date,
): PriceWindow {
  if (zoom === 'weekly') {
    const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7) + offset * 7);
    const next = new Date(monday);
    next.setDate(next.getDate() + 7);
    return {
      startKey: dayKey(monday),
      endKeyExclusive: dayKey(next),
      label: `Week of ${formatDayKey(dayKey(monday))}, ${monday.getFullYear()}`,
    };
  }
  if (zoom === 'monthly') {
    const start = new Date(now.getFullYear(), now.getMonth() + offset, 1);
    const next = new Date(start.getFullYear(), start.getMonth() + 1, 1);
    const key = `${start.getFullYear()}-${String(start.getMonth() + 1).padStart(2, '0')}`;
    return {
      startKey: dayKey(start),
      endKeyExclusive: dayKey(next),
      label: formatMonthKey(key),
    };
  }
  if (zoom === 'quarterly') {
    const q = Math.floor(now.getMonth() / 3) + offset;
    const start = new Date(now.getFullYear(), q * 3, 1);
    const next = new Date(start.getFullYear(), start.getMonth() + 3, 1);
    return {
      startKey: dayKey(start),
      endKeyExclusive: dayKey(next),
      label: `Q${Math.floor(start.getMonth() / 3) + 1} ${start.getFullYear()}`,
    };
  }
  const year = now.getFullYear() + offset;
  return {
    startKey: `${year}-01-01`,
    endKeyExclusive: `${year + 1}-01-01`,
    label: String(year),
  };
}

/**
 * Backstop for the offsetForDayKey walk: weekly windows over ~25 years. Any
 * real purchase date lands well inside it; a corrupt date returns offset 0
 * instead of looping.
 */
const MAX_OFFSET_WALK = 1300;

/**
 * The toolbar offset (<= 0) whose window contains `dayKey` ('YYYY-MM-DD'),
 * so a report can open on the most recent period that actually has data. A
 * future or unparseable key returns 0 (the window containing today).
 */
export function offsetForDayKey(
  zoom: PriceZoom,
  dayKey: string,
  now: Date,
): number {
  if (dayKey >= priceWindow(zoom, 0, now).endKeyExclusive) return 0;
  for (let offset = 0; offset >= -MAX_OFFSET_WALK; offset--) {
    if (dayKey >= priceWindow(zoom, offset, now).startKey) return offset;
  }
  return 0;
}

/** Zooms from tightest to widest, the order fitZoomForSpan tries them. */
const ZOOMS_BY_SIZE: PriceZoom[] = ['weekly', 'monthly', 'quarterly', 'yearly'];

/**
 * The tightest zoom + offset whose single window shows the WHOLE span
 * `firstKey..lastKey`, anchored on the window containing `lastKey`. When
 * even a calendar year cannot hold the span (a multi-year history), falls
 * back to the yearly window of the latest purchase; the caller shows a
 * "Showing X of Y purchases" note for the remainder. Drives select-a-product
 * -> see-its-whole-history in Price History.
 */
export function fitZoomForSpan(
  firstKey: string,
  lastKey: string,
  now: Date,
): { zoom: PriceZoom; offset: number } {
  for (const zoom of ZOOMS_BY_SIZE) {
    const offset = offsetForDayKey(zoom, lastKey, now);
    if (priceWindow(zoom, offset, now).startKey <= firstKey) {
      return { zoom, offset };
    }
  }
  return { zoom: 'yearly', offset: offsetForDayKey('yearly', lastKey, now) };
}
