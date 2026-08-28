/**
 * Leftover toolbar period+offset must not be reinterpreted in another unit.
 * Price History yearly + pay-period -10 painted 2016 then 2026; Recap and
 * Spending had the same class of flash in months.
 */

import { describe, it, expect } from 'vitest';
import type { PeriodType } from '@/features/budget-tracker/reports/components/charts/PeriodSelector';
import {
  RECEIPT_RANGED_CHARTS,
  resolveRangedPeriod,
} from './receiptRangedPeriod';

const LEFTOVERS: PeriodType[] = ['payperiod', 'daily'];

describe('resolveRangedPeriod', () => {
  it('Price History: Pay Period / Daily offset -10 becomes this year, not 10 years back', () => {
    for (const leftover of LEFTOVERS) {
      expect(resolveRangedPeriod('receipt-prices', leftover, -10)).toEqual({
        period: 'yearly',
        offset: 0,
      });
    }
  });

  it('Spending: Pay Period / Daily / Weekly offset -10 becomes this month span, not 10 months back', () => {
    for (const leftover of [...LEFTOVERS, 'weekly'] as PeriodType[]) {
      expect(resolveRangedPeriod('receipt-spending', leftover, -10)).toEqual({
        period: 'monthly',
        offset: 0,
      });
    }
  });

  it('Recap: Pay Period / Daily / Weekly / Quarterly offset -10 becomes this month, not 10 months back', () => {
    for (const leftover of [
      ...LEFTOVERS,
      'weekly',
      'quarterly',
    ] as PeriodType[]) {
      expect(resolveRangedPeriod('receipt-recap', leftover, -10)).toEqual({
        period: 'monthly',
        offset: 0,
      });
    }
  });

  it('keeps a supported period and its offset on every ranged receipt report', () => {
    expect(resolveRangedPeriod('receipt-prices', 'monthly', -3)).toEqual({
      period: 'monthly',
      offset: -3,
    });
    expect(resolveRangedPeriod('receipt-prices', 'yearly', -1)).toEqual({
      period: 'yearly',
      offset: -1,
    });
    expect(resolveRangedPeriod('receipt-spending', 'yearly', -2)).toEqual({
      period: 'yearly',
      offset: -2,
    });
    expect(resolveRangedPeriod('receipt-spending', 'quarterly', -1)).toEqual({
      period: 'quarterly',
      offset: -1,
    });
    expect(resolveRangedPeriod('receipt-recap', 'yearly', -1)).toEqual({
      period: 'yearly',
      offset: -1,
    });
    expect(resolveRangedPeriod('receipt-recap', 'monthly', -4)).toEqual({
      period: 'monthly',
      offset: -4,
    });
  });

  it('leaves budget charts and un-ranged receipt reports untouched', () => {
    expect(resolveRangedPeriod('cashflow-bars', 'payperiod', -10)).toEqual({
      period: 'payperiod',
      offset: -10,
    });
    expect(resolveRangedPeriod('insights', 'monthly', -2)).toEqual({
      period: 'monthly',
      offset: -2,
    });
    expect(resolveRangedPeriod('receipt-stores', 'yearly', 0)).toEqual({
      period: 'yearly',
      offset: 0,
    });
    expect(resolveRangedPeriod('receipt-area', 'payperiod', -3)).toEqual({
      period: 'payperiod',
      offset: -3,
    });
  });

  it('every ranged receipt report is in the table', () => {
    expect(Object.keys(RECEIPT_RANGED_CHARTS).sort()).toEqual([
      'receipt-prices',
      'receipt-recap',
      'receipt-spending',
    ]);
  });
});
