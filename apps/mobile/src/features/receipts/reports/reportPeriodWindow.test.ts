/**
 * Window math tests for the receipt reports' date range control: bucket
 * aggregation and arrow bounds for Spending, calendar zoom windows for
 * Price History. All over an injected now (no real-clock dependency).
 */

import { describe, it, expect } from 'vitest';
import type { SpendingMonth } from '@my-eb-app/shared/schemas/budget-tracker';
import {
  compactRangeLabel,
  fitZoomForSpan,
  isPriceZoom,
  offsetForDayKey,
  priceWindow,
  spendingWindow,
} from './reportPeriodWindow';

const month = (
  key: string,
  totalCents: number,
  byDepartment: Record<string, number> = { produce: totalCents },
): SpendingMonth => ({
  month: key,
  totalCents,
  receipts: 1,
  byDepartment,
  byStore: { Kroger: totalCents },
});

const NOW = new Date(2026, 6, 24); // July 24, 2026

describe('spendingWindow', () => {
  const months = [
    month('2025-06', 1000),
    month('2025-08', 2000),
    month('2026-06', 3000),
    month('2026-07', 4000),
  ];

  it('monthly: 12 calendar-continuous buckets ending at the current month', () => {
    const w = spendingWindow(months, 'monthly', 0, NOW);
    expect(w.buckets).toHaveLength(12);
    expect(w.buckets[0].key).toBe('2025-08');
    expect(w.buckets[11].key).toBe('2026-07');
    expect(w.buckets[11].totalCents).toBe(4000);
    // Missing months render as zero buckets, never gaps.
    expect(w.buckets[1].totalCents).toBe(0);
    expect(w.rangeLabel).toBe('Aug 2025 to Jul 2026');
    // 2025-06 predates the window, so the back arrow stays live.
    expect(w.canPrev).toBe(true);
    expect(w.canNext).toBe(false);
  });

  it('monthly: a negative offset shifts the window into the past', () => {
    const w = spendingWindow(months, 'monthly', -12, NOW);
    expect(w.buckets[11].key).toBe('2025-07');
    expect(w.buckets[10].key).toBe('2025-06');
    expect(w.buckets[10].totalCents).toBe(1000);
    expect(w.canNext).toBe(true);
  });

  it('quarterly: aggregates months into 8 quarter buckets', () => {
    const w = spendingWindow(months, 'quarterly', 0, NOW);
    expect(w.buckets).toHaveLength(8);
    expect(w.buckets[7].key).toBe('2026-Q3');
    expect(w.buckets[7].label).toBe('Q3 2026');
    expect(w.buckets[7].totalCents).toBe(4000); // July only
    expect(w.buckets[6].totalCents).toBe(3000); // Q2 = June
    expect(w.buckets[7].byDepartment.produce).toBe(4000);
  });

  it('yearly: aggregates months into 5 year buckets', () => {
    const w = spendingWindow(months, 'yearly', 0, NOW);
    expect(w.buckets).toHaveLength(5);
    expect(w.buckets[4].key).toBe('2026');
    expect(w.buckets[4].totalCents).toBe(7000);
    expect(w.buckets[3].totalCents).toBe(3000); // 2025
    expect(w.rangeLabel).toBe('2022 to 2026');
    expect(w.canPrev).toBe(false); // nothing predates 2022
  });

  it('empty series: no navigation anywhere', () => {
    const w = spendingWindow([], 'monthly', 0, NOW);
    expect(w.buckets.every((b) => b.receipts === 0)).toBe(true);
    expect(w.canPrev).toBe(false);
    expect(w.canNext).toBe(false);
  });
});

