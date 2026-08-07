/**
 * Formatting helpers shared by the receipt reports. Rates are fractional
 * cents per display unit (a ratio, not a money amount); they are rounded to
 * whole cents ONLY at this display edge, through NumberUtils.
 */

import { NumberUtils } from '@my-eb-app/shared';

/** "$2.34/gal", "$0.21/each"; a package basis shows the amount alone. */
export function formatRate(
  rate: number,
  currency: string,
  displayUnit: string,
): string {
  const money = NumberUtils.formatCurrency(Math.round(rate), currency);
  return displayUnit === 'package' ? money : `${money}/${displayUnit}`;
}

export function formatMoney(cents: number, currency: string): string {
  return NumberUtils.formatCurrency(cents, currency);
}

/** Signed percent with one decimal: "+4.2%", "-0.8%". */
export function formatPct(pct: number): string {
  const rounded = Math.round(pct * 10) / 10;
  return `${rounded > 0 ? '+' : ''}${rounded.toFixed(1)}%`;
}

/** 'YYYY-MM' -> 'Apr 2026' with NO Date parsing (avoids UTC off-by-one). */
export function formatMonthKey(month: string): string {
  const [y, m] = month.split('-');
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS_SHORT[idx]} ${y}` : month;
}

/** 'YYYY-MM-DD' -> 'Apr 12' (string split, never a UTC Date shift). */
export function formatDayKey(date: string): string {
  const [, m, d] = date.split('-');
  const idx = Number(m) - 1;
  return idx >= 0 && idx < 12 ? `${MONTHS_SHORT[idx]} ${Number(d)}` : date;
}

/** 'YYYY-MM-DD' -> 'Apr 12, 2026', for ranges that cross a year boundary:
 * "Aug 12 to Aug 4" reads backwards without the years (D-048). */
export function formatDayKeyYear(date: string): string {
  const day = formatDayKey(date);
  return day === date ? date : `${day}, ${date.slice(0, 4)}`;
}

export const MONTHS_SHORT = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];
