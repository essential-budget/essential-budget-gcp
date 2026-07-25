import { describe, it, expect } from 'vitest';
import {
  normalizeReceiptUnit,
  priceReceiptLine,
  dominantBasis,
  pickDisplayUnit,
  basisKey,
  type ReceiptLinePricing,
} from './receiptUnits';

describe('normalizeReceiptUnit', () => {
  it('collapses aliases and casing onto one token', () => {
    for (const raw of ['gal', 'GAL', 'Gallon', 'gallons', ' gal. ']) {
      const nu = normalizeReceiptUnit(raw);
      expect(nu?.token).toBe('gal');
      expect(nu?.class).toBe('volume');
      expect(nu?.canonicalPerPrinted).toBe(128);
    }
  });

  it('keeps weight and volume ounces distinct', () => {
    expect(normalizeReceiptUnit('oz')?.class).toBe('weight');
    expect(normalizeReceiptUnit('fl oz')?.class).toBe('volume');
  });

  it('returns null for unknown units and packs (accuracy over coverage)', () => {
    expect(normalizeReceiptUnit('pk')).toBeNull();
    expect(normalizeReceiptUnit('pack')).toBeNull();
    expect(normalizeReceiptUnit('bunch')).toBeNull();
    expect(normalizeReceiptUnit(null)).toBeNull();
    expect(normalizeReceiptUnit('')).toBeNull();
  });

  it('converts metric to canonical', () => {
    expect(normalizeReceiptUnit('kg')?.canonicalPerPrinted).toBeCloseTo(35.274);
    expect(normalizeReceiptUnit('l')?.canonicalPerPrinted).toBeCloseTo(33.814);
  });
});

describe('priceReceiptLine', () => {
  it('prices a measured line per canonical unit from the total', () => {
    // 2 gal of milk for $6.98 -> 256 fl oz -> ~2.727 cents/fl oz
    const p = priceReceiptLine({
      qty: 2,
      unit: 'gal',
      unitPriceCents: null,
      totalCents: 698,
    });
    expect(p?.basis).toEqual({ kind: 'measure', unitClass: 'volume' });
    expect(p?.rate).toBeCloseTo(698 / 256);
    expect(p?.quantity).toBeCloseTo(256);
  });

  it('a 1-gal and a 2-gal purchase of the same product produce the SAME rate', () => {
    // The exact scenario the old effectivePrice got wrong (2x jump).
    const oneGal = priceReceiptLine({
      qty: 1,
      unit: 'gal',
      unitPriceCents: null,
      totalCents: 349,
    });
    const twoGal = priceReceiptLine({
      qty: 2,
      unit: 'gal',
      unitPriceCents: null,
      totalCents: 698,
    });
    expect(oneGal?.rate).toBeCloseTo(twoGal!.rate);
  });

  it('uses a printed unit price when quantity is missing', () => {
    // $2.49/lb printed, no qty -> per-oz rate
    const p = priceReceiptLine({
      qty: null,
      unit: 'lb',
      unitPriceCents: 249,
      totalCents: 618,
    });
    expect(p?.basis).toEqual({ kind: 'measure', unitClass: 'weight' });
    expect(p?.rate).toBeCloseTo(249 / 16);
    // implied quantity: (618/249) lb in oz
    expect(p?.quantity).toBeCloseTo((618 / 249) * 16);
  });

  it('falls back to the package basis for unknown units', () => {
    const p = priceReceiptLine({
      qty: 2,
      unit: 'pk',
      unitPriceCents: null,
      totalCents: 500,
    });
    expect(p?.basis).toEqual({ kind: 'package' });
    expect(p?.rate).toBe(250);
    expect(p?.quantity).toBe(2);
  });

  it('treats a fractional quantity without a unit as one package', () => {
    const p = priceReceiptLine({
      qty: 1.42,
      unit: null,
      unitPriceCents: null,
      totalCents: 423,
    });
    expect(p?.basis).toEqual({ kind: 'package' });
    expect(p?.rate).toBe(423);
    expect(p?.quantity).toBe(1);
  });

  it('counted items price per each', () => {
    const p = priceReceiptLine({
      qty: 12,
      unit: 'ct',
      unitPriceCents: null,
      totalCents: 360,
    });
    expect(p?.basis).toEqual({ kind: 'measure', unitClass: 'count' });
    expect(p?.rate).toBe(30);
  });

  it('returns null for zero or negative totals', () => {
    expect(
      priceReceiptLine({
        qty: 1,
        unit: 'ea',
        unitPriceCents: null,
        totalCents: 0,
      }),
    ).toBeNull();
  });
});

describe('dominantBasis', () => {
  const pricingOf = (p: ReceiptLinePricing | null) => p;

  it('picks the most common basis and reports coverage', () => {
    const volume: ReceiptLinePricing = {
      basis: { kind: 'measure', unitClass: 'volume' },
      rate: 3,
      quantity: 128,
    };
    const pkg: ReceiptLinePricing = {
      basis: { kind: 'package' },
      rate: 349,
      quantity: 1,
    };
    const result = dominantBasis([volume, volume, volume, pkg], pricingOf);
    expect(result?.key).toBe('measure:volume');
    expect(result?.conforming).toHaveLength(3);
    expect(result?.coveragePct).toBe(75);
  });

  it('prefers measure over package on a tie', () => {
    const weight: ReceiptLinePricing = {
      basis: { kind: 'measure', unitClass: 'weight' },
      rate: 10,
      quantity: 16,
    };
    const pkg: ReceiptLinePricing = {
      basis: { kind: 'package' },
      rate: 500,
      quantity: 1,
    };
    const result = dominantBasis([pkg, weight], pricingOf);
    expect(result?.basis.kind).toBe('measure');
  });

  it('returns null when nothing is priceable', () => {
    expect(dominantBasis([null, null], pricingOf)).toBeNull();
  });
});

