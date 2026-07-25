/**
 * Receipt unit normalization and price bases (receipt reports rebuild).
 *
 * The parser emits `quantity` + `unit` as free-ish strings ('gal', 'GAL',
 * 'gallon', 'lb', null...). The old insights engine collapsed every line to a
 * single "effective price" regardless of what that price was per (a printed
 * unit price, a total divided by a quantity, or a whole line total), then
 * pooled those incompatible numbers into one median per product. That is the
 * root cause of the invalid-looking report numbers.
 *
 * This module makes the price basis EXPLICIT and typed:
 *
 * - `measure` basis: the line has a recognized unit and a positive quantity
 *   (or a printed per-unit price), so a rate per CANONICAL unit is derivable
 *   (weight: ounces, volume: fluid ounces, count: each).
 * - `package` basis: everything else. The only honest rate is per package
 *   (the line total divided by an integer pack count when one is present).
 *
 * Rates are expressed in cents but MAY BE FRACTIONAL (a rate is a ratio, not
 * a money amount; rounding at compute time would flatten small per-unit
 * series). Money amounts (spend, totals) stay integer cents everywhere.
 *
 * Aggregations must NEVER mix bases: a per-ounce rate and a per-package rate
 * are not the same quantity. `dominantBasis` picks the product's most common
 * basis and reports coverage so callers can aggregate only conforming lines
 * and disclose what fraction of purchases they represent.
 */

export type ReceiptUnitClass = 'weight' | 'volume' | 'count';

export interface NormalizedReceiptUnit {
  /** Canonical token for the printed unit ('gal', 'lb', 'ea', ...). */
  token: string;
  /** Human display label ('gal', 'lb', 'fl oz', 'each', ...). */
  label: string;
  class: ReceiptUnitClass;
  /** Multiply a printed-unit quantity by this to get canonical units
   * (weight: oz, volume: fl oz, count: each). */
  canonicalPerPrinted: number;
}

interface UnitDef {
  token: string;
  label: string;
  class: ReceiptUnitClass;
  canonicalPerPrinted: number;
  aliases: string[];
}

const UNIT_DEFS: UnitDef[] = [
  // Weight (canonical: oz)
  {
    token: 'oz',
    label: 'oz',
    class: 'weight',
    canonicalPerPrinted: 1,
    aliases: ['oz', 'ounce', 'ounces'],
  },
  {
    token: 'lb',
    label: 'lb',
    class: 'weight',
    canonicalPerPrinted: 16,
    aliases: ['lb', 'lbs', 'pound', 'pounds'],
  },
  {
    token: 'g',
    label: 'g',
    class: 'weight',
    canonicalPerPrinted: 0.035274,
    aliases: ['g', 'gram', 'grams'],
  },
  {
    token: 'kg',
    label: 'kg',
    class: 'weight',
    canonicalPerPrinted: 35.274,
    aliases: ['kg', 'kilogram', 'kilograms'],
  },
  // Volume (canonical: fl oz)
  {
    token: 'floz',
    label: 'fl oz',
    class: 'volume',
    canonicalPerPrinted: 1,
    aliases: ['fl oz', 'floz', 'fl. oz', 'fluid ounce', 'fluid ounces'],
  },
  {
    token: 'pt',
    label: 'pt',
    class: 'volume',
    canonicalPerPrinted: 16,
    aliases: ['pt', 'pint', 'pints'],
  },
  {
    token: 'qt',
    label: 'qt',
    class: 'volume',
    canonicalPerPrinted: 32,
    aliases: ['qt', 'quart', 'quarts'],
  },
  {
    token: 'gal',
    label: 'gal',
    class: 'volume',
    canonicalPerPrinted: 128,
    aliases: ['gal', 'gallon', 'gallons'],
  },
  {
    token: 'ml',
    label: 'ml',
    class: 'volume',
    canonicalPerPrinted: 0.033814,
    aliases: ['ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'],
  },
  {
    token: 'l',
    label: 'L',
    class: 'volume',
    canonicalPerPrinted: 33.814,
    aliases: ['l', 'liter', 'liters', 'litre', 'litres'],
  },
  // Count (canonical: each). 'pk'/'pack' is deliberately NOT recognized: a
  // pack of unknown size is not comparable per item, so such lines stay on
  // the package basis (accuracy over coverage).
  {
    token: 'ea',
    label: 'each',
    class: 'count',
    canonicalPerPrinted: 1,
    aliases: ['ea', 'each', 'ct', 'count', 'cnt', 'pc', 'piece', 'pieces'],
  },
];

const ALIAS_LOOKUP: ReadonlyMap<string, NormalizedReceiptUnit> = (() => {
  const m = new Map<string, NormalizedReceiptUnit>();
  for (const def of UNIT_DEFS) {
    const normalized: NormalizedReceiptUnit = {
      token: def.token,
      label: def.label,
      class: def.class,
      canonicalPerPrinted: def.canonicalPerPrinted,
    };
    for (const alias of def.aliases) m.set(alias, normalized);
  }
  return m;
})();

/** Canonical-unit display label per class. */
export const CANONICAL_UNIT_LABEL: Record<ReceiptUnitClass, string> = {
  weight: 'oz',
  volume: 'fl oz',
  count: 'each',
};

/**
 * Normalize a printed unit string. Returns null for unknown units so callers
 * fall back to the package basis instead of guessing.
 */
export function normalizeReceiptUnit(
  unit: string | null | undefined,
): NormalizedReceiptUnit | null {
  if (!unit) return null;
  const key = unit.trim().toLowerCase().replace(/\.$/, '');
  return ALIAS_LOOKUP.get(key) ?? null;
}

