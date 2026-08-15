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
    aliases: [
      'ea',
      'each',
      'ct',
      'count',
      'cnt',
      'pc',
      'pcs',
      'piece',
      'pieces',
    ],
  },
];

/**
 * Every canonical token `normalizeReceiptUnit` can emit, and nothing else.
 *
 * This is the PRICING vocabulary: what a rate may be expressed per. What may be
 * STORED as a package measure is narrower - see `RECEIPT_MEASURE_UNIT_TOKENS`,
 * which is this set minus the count class, because a count of items is held in
 * its own integer column rather than as a unit.
 */
export const RECEIPT_UNIT_TOKENS: readonly string[] = UNIT_DEFS.map(
  (def) => def.token,
);

/**
 * The count class's canonical tokens ('ea'), derived from the definitions above
 * rather than restated, so a second count unit added there is automatically a
 * count everywhere this set is consulted.
 *
 * A count is how MANY items a package holds. It is not a measure of the items,
 * and the two are answered by different columns (`pack_count` versus
 * `size_quantity`/`size_unit`) - see `toStoredProductSize`.
 */
export const RECEIPT_COUNT_UNIT_TOKENS: readonly string[] = UNIT_DEFS.filter(
  (def) => def.class === 'count',
).map((def) => def.token);

/**
 * The tokens a stored package MEASURE may use: every canonical token except the
 * count class. This is the vocabulary of `receipt_product_records.size_unit`.
 *
 * WHY IT IS NOT SIMPLY `RECEIPT_UNIT_TOKENS`. A package that states a count -
 * "12 ct" eggs - has exactly one place to be stored, `pack_count`, and that is
 * a rule about IDENTITY, not tidiness. If a count could also be written as a
 * measure (`size_quantity` 12 with `size_unit` 'ea'), then which of the two
 * shapes a record ended up in would be decided by the SPELLING the package
 * happened to print: 'ct', 'each' and 'pc' normalize to the count token and
 * would land in the measure columns, while '12 Pack' has no token at all and
 * could only land in `pack_count`. One trade item, two stored shapes - so a
 * second scan of the same package reads as a size DISAGREEMENT, an agreeing
 * photo check cannot see "12 ea" and "pack 12" as agreeing, and pooling across
 * owners groups one product into two. That is the same defect the canonical
 * 14-digit GTIN exists to prevent, one column over.
 *
 * A count is also an integer by nature; `pack_count integer` refuses "12.5 ea",
 * which a `numeric` measure column would have stored.
 *
 * `receipt_product_records.size_unit` is checked against THIS set by an
 * integration test that reads the live CHECK constraint out of `pg_constraint`,
 * which is what keeps the SQL copy of the vocabulary from drifting.
 */
export const RECEIPT_MEASURE_UNIT_TOKENS: readonly string[] = UNIT_DEFS.filter(
  (def) => def.class !== 'count',
).map((def) => def.token);

/**
 * Spellings of a pack count that `normalizeReceiptUnit` deliberately REFUSES.
 *
 * The refusal is right for pricing: "12 pack" of unknown size is not comparable
 * per item, so such a line stays on the package basis. But "12 pack" printed on
 * a package front still states how many items are inside, and `pack_count` is
 * the column that holds exactly that - so `toStoredProductSize` reads these
 * spellings even though the normalizer does not, and "12 ct" and "12 Pack"
 * reach the same stored row.
 */
export const RECEIPT_PACK_ALIASES: readonly string[] = ['pk', 'pack', 'packs'];

/**
 * Every SPELLING `normalizeReceiptUnit` accepts on the way in, canonical
 * tokens included ('oz', 'ounce', 'ounces', 'fl. oz', 'each', 'ct', ...).
 *
 * `RECEIPT_UNIT_TOKENS` is what may be STORED; this is what may be READ, and
 * the two have different jobs. Anywhere a size must be kept OUT of a text
 * field - `receipt_product_records.name`, which refuses a number followed by a
 * unit (migration 136, B2) - the rule has to cover every spelling that carries
 * a size, not only the token it would normalize to: "Batteries 4 ea" and
 * "Eggs 12 ct" are the same defect, and an alias missing from that rule is a
 * size that stores inside a name and splits one product into several. The
 * integration test walks THIS list against the live CHECK constraint, so an
 * alias added here and nowhere else turns it red.
 */
export const RECEIPT_UNIT_ALIASES: readonly string[] = UNIT_DEFS.flatMap(
  (def) => def.aliases,
);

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

