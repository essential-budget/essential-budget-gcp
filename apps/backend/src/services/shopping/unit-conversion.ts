/**
 * Same-dimension unit conversion (shopping-list + recipes plan, D13).
 *
 * Receipt `unit` is raw free text and NOTHING converted it before this. This
 * utility converts WITHIN a dimension only - volume<->volume, weight<->weight,
 * count<->count. Cross-dimension (e.g. "1 cup flour" priced against flour
 * bought by the pound) needs per-ingredient density we do not have, so it
 * returns null and the caller coarsens to a typical-package estimate or shows
 * the item unpriced. This is why recipe "cost to make" is framed as an estimate.
 *
 * Pure and DB-free, so it is unit-tested directly against known factors.
 */

export type Dimension = 'volume' | 'weight' | 'count';

export interface ParsedUnit {
  /** Canonical unit key (e.g. 'gal', 'lb', 'cup', 'ea'). */
  unit: string;
  dimension: Dimension;
  /** Multiplier to the dimension's base unit (ml for volume, g for weight, each for count). */
  toBase: number;
}

/**
 * Canonical units and their factor to the dimension base. US customary factors
 * (the app is US-only). 'oz' is the WEIGHT ounce; the fluid ounce is 'floz'
 * (the standard disambiguation on receipts and recipes).
 */
const VOLUME_BASE_ML: Record<string, number> = {
  ml: 1,
  l: 1000,
  tsp: 4.92892,
  tbsp: 14.7868,
  floz: 29.5735,
  cup: 236.588,
  pt: 473.176,
  qt: 946.353,
  gal: 3785.41,
};

const WEIGHT_BASE_G: Record<string, number> = {
  mg: 0.001,
  g: 1,
  kg: 1000,
  oz: 28.3495,
  lb: 453.592,
};

const COUNT_BASE_EACH: Record<string, number> = {
  ea: 1,
  pair: 2,
  dozen: 12,
};

/**
 * Free-text aliases -> canonical unit key. Lowercased; both singular and the
 * common plural/abbreviation spellings map here. Anything not listed (and not
 * resolvable by stripping a trailing 's') is treated as unknown.
 */
const UNIT_ALIASES: Record<string, string> = {
  // volume
  ml: 'ml',
  milliliter: 'ml',
  millilitre: 'ml',
  cc: 'ml',
  l: 'l',
  liter: 'l',
  litre: 'l',
  tsp: 'tsp',
  teaspoon: 'tsp',
  t: 'tsp',
  tbsp: 'tbsp',
  tablespoon: 'tbsp',
  tbs: 'tbsp',
  floz: 'floz',
  'fl oz': 'floz',
  'fluid ounce': 'floz',
  cup: 'cup',
  c: 'cup',
  pt: 'pt',
  pint: 'pt',
  qt: 'qt',
  quart: 'qt',
  gal: 'gal',
  gallon: 'gal',
  // weight
  mg: 'mg',
  milligram: 'mg',
  g: 'g',
  gram: 'g',
  gramme: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilo: 'kg',
  oz: 'oz',
  ounce: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  // count
  ea: 'ea',
  each: 'ea',
  ct: 'ea',
  count: 'ea',
  unit: 'ea',
  pc: 'ea',
  pcs: 'ea',
  piece: 'ea',
  pair: 'pair',
  dozen: 'dozen',
  doz: 'dozen',
  dz: 'dozen',
};

function dimensionFor(canonical: string): ParsedUnit | null {
  if (canonical in VOLUME_BASE_ML) {
    return {
      unit: canonical,
      dimension: 'volume',
      toBase: VOLUME_BASE_ML[canonical],
    };
  }
  if (canonical in WEIGHT_BASE_G) {
    return {
      unit: canonical,
      dimension: 'weight',
      toBase: WEIGHT_BASE_G[canonical],
    };
  }
  if (canonical in COUNT_BASE_EACH) {
    return {
      unit: canonical,
      dimension: 'count',
      toBase: COUNT_BASE_EACH[canonical],
    };
  }
  return null;
}

/** Normalize a raw unit string to a lookup key: lowercase, trim, strip periods. */
function normalizeRaw(raw: string): string {
  return raw.toLowerCase().trim().replace(/\./g, '').replace(/\s+/g, ' ');
}

/**
 * Parse a free-text unit into its canonical form + dimension, or null when
 * unrecognized. Tolerates plurals (drops a trailing 's' as a fallback).
 */
export function parseUnit(raw: string | null | undefined): ParsedUnit | null {
  if (!raw) return null;
  const key = normalizeRaw(raw);
  if (!key) return null;

  let canonical = UNIT_ALIASES[key];
  // Fallback: strip a trailing plural 's' ("gallons" -> "gallon", "cups" -> "cup").
  if (!canonical && key.endsWith('s')) {
    canonical = UNIT_ALIASES[key.slice(0, -1)];
  }
  if (!canonical) return null;

  return dimensionFor(canonical);
}

/** The dimension of a raw unit, or null when unrecognized. */
export function dimensionOf(raw: string | null | undefined): Dimension | null {
  return parseUnit(raw)?.dimension ?? null;
}

/** True only when both units are recognized and share a dimension. */
export function sameDimension(
  a: string | null | undefined,
  b: string | null | undefined,
): boolean {
  const pa = parseUnit(a);
  const pb = parseUnit(b);
  return pa !== null && pb !== null && pa.dimension === pb.dimension;
}

/**
 * Convert `qty` from `fromRaw` units to `toRaw` units within the same
 * dimension. Returns null when either unit is unrecognized or they are
 * cross-dimension (D13: the caller then coarsens or shows unpriced).
 */
export function convertQuantity(
  qty: number,
  fromRaw: string | null | undefined,
  toRaw: string | null | undefined,
): number | null {
  const from = parseUnit(fromRaw);
  const to = parseUnit(toRaw);
  if (!from || !to) return null;
  if (from.dimension !== to.dimension) return null;
  return (qty * from.toBase) / to.toBase;
}
