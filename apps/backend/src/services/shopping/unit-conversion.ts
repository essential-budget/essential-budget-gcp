/**
 * Unit conversion (shopping-list + recipes plan, D13; density plan D.1).
 *
 * Receipt `unit` is raw free text and NOTHING converted it before this.
 * `convertQuantity` converts WITHIN a dimension only - volume<->volume,
 * weight<->weight, count<->count - and returns null across dimensions.
 *
 * `convertQuantityWithDensity` bridges volume<->weight for the products in
 * `INGREDIENT_DENSITY_G_PER_ML`, which is what "1 cup flour" priced against
 * flour bought by the pound needs. Coverage is deliberately partial: a product
 * with no density entry still returns null and the caller coarsens to a
 * typical-package estimate or shows the item unpriced. Count never bridges
 * (that needs a per-item average weight, a different table with much wider
 * variance). This is why recipe "cost to make" stays framed as an estimate.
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

/**
 * Ingredient density in GRAMS PER MILLILITRE, keyed by canonical product
 * (`PRODUCT_TAXONOMY` at taxonomy version 1 - the same key space every price
 * lookup uses, so a product absent here keeps today's behaviour exactly).
 *
 * Grams per millilitre is the physical quantity, deliberately not
 * grams-per-cup: cup is one of nine volume units `VOLUME_BASE_ML` already
 * handles, and storing g/ml lets those factors do the rest without privileging
 * a unit. The comment on each entry gives the familiar per-cup figure it
 * encodes (1 US cup = 236.588 ml), which is what the tests pin.
 *
 * Coverage is deliberately partial: an entry is added only where the density
 * is well established and low variance. Anything contested is left out, where
 * the honest whole-package fallback already lives. Two table-driven tests
 * guard the map - every value must sit in a plausible band, and every key must
 * be a real taxonomy v1 key, so neither a typo'd number nor a drifted key can
 * ship.
 */
export const INGREDIENT_DENSITY_G_PER_ML: Record<string, number> = {
  // Liquids
  water: 1.0, // 236.6 g per cup, by definition
  milk: 1.031, // ~244 g per cup, whole
  'cooking oil': 0.921, // ~218 g per cup, vegetable / canola
  'olive oil': 0.915, // ~216 g per cup
  honey: 1.437, // ~340 g per cup
  // Dry staples measured by volume, bought by weight - the shape this exists for
  flour: 0.528, // ~125 g per cup, all-purpose, spooned and levelled
  sugar: 0.845, // ~200 g per cup, granulated white
  rice: 0.782, // ~185 g per cup, uncooked long grain
  // Solids
  butter: 0.959, // ~227 g per cup, the US stick convention (2 sticks)
  'ground beef': 0.95, // ~225 g per cup, raw
};

/**
 * Convert `qty` from `fromRaw` to `toRaw`, bridging volume<->weight through the
 * product's density when the units are cross-dimension.
 *
 * Same-dimension pairs are delegated to `convertQuantity` unchanged. Returns
 * null - preserving the caller's existing coarsen-or-unpriced path - when
 * either unit is unrecognized, when the product has no density entry, or when
 * either side is a count (density cannot bridge "2 onions" to a price per
 * pound; that needs a per-item average weight, which is out of scope).
 */
export function convertQuantityWithDensity(
  qty: number,
  fromRaw: string | null | undefined,
  toRaw: string | null | undefined,
  prod: string | null | undefined,
): number | null {
  const direct = convertQuantity(qty, fromRaw, toRaw);
  if (direct !== null) return direct;

  const from = parseUnit(fromRaw);
  const to = parseUnit(toRaw);
  if (!from || !to) return null;
  if (from.dimension === to.dimension) return null; // unreachable: convertQuantity handled it
  if (from.dimension === 'count' || to.dimension === 'count') return null;

  const density = densityFor(prod);
  if (density === null) return null;

  return from.dimension === 'volume'
    ? // ml * (g/ml) = g, then grams into the target weight unit.
      (qty * from.toBase * density) / to.toBase
    : // g / (g/ml) = ml, then millilitres into the target volume unit.
      (qty * from.toBase) / density / to.toBase;
}

/** The product's density in g/ml, or null when it has no entry. */
function densityFor(prod: string | null | undefined): number | null {
  if (!prod) return null;
  const key = prod.toLowerCase().trim();
  // hasOwn, not a bare lookup: a product named 'constructor' must not inherit
  // a value off Object.prototype.
  if (!Object.hasOwn(INGREDIENT_DENSITY_G_PER_ML, key)) return null;
  const density = INGREDIENT_DENSITY_G_PER_ML[key];
  return density > 0 ? density : null;
}
