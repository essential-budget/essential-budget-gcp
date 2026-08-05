/**
 * Unit-conversion utility tests (shopping-list + recipes plan, D13; density
 * plan D.1). Within-dimension conversions are exact; cross-dimension bridges
 * volume<->weight only for products carrying a density, and otherwise returns
 * null so the caller coarsens or shows the item unpriced. Pure, no DB.
 */

import { describe, test, expect } from 'bun:test';
import { PRODUCT_TAXONOMY, PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import {
  parseUnit,
  dimensionOf,
  sameDimension,
  convertQuantity,
  convertQuantityWithDensity,
  INGREDIENT_DENSITY_G_PER_ML,
} from '../shopping/unit-conversion';

/** 1 US cup in millilitres, matching VOLUME_BASE_ML.cup. */
const ML_PER_CUP = 236.588;

describe('parseUnit', () => {
  test('canonicalizes volume aliases and plurals', () => {
    expect(parseUnit('gal')?.dimension).toBe('volume');
    expect(parseUnit('gallon')?.unit).toBe('gal');
    expect(parseUnit('gallons')?.unit).toBe('gal'); // plural fallback
    expect(parseUnit('fl oz')?.unit).toBe('floz');
    expect(parseUnit('Tbsp.')?.unit).toBe('tbsp'); // case + trailing period
    expect(parseUnit('cups')?.unit).toBe('cup');
  });

  test('canonicalizes weight aliases; oz is weight, floz is volume', () => {
    expect(parseUnit('oz')?.dimension).toBe('weight');
    expect(parseUnit('floz')?.dimension).toBe('volume');
    expect(parseUnit('lbs')?.unit).toBe('lb');
    expect(parseUnit('kilogram')?.unit).toBe('kg');
  });

  test('counts: each/ct map to ea, dozen has base 12', () => {
    expect(parseUnit('each')?.unit).toBe('ea');
    expect(parseUnit('ct')?.dimension).toBe('count');
    expect(parseUnit('dozen')?.toBase).toBe(12);
  });

  test('unknown units and empty are null', () => {
    expect(parseUnit('bunch')).toBeNull();
    expect(parseUnit('')).toBeNull();
    expect(parseUnit(null)).toBeNull();
    expect(parseUnit(undefined)).toBeNull();
  });
});

describe('dimensionOf / sameDimension', () => {
  test('reports the dimension or null', () => {
    expect(dimensionOf('tbsp')).toBe('volume');
    expect(dimensionOf('kg')).toBe('weight');
    expect(dimensionOf('ea')).toBe('count');
    expect(dimensionOf('xyz')).toBeNull();
  });

  test('sameDimension requires both recognized + matching', () => {
    expect(sameDimension('gal', 'qt')).toBe(true);
    expect(sameDimension('gal', 'lb')).toBe(false);
    expect(sameDimension('bunch', 'ea')).toBe(false); // unknown unit
  });
});

describe('convertQuantity (within-dimension exact)', () => {
  test('volume conversions', () => {
    expect(convertQuantity(1, 'gal', 'qt')).toBeCloseTo(4, 4);
    expect(convertQuantity(2, 'cup', 'floz')).toBeCloseTo(16, 4);
    expect(convertQuantity(1, 'l', 'ml')).toBeCloseTo(1000, 4);
  });

  test('weight conversions', () => {
    expect(convertQuantity(1, 'lb', 'oz')).toBeCloseTo(16, 4);
    expect(convertQuantity(1, 'kg', 'g')).toBeCloseTo(1000, 4);
  });

  test('count conversions', () => {
    expect(convertQuantity(1, 'dozen', 'ea')).toBeCloseTo(12, 4);
    expect(convertQuantity(24, 'ea', 'dozen')).toBeCloseTo(2, 4);
  });

  test('identical parseable unit returns the quantity unchanged', () => {
    expect(convertQuantity(3, 'gal', 'gal')).toBeCloseTo(3, 4);
  });

  test('cross-dimension returns null (needs density we lack, D13)', () => {
    expect(convertQuantity(1, 'cup', 'lb')).toBeNull(); // volume -> weight
    expect(convertQuantity(1, 'gal', 'g')).toBeNull();
    expect(convertQuantity(2, 'ea', 'oz')).toBeNull(); // count -> weight
  });

  test('unknown units return null', () => {
    expect(convertQuantity(1, 'bunch', 'ea')).toBeNull();
    expect(convertQuantity(1, 'cup', 'pinch')).toBeNull();
  });
});

describe('convertQuantityWithDensity (cross-dimension bridge, D.1)', () => {
  test('same-dimension pairs are delegated to convertQuantity unchanged', () => {
    // Identical results whether or not a density exists for the product.
    expect(convertQuantityWithDensity(1, 'gal', 'qt', 'milk')).toBeCloseTo(
      4,
      4,
    );
    expect(convertQuantityWithDensity(1, 'lb', 'oz', 'flour')).toBeCloseTo(
      16,
      4,
    );
    expect(convertQuantityWithDensity(2, 'cup', 'floz', 'mystery')).toBeCloseTo(
      16,
      4,
    );
    expect(convertQuantityWithDensity(1, 'dozen', 'ea', null)).toBeCloseTo(
      12,
      4,
    );
  });

  test('volume to weight matches the published grams-per-cup for every entry', () => {
    // The familiar reference figure for each entry. Kept here rather than
    // derived from the map so the test is an independent statement of the
    // known value, not a restatement of the number under test.
    const KNOWN_GRAMS_PER_CUP: Record<string, number> = {
      water: 236.6, // by definition
      milk: 244, // whole
      'cooking oil': 218, // vegetable / canola
      'olive oil': 216,
      honey: 340,
      flour: 125, // all-purpose, spooned and levelled
      sugar: 200, // granulated white
      rice: 185, // uncooked long grain
      butter: 227, // 2 US sticks
      'ground beef': 225, // raw
    };
    // Every entry must be pinned: adding a density without a known value fails.
    expect(Object.keys(KNOWN_GRAMS_PER_CUP).sort()).toEqual(
      Object.keys(INGREDIENT_DENSITY_G_PER_ML).sort(),
    );
    for (const [prod, grams] of Object.entries(KNOWN_GRAMS_PER_CUP)) {
      const actual = convertQuantityWithDensity(1, 'cup', 'g', prod);
      expect(actual).not.toBeNull();
      // Within half a gram of the reference figure.
      expect(Math.abs((actual as number) - grams)).toBeLessThan(0.5);
    }
  });

  test('weight to volume is the inverse bridge', () => {
    // A pound of flour is about 3.6 cups: 453.592 g at ~125 g per cup.
    expect(INGREDIENT_DENSITY_G_PER_ML.flour * ML_PER_CUP).toBeCloseTo(125, 0);
    expect(convertQuantityWithDensity(1, 'lb', 'cup', 'flour')).toBeCloseTo(
      3.63,
      2,
    );
  });

  test('scales linearly with quantity (the defect this closes)', () => {
    const one = convertQuantityWithDensity(1, 'cup', 'lb', 'flour');
    const three = convertQuantityWithDensity(3, 'cup', 'lb', 'flour');
    expect(one).not.toBeNull();
    expect(three).toBeCloseTo((one as number) * 3, 6);
  });

  test('round-trips within tolerance', () => {
    for (const prod of Object.keys(INGREDIENT_DENSITY_G_PER_ML)) {
      const grams = convertQuantityWithDensity(1, 'cup', 'g', prod);
      expect(grams).not.toBeNull();
      const backToCups = convertQuantityWithDensity(
        grams as number,
        'g',
        'cup',
        prod,
      );
      expect(backToCups).toBeCloseTo(1, 6);
    }
  });

  test('a product with no density entry returns null (today behaviour kept)', () => {
    expect(
      convertQuantityWithDensity(1, 'cup', 'lb', 'pickles and olives'),
    ).toBeNull();
    expect(convertQuantityWithDensity(1, 'cup', 'lb', null)).toBeNull();
    expect(convertQuantityWithDensity(1, 'cup', 'lb', undefined)).toBeNull();
    expect(convertQuantityWithDensity(1, 'cup', 'lb', '')).toBeNull();
  });

  test('a prototype key name is not mistaken for a density', () => {
    expect(
      convertQuantityWithDensity(1, 'cup', 'lb', 'constructor'),
    ).toBeNull();
    expect(convertQuantityWithDensity(1, 'cup', 'lb', 'toString')).toBeNull();
  });

  test('density cannot bridge count, in either direction', () => {
    expect(convertQuantityWithDensity(2, 'ea', 'lb', 'flour')).toBeNull();
    expect(convertQuantityWithDensity(2, 'lb', 'ea', 'flour')).toBeNull();
    expect(convertQuantityWithDensity(2, 'ea', 'cup', 'water')).toBeNull();
  });

  test('unknown units still return null even with a density', () => {
    expect(convertQuantityWithDensity(1, 'pinch', 'lb', 'flour')).toBeNull();
    expect(convertQuantityWithDensity(1, 'cup', 'bunch', 'flour')).toBeNull();
  });
});

describe('INGREDIENT_DENSITY_G_PER_ML (table integrity)', () => {
  const entries = Object.entries(INGREDIENT_DENSITY_G_PER_ML);

  test('the map is not empty', () => {
    expect(entries.length).toBeGreaterThan(0);
  });

  test('every value sits in a plausible 0.2 - 2.0 g/ml band', () => {
    // A typo of one decimal place would ship a 10x price error, so the band is
    // the cheap guard: 0.2 is below puffed cereal, 2.0 is above table salt.
    for (const [prod, density] of entries) {
      expect(Number.isFinite(density)).toBe(true);
      expect(density).toBeGreaterThanOrEqual(0.2);
      expect(density).toBeLessThanOrEqual(2.0);
      // Restate the assertion with the product named, so a failure says which.
      if (density < 0.2 || density > 2.0)
        throw new Error(`${prod} out of band`);
    }
  });

  test('every key is an exact taxonomy v1 canonical product', () => {
    // Prices are matched by product_canonical; a key that is not in the
    // taxonomy is a dead entry that would silently never match.
    expect(PRODUCT_TAXONOMY_VERSION).toBe(1);
    const taxonomy = new Set(PRODUCT_TAXONOMY);
    for (const [prod] of entries) {
      expect(taxonomy.has(prod)).toBe(true);
      // 'other' is the fallback bucket, not a product: pricing anything in it
      // by one density would be wrong for almost everything it holds.
      expect(prod).not.toBe('other');
    }
  });
});