describe('compactRangeLabel', () => {
  it('shortens years to two digits and tightens the joiner when too long', () => {
    expect(compactRangeLabel('Aug 2025 to Jul 2026')).toBe("Aug '25 - Jul '26");
    expect(compactRangeLabel('Q4 2024 to Q3 2026')).toBe("Q4 '24 - Q3 '26");
    expect(compactRangeLabel('Week of Jul 20, 2026')).toBe(
      "Week of Jul 20, '26",
    );
  });

  it('leaves labels that already fit untouched (owner feedback: a bare year must stay "2026", never "\'26")', () => {
    expect(compactRangeLabel('2026')).toBe('2026');
    expect(compactRangeLabel('2022 to 2026')).toBe('2022 to 2026');
    expect(compactRangeLabel('Jul 2026')).toBe('Jul 2026');
    expect(compactRangeLabel('Q3 2026')).toBe('Q3 2026');
  });
});

describe('priceWindow', () => {
  it('weekly: a Monday-aligned week containing now', () => {
    // July 24, 2026 is a Friday; its week starts Monday July 20.
    const w = priceWindow('weekly', 0, NOW);
    expect(w.startKey).toBe('2026-07-20');
    expect(w.endKeyExclusive).toBe('2026-07-27');
    expect(w.label).toBe('Week of Jul 20, 2026');
  });

  it('weekly: offsets walk whole weeks', () => {
    const w = priceWindow('weekly', -2, NOW);
    expect(w.startKey).toBe('2026-07-06');
    expect(w.endKeyExclusive).toBe('2026-07-13');
  });

  it('monthly and quarterly windows are calendar-aligned', () => {
    expect(priceWindow('monthly', 0, NOW)).toEqual({
      startKey: '2026-07-01',
      endKeyExclusive: '2026-08-01',
      label: 'Jul 2026',
    });
    expect(priceWindow('monthly', -7, NOW)).toEqual({
      startKey: '2025-12-01',
      endKeyExclusive: '2026-01-01',
      label: 'Dec 2025',
    });
    expect(priceWindow('quarterly', 0, NOW)).toEqual({
      startKey: '2026-07-01',
      endKeyExclusive: '2026-10-01',
      label: 'Q3 2026',
    });
    expect(priceWindow('quarterly', -2, NOW)).toEqual({
      startKey: '2026-01-01',
      endKeyExclusive: '2026-04-01',
      label: 'Q1 2026',
    });
  });

  it('yearly windows span the calendar year', () => {
    expect(priceWindow('yearly', -1, NOW)).toEqual({
      startKey: '2025-01-01',
      endKeyExclusive: '2026-01-01',
      label: '2025',
    });
  });
});

describe('isPriceZoom', () => {
  it('accepts the four Price History zooms and rejects leftover budget periods', () => {
    expect(isPriceZoom('weekly')).toBe(true);
    expect(isPriceZoom('monthly')).toBe(true);
    expect(isPriceZoom('quarterly')).toBe(true);
    expect(isPriceZoom('yearly')).toBe(true);
    expect(isPriceZoom('payperiod')).toBe(false);
    expect(isPriceZoom('daily')).toBe(false);
  });
});

describe('offsetForDayKey', () => {
  it('returns the offset whose window contains the day, per zoom', () => {
    // NOW is July 24, 2026.
    expect(offsetForDayKey('monthly', '2026-07-02', NOW)).toBe(0);
    expect(offsetForDayKey('monthly', '2026-02-10', NOW)).toBe(-5);
    expect(offsetForDayKey('quarterly', '2026-02-10', NOW)).toBe(-2);
    expect(offsetForDayKey('yearly', '2024-12-31', NOW)).toBe(-2);
    // July 20 is the Monday of NOW's week; the day before is one week back.
    expect(offsetForDayKey('weekly', '2026-07-20', NOW)).toBe(0);
    expect(offsetForDayKey('weekly', '2026-07-19', NOW)).toBe(-1);
  });

  it('round-trips: the window at the returned offset always contains the key', () => {
    const keys = ['2026-07-24', '2026-01-01', '2025-12-31', '2020-02-29'];
    for (const zoom of ['weekly', 'monthly', 'quarterly', 'yearly'] as const) {
      for (const key of keys) {
        const w = priceWindow(zoom, offsetForDayKey(zoom, key, NOW), NOW);
        expect(w.startKey <= key && key < w.endKeyExclusive).toBe(true);
      }
    }
  });

  it('future or malformed keys fall back to today (offset 0)', () => {
    expect(offsetForDayKey('monthly', '2027-01-01', NOW)).toBe(0);
    expect(offsetForDayKey('monthly', 'not-a-date', NOW)).toBe(0);
  });
});

