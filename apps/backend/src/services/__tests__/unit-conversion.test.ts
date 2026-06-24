/**
 * Unit-conversion utility tests (shopping-list + recipes plan, D13).
 * Within-dimension conversions are exact; cross-dimension and unknown units
 * return null so the caller coarsens or shows the item unpriced. Pure, no DB.
 */

import { describe, test, expect } from 'bun:test';
import {
  parseUnit,
  dimensionOf,
  sameDimension,
  convertQuantity,
} from '../shopping/unit-conversion';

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