/** One printed size, in the columns `receipt_product_records` stores it in. */
export interface StoredProductSize {
  /** A measured amount of the contents, never a count of items. */
  sizeQuantity: number | null;
  /** Its unit, always one of `RECEIPT_MEASURE_UNIT_TOKENS`. */
  sizeUnit: string | null;
  /** How many items the package holds, when it states a multipack. */
  packCount: number | null;
}

/**
 * `receipt_product_records.size_quantity` is `numeric(12, 4)`: eight digits of
 * measure and four of fraction.
 *
 * The column does not REJECT a finer value, it silently rounds it into scale,
 * so a size written with more precision than this reads back as a different
 * number than the one written - a disagreement against the very record that
 * wrote it. The rule therefore has to be applied before the write, and it lives
 * HERE, beside the routing every write path already runs, so the schema that
 * states it to an API caller (`productSizeQuantitySchema`) and the helper that
 * produces the value cannot disagree about it. A measure is not money: `numeric`
 * is exact decimal precisely so 12.5 oz and 1.75 L survive storage unrounded,
 * and the integer-minor-units rule is about currency.
 */
export const PRODUCT_SIZE_QUANTITY_SCALE = 4;
export const PRODUCT_SIZE_QUANTITY_MAX = 99999999.9999;

/**
 * Route ONE printed quantity-and-unit into the columns that may hold it, so a
 * product record's size never depends on which spelling the package used.
 *
 * This is the executable form of the rule stated on
 * `RECEIPT_MEASURE_UNIT_TOKENS`: a count goes to `packCount`, a measure goes to
 * `sizeQuantity`/`sizeUnit`, and every spelling of a count - 'ct', 'cnt',
 * 'count', 'ea', 'each', 'pc', 'piece', 'pieces' and the pack spellings the
 * normalizer refuses for pricing - reaches the same stored row. Without it the
 * decision would live only in a CHECK constraint that callers discover by
 * failing, and each caller would re-derive the routing for itself.
 *
 * Returns null when nothing storable can be derived, which callers treat as
 * "the size is unknown" rather than guessing:
 *
 * - an unrecognised unit ('bottle', 'mg'): a measure no report could price, and
 *   the size columns may hold nothing else;
 * - a missing, zero or negative quantity: not a size;
 * - a FRACTIONAL count ("12.5 ct"): half an item is not a count, and the column
 *   is an integer;
 * - a count of one: a single item is what the ABSENCE of a pack count already
 *   means, so storing 1 would be a second spelling of the same fact;
 * - a measure too large for `numeric(12, 4)`: the column cannot hold it at all,
 *   and a helper that returned it would only move the failure to the INSERT.
 *
 * A MEASURE IS ROUNDED TO THE COLUMN'S SCALE, and that is the one value this
 * changes rather than refuses. "10.98765 oz" read off a package front is a size,
 * and rejecting it would lose a fact the user can see; storing it unrounded is
 * not an option the column offers, since `numeric(12, 4)` rounds it silently on
 * the way in and the row then disagrees with the record that wrote it - and with
 * `productSizeQuantitySchema`, which refuses the finer value at the API boundary.
 * So the rounding happens once, here, and what this returns is always storable
 * and always exactly what will be read back.
 *
 * A caller holding both a per-item measure and a count (a 12-pack of 12 fl oz
 * cans, read off one package front) calls this once per printed pair and merges
 * the two results; nothing here invents a count from a measure or the reverse.
 */
export function toStoredProductSize(
  quantity: number | null | undefined,
  unit: string | null | undefined,
): StoredProductSize | null {
  if (quantity == null || !Number.isFinite(quantity) || quantity <= 0) {
    return null;
  }
  const normalized = normalizeReceiptUnit(unit);
  const key = (unit ?? '').trim().toLowerCase().replace(/\.$/, '');
  const isCount = normalized
    ? normalized.class === 'count'
    : RECEIPT_PACK_ALIASES.includes(key);
  if (isCount) {
    if (!Number.isInteger(quantity) || quantity < 2) return null;
    return { sizeQuantity: null, sizeUnit: null, packCount: quantity };
  }
  if (!normalized) return null;
  const factor = 10 ** PRODUCT_SIZE_QUANTITY_SCALE;
  const stored = Math.round(quantity * factor) / factor;
  // A measure that rounds away to nothing is not a size, and one the column
  // cannot hold is not storable: both are "the size is unknown" rather than a
  // value that fails at the INSERT.
  if (stored <= 0 || stored > PRODUCT_SIZE_QUANTITY_MAX) return null;
  return {
    sizeQuantity: stored,
    sizeUnit: normalized.token,
    packCount: null,
  };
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
