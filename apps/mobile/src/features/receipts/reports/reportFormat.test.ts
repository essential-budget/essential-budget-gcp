import { describe, it, expect } from 'vitest';
import {
  formatRate,
  formatPct,
  formatMonthKey,
  formatDayKey,
} from './reportFormat';

describe('reportFormat', () => {
  it('formats a rate with its unit, rounding only at the display edge', () => {
    expect(formatRate(234.375, 'USD', 'gal')).toBe('$2.34/gal');
    expect(formatRate(20.833, 'USD', 'each')).toBe('$0.21/each');
  });

  it('a package rate shows the amount alone', () => {
    expect(formatRate(349, 'USD', 'package')).toBe('$3.49');
  });

  it('formats signed percents with one decimal', () => {
    expect(formatPct(4.25)).toBe('+4.3%');
    expect(formatPct(-0.84)).toBe('-0.8%');
    expect(formatPct(0)).toBe('0.0%');
  });

  it('formats month and day keys with string math (no UTC shift)', () => {
    expect(formatMonthKey('2026-04')).toBe('Apr 2026');
    expect(formatDayKey('2026-04-02')).toBe('Apr 2');
  });
});
