/**
 * Shared period+offset resolution for the ranged receipt reports. The Reports
 * toolbar keeps one period and offset across charts; a leftover Pay Period
 * offset is in pay-periods, not years or months. Applying it to Price
 * History's yearly fallback painted 2016 for 2026 purchases. Each report
 * (and ChartsPage) must resolve on render, not after a coerce effect.
 */

import type { PeriodType } from '@/features/budget-tracker/reports/components/charts/PeriodSelector';

export const RECEIPT_RANGED_CHARTS: Record<
  string,
  { periods: PeriodType[]; fallback: PeriodType }
> = {
  'receipt-recap': { periods: ['monthly', 'yearly'], fallback: 'monthly' },
  'receipt-spending': {
    periods: ['monthly', 'quarterly', 'yearly'],
    fallback: 'monthly',
  },
  'receipt-prices': {
    periods: ['weekly', 'monthly', 'quarterly', 'yearly'],
    fallback: 'yearly',
  },
};

/**
 * Period + offset the current chart can actually render. Unsupported leftovers
 * (Pay Period, Daily, or a zoom the report does not offer) snap to that
 * report's fallback at offset 0 so the first paint matches the data.
 */
export function resolveRangedPeriod(
  chartId: string,
  period: PeriodType,
  offset: number,
): { period: PeriodType; offset: number } {
  const ranged = RECEIPT_RANGED_CHARTS[chartId];
  if (ranged && !ranged.periods.includes(period)) {
    return { period: ranged.fallback, offset: 0 };
  }
  return { period, offset };
}
