/**
 * Unit Tests: normalizeFrequency
 *
 * Covers every string each producer can emit (receipt plan 1, section 4
 * item 1): usePlannerMode.ts, Plaid recurring streams, and
 * compare-budget.deterministic.ts.
 */

import { describe, it, expect } from 'vitest';
import { normalizeFrequency } from './frequency';

describe('normalizeFrequency', () => {
  describe('usePlannerMode vocabulary (the original bug)', () => {
    it("'weekly' → weekly", () => {
      expect(normalizeFrequency('weekly')).toBe('weekly');
    });
    it("'bi-weekly' → biweekly", () => {
      expect(normalizeFrequency('bi-weekly')).toBe('biweekly');
    });
    it("'every 2 weeks' → biweekly", () => {
      expect(normalizeFrequency('every 2 weeks')).toBe('biweekly');
    });
    it("'every 3 weeks' → biweekly (21 days, nearest period)", () => {
      expect(normalizeFrequency('every 3 weeks')).toBe('biweekly');
    });
    it("'every 4 weeks' → monthly (28 days, nearest period)", () => {
      expect(normalizeFrequency('every 4 weeks')).toBe('monthly');
    });
    it("'every 6 weeks' → monthly (42 days, nearest period)", () => {
      expect(normalizeFrequency('every 6 weeks')).toBe('monthly');
    });
    it("'monthly' → monthly", () => {
      expect(normalizeFrequency('monthly')).toBe('monthly');
    });
    it("'quarterly' → quarterly", () => {
      expect(normalizeFrequency('quarterly')).toBe('quarterly');
    });
    it("'yearly' → annually", () => {
      expect(normalizeFrequency('yearly')).toBe('annually');
    });
    it("'every 2 months' → monthly (60 days, ties to shorter period)", () => {
      expect(normalizeFrequency('every 2 months')).toBe('monthly');
    });
    it("'every 4 months' → quarterly (120 days, nearest period)", () => {
      expect(normalizeFrequency('every 4 months')).toBe('quarterly');
    });
    it("'every 6 months' → quarterly (180 days, nearest period)", () => {
      expect(normalizeFrequency('every 6 months')).toBe('quarterly');
    });
    it("'every 24 months' → annually", () => {
      expect(normalizeFrequency('every 24 months')).toBe('annually');
    });
    it("'daily' → daily", () => {
      expect(normalizeFrequency('daily')).toBe('daily');
    });
  });

  describe('Plaid recurring-stream vocabulary (uppercase)', () => {
    it.each([
      ['WEEKLY', 'weekly'],
      ['BIWEEKLY', 'biweekly'],
      ['SEMI_MONTHLY', 'semi_monthly'],
      ['MONTHLY', 'monthly'],
      ['ANNUALLY', 'annually'],
    ])("'%s' → %s", (input, expected) => {
      expect(normalizeFrequency(input)).toBe(expected);
    });
  });

  describe('backend matcher vocabulary (already canonical)', () => {
    it.each([
      'daily',
      'weekly',
      'biweekly',
      'semi_monthly',
      'monthly',
      'quarterly',
      'annually',
      'unknown',
    ])("'%s' is a fixed point", (canonical) => {
      expect(
        normalizeFrequency(
          canonical === 'unknown' ? 'no-such-frequency' : canonical,
        ),
      ).toBe(canonical);
    });
  });

  describe('synonyms and formatting tolerance', () => {
    it("'semi-monthly' and 'semimonthly' → semi_monthly", () => {
      expect(normalizeFrequency('semi-monthly')).toBe('semi_monthly');
      expect(normalizeFrequency('semimonthly')).toBe('semi_monthly');
    });
    it("'annual' → annually", () => {
      expect(normalizeFrequency('annual')).toBe('annually');
    });
    it('trims and collapses whitespace', () => {
      expect(normalizeFrequency('  every  2   weeks ')).toBe('biweekly');
      expect(normalizeFrequency(' Monthly ')).toBe('monthly');
    });
    it("'every 1 week' → weekly, 'every 1 month' → monthly", () => {
      expect(normalizeFrequency('every 1 week')).toBe('weekly');
      expect(normalizeFrequency('every 1 month')).toBe('monthly');
    });
    it("'every 1 year' → annually", () => {
      expect(normalizeFrequency('every 1 year')).toBe('annually');
    });
  });

  describe('unknown handling (never throws)', () => {
    it.each([
      null,
      undefined,
      '',
      'garbage',
      'every banana weeks',
      'every 0 weeks',
    ])('%s → unknown', (input) => {
      expect(normalizeFrequency(input as string | null | undefined)).toBe(
        'unknown',
      );
    });
  });
});
