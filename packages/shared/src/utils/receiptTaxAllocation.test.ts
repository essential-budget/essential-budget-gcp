/**
 * Unit Tests: D12 tax allocation math (receipt plan 1, 7.9).
 * Taxable-only rate, proportional fallback labeled as estimate, and
 * VAT-inclusive handling.
 */

import { describe, it, expect } from 'vitest';
import {
  computeTaxAllocation,
  formatRate,
  isVatInclusiveCountry,
} from './receiptTaxAllocation';

function line(
  id: string,
  tot: number,
  opts: { disc?: boolean; taxable?: boolean | null; ded?: boolean } = {},
) {
  return {
    id,
    tot,
    disc: opts.disc ?? false,
    taxable: opts.taxable ?? null,
    ded: opts.ded ?? false,
  };
}

describe('computeTaxAllocation', () => {
  it('taxable-coded lines carry the whole tax at the effective rate', () => {
    // 8.1% on the 2 taxable lines (899 + 1249 = 2148); milk is tax-free
    const allocation = computeTaxAllocation({
      taxAmount: 174,
      storeCountry: 'US',
      lines: [
        line('milk', 348, { taxable: false }),
        line('paper', 899, { taxable: true, ded: true }),
        line('cable', 1249, { taxable: true, ded: true }),
      ],
    });
    expect(allocation.isEstimate).toBe(false);
    expect(allocation.vatInclusive).toBe(false);
    expect(allocation.effectiveRate).toBeCloseTo(174 / 2148, 5);
    expect(allocation.taxByLineId.get('milk')).toBe(0);
    // Shares split proportionally and cover (modulo rounding) the tax
    const paperShare = allocation.taxByLineId.get('paper')!;
    const cableShare = allocation.taxByLineId.get('cable')!;
    expect(paperShare + cableShare).toBeGreaterThanOrEqual(173);
    expect(paperShare + cableShare).toBeLessThanOrEqual(175);
    expect(allocation.deductibleSubtotal).toBe(899 + 1249);
    expect(allocation.deductibleTax).toBe(paperShare + cableShare);
  });

  it('no printed codes: proportional across ALL lines and labeled estimate', () => {
    const allocation = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: [line('a', 500, { ded: true }), line('b', 500)],
    });
    expect(allocation.isEstimate).toBe(true);
    expect(allocation.taxByLineId.get('a')).toBe(50);
    expect(allocation.taxByLineId.get('b')).toBe(50);
    expect(allocation.deductibleTax).toBe(50);
  });

  it('discount lines are excluded from allocation', () => {
    const allocation = computeTaxAllocation({
      taxAmount: 80,
      storeCountry: 'US',
      lines: [
        line('item', 1000, { taxable: true, ded: true }),
        line('coupon', 200, { disc: true }),
      ],
    });
    expect(allocation.taxByLineId.get('item')).toBe(80);
    expect(allocation.taxByLineId.has('coupon')).toBe(false);
  });

  it('VAT-inclusive receipts deduct the line total as-is; tax is informational', () => {
    const allocation = computeTaxAllocation({
      taxAmount: 320,
      storeCountry: 'DE',
      lines: [line('item', 1999, { ded: true })],
    });
    expect(allocation.vatInclusive).toBe(true);
    expect(allocation.deductibleSubtotal).toBe(1999);
    expect(allocation.deductibleTax).toBe(0);
    expect(allocation.effectiveRate).toBeNull();
  });

  it('zero tax yields a null rate and zero shares', () => {
    const allocation = computeTaxAllocation({
      taxAmount: 0,
      storeCountry: 'US',
      lines: [line('a', 500, { taxable: true })],
    });
    expect(allocation.effectiveRate).toBeNull();
    expect(allocation.taxByLineId.get('a')).toBe(0);
  });
});

describe('computeTaxAllocation - exact conservation (reconciliation)', () => {
  const sumShares = (a: ReturnType<typeof computeTaxAllocation>) =>
    [...a.taxByLineId.values()].reduce((s, v) => s + v, 0);

  it('three equal lines: 100c reconciles to exactly 100 (not 99)', () => {
    const a = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: [line('x', 100), line('y', 100), line('z', 100)],
    });
    expect(sumShares(a)).toBe(100);
  });

  it('six equal lines: 100c reconciles to exactly 100 (not 102)', () => {
    const a = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: Array.from({ length: 6 }, (_, i) => line(`l${i}`, 100)),
    });
    expect(sumShares(a)).toBe(100);
  });

  it('single line carries the whole tax exactly', () => {
    const a = computeTaxAllocation({
      taxAmount: 137,
      storeCountry: 'US',
      lines: [line('solo', 500, { taxable: true })],
    });
    expect(a.taxByLineId.get('solo')).toBe(137);
    expect(sumShares(a)).toBe(137);
  });

  it('no lines: nothing to allocate, no shares produced', () => {
    const a = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: [],
    });
    expect(a.taxByLineId.size).toBe(0);
    expect(sumShares(a)).toBe(0);
  });

  it('zero-base (taxable lines all total 0) splits the tax instead of dropping it', () => {
    const a = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: [line('a', 0, { taxable: true }), line('b', 0, { taxable: true })],
    });
    expect(sumShares(a)).toBe(100); // tax not silently lost
    expect(a.isEstimate).toBe(true);
    expect(a.effectiveRate).toBeNull();
  });

  it('zero-base odd split still conserves (100c over 3 lines)', () => {
    const a = computeTaxAllocation({
      taxAmount: 100,
      storeCountry: 'US',
      lines: [
        line('a', 0, { taxable: true }),
        line('b', 0, { taxable: true }),
        line('c', 0, { taxable: true }),
      ],
    });
    expect(sumShares(a)).toBe(100);
  });
});

describe('isVatInclusiveCountry', () => {
  it('US/CA print tax-exclusive prices; unknown defaults exclusive', () => {
    expect(isVatInclusiveCountry('US')).toBe(false);
    expect(isVatInclusiveCountry('CA')).toBe(false);
    expect(isVatInclusiveCountry(undefined)).toBe(false);
  });
  it('elsewhere is VAT-inclusive', () => {
    expect(isVatInclusiveCountry('DE')).toBe(true);
    expect(isVatInclusiveCountry('GB')).toBe(true);
  });
});

describe('formatRate', () => {
  it('formats and null-guards', () => {
    expect(formatRate(0.081)).toBe('8.1%');
    expect(formatRate(null)).toBe('-');
  });
});
