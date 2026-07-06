/**
 * receiptMoney: the shared receipt money helpers. Every amount is integer
 * minor units (cents); all conversion goes through NumberUtils (no ad-hoc
 * /100 or *100). Covers display formatting, the dollars<->cents seeding used
 * by the line-items editor controls, and the tolerant parse (empty/garbage ->
 * 0, unsigned).
 */

import { describe, it, expect } from 'vitest';
import { centsToDollars, dollarsToCents, formatCents } from './receiptMoney';

describe('formatCents', () => {
  it('formats cents through NumberUtils and shows a dash for undefined', () => {
    expect(formatCents(450)).toBe('$4.50');
    expect(formatCents(0)).toBe('$0.00');
    expect(formatCents(undefined)).toBe('-');
  });
});

describe('centsToDollars', () => {
  it('seeds an editable dollars field with the currency decimal places', () => {
    expect(centsToDollars(450)).toBe('4.50');
    expect(centsToDollars(430)).toBe('4.30'); // keeps the trailing zero
    expect(centsToDollars(0)).toBe('0.00');
  });
});

describe('dollarsToCents', () => {
  it('parses a dollars string back to unsigned cents', () => {
    expect(dollarsToCents('4.50')).toBe(450);
    expect(dollarsToCents('-4.50')).toBe(450); // stored unsigned
  });

  it('treats empty input as zero', () => {
    expect(dollarsToCents('')).toBe(0);
  });

  it('returns 0 for unparseable input instead of throwing', () => {
    expect(dollarsToCents('not-a-number')).toBe(0);
  });
});