describe('pickDisplayUnit', () => {
  it('uses the most common printed unit of the class', () => {
    const du = pickDisplayUnit(['gal', 'gal', 'fl oz', null], 'volume');
    expect(du.label).toBe('gal');
    expect(du.canonicalPerPrinted).toBe(128);
  });

  it('ignores units of a different class', () => {
    const du = pickDisplayUnit(['lb', 'lb'], 'volume');
    expect(du.label).toBe('fl oz');
    expect(du.canonicalPerPrinted).toBe(1);
  });
});

describe('basisKey', () => {
  it('is stable per basis', () => {
    expect(basisKey({ kind: 'measure', unitClass: 'weight' })).toBe(
      'measure:weight',
    );
    expect(basisKey({ kind: 'package' })).toBe('package');
  });
});

/**
 * Seeded property tests (accuracy hardening, 2026-07-24): several hundred
 * randomized lines through the pricing rules, asserting the invariants that
 * make every report's numbers trustworthy. The generator is a deterministic
 * PRNG (mulberry32, fixed seed), so a failure always reproduces.
 */
describe('pricing invariants (seeded property tests)', () => {
  const mulberry32 = (seed: number) => () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const UNIT_POOL = [
    'gal',
    'GAL',
    'gallon',
    'fl oz',
    'floz',
    'oz',
    'OZ',
    'lb',
    'lbs',
    'kg',
    'g',
    'ml',
    'l',
    'ct',
    'each',
    'ea',
    'pk',
    // Junk the parser must refuse, never misprice.
    'bunch',
    'xyz',
    '',
    null,
  ] as const;

  const rand = mulberry32(20260724);
  const cases = Array.from({ length: 500 }, () => ({
    qty:
      rand() < 0.2
        ? null
        : rand() < 0.15
          ? -Math.ceil(rand() * 5)
          : Math.round(rand() * 640) / 10 || 1,
    unit: UNIT_POOL[Math.floor(rand() * UNIT_POOL.length)] as string | null,
    unitPriceCents: rand() < 0.5 ? null : Math.ceil(rand() * 2000),
    totalCents: Math.ceil(rand() * 10000),
  }));

  it('every priced line is internally consistent', () => {
    for (const line of cases) {
      const pricing = priceReceiptLine(line);
      // totalCents > 0 in every generated case, so pricing always exists.
      expect(pricing).not.toBeNull();
      const p = pricing!;
      expect(Number.isFinite(p.rate)).toBe(true);
      expect(p.rate).toBeGreaterThan(0);
      expect(p.quantity).toBeGreaterThan(0);
      const nu = normalizeReceiptUnit(line.unit);
      if (p.basis.kind === 'measure') {
        // A measure basis is only ever derived from a recognized unit, and
        // its class matches that unit's class.
        expect(nu).not.toBeNull();
        expect(p.basis.unitClass).toBe(nu!.class);
        if (line.qty != null && line.qty > 0) {
          // rate * canonical quantity reproduces the money paid (float
          // epsilon only; money itself stays integer cents upstream).
          expect(p.rate * p.quantity).toBeCloseTo(line.totalCents, 6);
          expect(p.quantity).toBeCloseTo(line.qty * nu!.canonicalPerPrinted, 6);
        }
      } else {
        // Package pricing conserves money exactly across whole packs.
        expect(p.rate * p.quantity).toBeCloseTo(line.totalCents, 6);
        expect(Number.isInteger(p.quantity)).toBe(true);
      }
      // An unrecognized unit can NEVER produce a measure basis.
      if (!nu) expect(p.basis.kind).toBe('package');
    }
  });

  it('dominantBasis never mixes bases and reports honest coverage', () => {
    // Group the random lines into synthetic "products" of 5 purchases.
    for (let i = 0; i + 5 <= cases.length; i += 5) {
      const purchases = cases.slice(i, i + 5);
      const result = dominantBasis(purchases, (l) => priceReceiptLine(l));
      expect(result).not.toBeNull();
      const { basis, conforming, coveragePct } = result!;
      const key = basisKey(basis);
      // Every conforming item's own pricing matches the dominant basis.
      for (const item of conforming) {
        expect(basisKey(priceReceiptLine(item)!.basis)).toBe(key);
      }
      // Coverage is the conforming share of PRICED lines, in (0, 100].
      expect(coveragePct).toBeGreaterThan(0);
      expect(coveragePct).toBeLessThanOrEqual(100);
      expect(conforming.length).toBeGreaterThan(0);
      expect(conforming.length).toBeLessThanOrEqual(purchases.length);
    }
  });

  it('canonical conversion factors are the physical constants', () => {
    expect(normalizeReceiptUnit('gal')!.canonicalPerPrinted).toBe(128);
    expect(normalizeReceiptUnit('l')!.canonicalPerPrinted).toBeCloseTo(
      33.814,
      2,
    );
    expect(normalizeReceiptUnit('lb')!.canonicalPerPrinted).toBe(16);
    expect(normalizeReceiptUnit('kg')!.canonicalPerPrinted).toBeCloseTo(
      35.274,
      2,
    );
    expect(normalizeReceiptUnit('each')!.canonicalPerPrinted).toBe(1);
  });
});