export type ReceiptPriceBasis =
  | { kind: 'measure'; unitClass: ReceiptUnitClass }
  | { kind: 'package' };

/** Stable grouping key for a basis ('measure:volume', 'package', ...). */
export function basisKey(basis: ReceiptPriceBasis): string {
  return basis.kind === 'measure' ? `measure:${basis.unitClass}` : 'package';
}

export interface ReceiptLinePricing {
  basis: ReceiptPriceBasis;
  /** Cents per canonical unit (measure) or per package (package).
   * May be fractional: this is a rate, not a money amount. */
  rate: number;
  /** Quantity in canonical units (measure) or package count (package). */
  quantity: number;
}

/**
 * Derive the typed pricing for one line item. Never mixes bases:
 * - recognized unit + positive quantity  -> measure (rate = total / canonical qty)
 * - recognized unit + printed unit price -> measure (rate = unit price / factor)
 * - anything else                        -> package (rate = total / pack count)
 */
export function priceReceiptLine(line: {
  qty: number | null;
  unit: string | null;
  unitPriceCents: number | null;
  totalCents: number;
}): ReceiptLinePricing | null {
  if (line.totalCents <= 0) return null;
  const nu = normalizeReceiptUnit(line.unit);
  if (nu && line.qty != null && line.qty > 0) {
    const canonicalQty = line.qty * nu.canonicalPerPrinted;
    return {
      basis: { kind: 'measure', unitClass: nu.class },
      rate: line.totalCents / canonicalQty,
      quantity: canonicalQty,
    };
  }
  if (nu && line.unitPriceCents != null && line.unitPriceCents > 0) {
    // A printed per-unit price without a usable quantity: the rate is still
    // derivable; the implied quantity comes from the line total.
    return {
      basis: { kind: 'measure', unitClass: nu.class },
      rate: line.unitPriceCents / nu.canonicalPerPrinted,
      quantity:
        (line.totalCents / line.unitPriceCents) * nu.canonicalPerPrinted,
    };
  }
  const packs =
    line.qty != null &&
    line.qty > 0 &&
    Number.isInteger(line.qty) &&
    line.qty < 100
      ? line.qty
      : 1;
  return {
    basis: { kind: 'package' },
    rate: line.totalCents / packs,
    quantity: packs,
  };
}

export interface DominantBasisResult<T> {
  basis: ReceiptPriceBasis;
  key: string;
  /** Items whose pricing matches the dominant basis. */
  conforming: T[];
  /** Rounded percent of priced items that conform (0-100). */
  coveragePct: number;
}

/**
 * Pick a product's dominant price basis (most purchases win; measure beats
 * package on a tie) and return only the conforming items. Aggregating across
 * bases is exactly the bug this module exists to prevent.
 */
export function dominantBasis<T>(
  items: T[],
  pricingOf: (item: T) => ReceiptLinePricing | null,
): DominantBasisResult<T> | null {
  const groups = new Map<string, { basis: ReceiptPriceBasis; items: T[] }>();
  let priced = 0;
  for (const item of items) {
    const pricing = pricingOf(item);
    if (!pricing) continue;
    priced += 1;
    const key = basisKey(pricing.basis);
    const group = groups.get(key);
    if (group) group.items.push(item);
    else groups.set(key, { basis: pricing.basis, items: [item] });
  }
  if (priced === 0) return null;
  let best: { key: string; basis: ReceiptPriceBasis; items: T[] } | null = null;
  for (const [key, group] of groups) {
    if (
      !best ||
      group.items.length > best.items.length ||
      (group.items.length === best.items.length &&
        best.basis.kind === 'package' &&
        group.basis.kind === 'measure')
    ) {
      best = { key, basis: group.basis, items: group.items };
    }
  }
  if (!best) return null;
  return {
    basis: best.basis,
    key: best.key,
    conforming: best.items,
    coveragePct: Math.round((best.items.length / priced) * 100),
  };
}

export interface ReceiptDisplayUnit {
  /** Display label ('gal', 'lb', 'each', ...). */
  label: string;
  /** Multiply a per-canonical-unit rate by this to get the per-display-unit
   * rate (e.g. canonical fl oz -> gal multiplies by 128). */
  canonicalPerPrinted: number;
}

/**
 * Pick the unit users actually see for a measure-basis product: the most
 * common recognized printed unit among its lines (people think of milk in
 * gallons, not fluid ounces). Falls back to the canonical unit of the class.
 */
export function pickDisplayUnit(
  printedUnits: Array<string | null>,
  unitClass: ReceiptUnitClass,
): ReceiptDisplayUnit {
  const counts = new Map<string, { n: number; unit: NormalizedReceiptUnit }>();
  for (const printed of printedUnits) {
    const nu = normalizeReceiptUnit(printed);
    if (!nu || nu.class !== unitClass) continue;
    const entry = counts.get(nu.token);
    if (entry) entry.n += 1;
    else counts.set(nu.token, { n: 1, unit: nu });
  }
  let best: { n: number; unit: NormalizedReceiptUnit } | null = null;
  for (const entry of counts.values()) {
    if (!best || entry.n > best.n) best = entry;
  }
  if (best) {
    return {
      label: best.unit.label,
      canonicalPerPrinted: best.unit.canonicalPerPrinted,
    };
  }
  return { label: CANONICAL_UNIT_LABEL[unitClass], canonicalPerPrinted: 1 };
}