describe('fitZoomForSpan', () => {
  // NOW is July 24, 2026.
  it('picks the tightest zoom whose window covers the whole span', () => {
    // Same week (Mon Jul 20 to Fri Jul 24): weekly fits.
    expect(fitZoomForSpan('2026-07-20', '2026-07-24', NOW)).toEqual({
      zoom: 'weekly',
      offset: 0,
    });
    // Same month, different weeks: monthly.
    expect(fitZoomForSpan('2026-07-02', '2026-07-24', NOW)).toEqual({
      zoom: 'monthly',
      offset: 0,
    });
    // Jan to Feb: one quarter (Q1, two behind the current Q3).
    expect(fitZoomForSpan('2026-01-10', '2026-02-10', NOW)).toEqual({
      zoom: 'quarterly',
      offset: -2,
    });
    // Feb to Jul crosses quarters: the year window.
    expect(fitZoomForSpan('2026-02-10', '2026-07-10', NOW)).toEqual({
      zoom: 'yearly',
      offset: 0,
    });
  });

  it('a multi-year span falls back to the yearly window of the LATEST purchase', () => {
    expect(fitZoomForSpan('2024-03-01', '2025-11-20', NOW)).toEqual({
      zoom: 'yearly',
      offset: -1,
    });
  });
});

/**
 * Seeded conservation property: for ANY random monthly series and any
 * granularity/offset, the window's buckets must sum to exactly the raw
 * months they cover: aggregation can never create or lose a cent.
 */
describe('spendingWindow conservation (seeded property test)', () => {
  const mulberry32 = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  it('buckets always sum to the covered raw months, to the cent', () => {
    const rand = mulberry32(20260724);
    for (let run = 0; run < 60; run++) {
      // A sparse random series over the five years before NOW.
      const months: SpendingMonth[] = [];
      for (let back = 59; back >= 0; back--) {
        if (rand() < 0.5) continue;
        const d = new Date(NOW.getFullYear(), NOW.getMonth() - back, 1);
        const key = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        const cents = Math.ceil(rand() * 100000);
        months.push(month(key, cents, { produce: cents }));
      }
      const granularity = (['monthly', 'quarterly', 'yearly'] as const)[
        Math.floor(rand() * 3)
      ];
      const offset = -Math.floor(rand() * 12);
      const w = spendingWindow(months, granularity, offset, NOW);

      const inWindow = (key: string) =>
        w.buckets.some((b) => {
          if (granularity === 'monthly') return b.key === key;
          const [y, m] = key.split('-').map(Number);
          if (granularity === 'yearly') return b.key === String(y);
          return b.key === `${y}-Q${Math.floor((m - 1) / 3) + 1}`;
        });
      const expected = months
        .filter((m) => inWindow(m.month))
        .reduce((s, m) => s + m.totalCents, 0);
      const actual = w.buckets.reduce((s, b) => s + b.totalCents, 0);
      expect(actual).toBe(expected);
      // Per-bucket splits conserve their own totals too.
      for (const b of w.buckets) {
        expect(Object.values(b.byDepartment).reduce((s, v) => s + v, 0)).toBe(
          b.totalCents,
        );
        expect(Object.values(b.byStore).reduce((s, v) => s + v, 0)).toBe(
          b.totalCents,
        );
      }
    }
  });
});
