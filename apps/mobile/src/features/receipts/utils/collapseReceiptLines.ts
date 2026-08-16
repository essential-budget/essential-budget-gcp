/**
 * Collapse receipt product lines into display rows, in one of two modes:
 *
 * - `'product'` (the page's EDIT mode): one row per PRODUCT (the canonical
 *   `prod` + taxonomy version when present, else the display `nm`). The
 *   mapping rule is per-product, so one row = one rule: every line of a
 *   canonical maps and moves together, and the row carrying the Map/Move
 *   dropdown must say so. Two lines the scanner canonicalized to the same
 *   product ("Face Tissue" and "Great Value 250 Family Facial Tissue" ->
 *   `facial tissue`) therefore merge into ONE group even at different prices.
 *
 * - `'printed'` (read-only): one row per printed line as the receipt shows it
 *   (display name + price). No mapping affordances exist read-only, so there
 *   is nothing for a canonical group to be honest about; only literal
 *   duplicates (same name, same price - the rang-up-twice case) merge into a
 *   "2 x $4.36" row.
 *
 * `unit` is the shared per-line price when every member costs the same, and
 * null when prices differ (possible only in `'product'` mode); callers then
 * list the member `lines` under the group row instead.
 *
 * Money stays in integer cents end to end (the app-wide rule): the combined
 * `total` is the SUM of the members' `tot`, never `unit * count` - summing the
 * stored cents is the form that can never drift, so the collapsed total
 * reconciles to the bucket total exactly.
 *
 * First-seen order is preserved (a group emits at the position of its first
 * member), so collapsing never reshuffles the list the caller passed in.
 */

import type {
  ProposedLine,
  ReceiptLineItem,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  computeGtinCheckDigit,
  isGtinCheckDigitValid,
  toCanonicalGtin,
  toVerifiedGtin,
} from '@my-eb-app/shared';
import { formatCents } from './receiptMoney';

export interface CollapsedReceiptLine {
  /** Stable React key: the first member line's id. */
  key: string;
  /** Display name, from the first member (may be undefined, like the source). */
  nm?: string;
  /** Canonical product key, from the first member (the mapping key). */
  prod?: string;
  /** Taxonomy version, from the first member (needed to persist a mapping). */
  taxonomyVer: number;
  /** Shared per-line price in cents; null when the members' prices differ. */
  unit: number | null;
  /** How many source lines merged into this group (>= 1). */
  count: number;
  /** Combined price in cents = sum of the members' `tot`. */
  total: number;
  /** The merged source line ids (for selection / bulk actions). */
  ids: string[];
  /** The merged source lines, in their original order. */
  lines: ProposedLine[];
}

export type CollapseReceiptLinesMode = 'product' | 'printed';

export function collapseReceiptLines(
  lines: ProposedLine[],
  mode: CollapseReceiptLinesMode = 'product',
): CollapsedReceiptLine[] {
  const groups = new Map<string, CollapsedReceiptLine>();
  const order: string[] = [];

  for (const line of lines) {
    // 'product': the canonical (with its taxonomy version, the rule identity)
    // when present, else the display name. The namespace tag keeps a
    // prod-tagged line and a name-only lookalike apart - the name-only copy
    // has no mapping key to ride the other's rule.
    // 'printed': the literal display row (name + price), so only true
    // duplicates merge.
    const key =
      mode === 'product'
        ? line.prod
          ? JSON.stringify(['p', line.prod, line.taxonomyVer])
          : JSON.stringify(['n', line.nm ?? ''])
        : JSON.stringify(['d', line.nm ?? line.prod ?? '', line.tot]);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.total += line.tot;
      if (existing.unit !== line.tot) existing.unit = null;
      existing.ids.push(line.id);
      existing.lines.push(line);
    } else {
      groups.set(key, {
        key: line.id,
        nm: line.nm,
        prod: line.prod,
        taxonomyVer: line.taxonomyVer,
        unit: line.tot,
        count: 1,
        total: line.tot,
        ids: [line.id],
        lines: [line],
      });
      order.push(key);
    }
  }

  return order.map((k) => groups.get(k)!);
}

/**
 * Alphabetical ordering by product identity (canonical first, then printed
 * name). Sorting the source lines with this BEFORE collapsing yields groups
 * in a predictable, scannable order (collapse preserves first-seen order) AND
 * keeps same-product lines adjacent for the canonical grouping. Shared by the
 * association lists and the unified `ReceiptLineItemsCard` (D14b: the
 * alphabetical order is mandatory).
 */
export function byLineName(a: ProposedLine, b: ProposedLine): number {
  return (
    (a.prod ?? a.nm ?? '').localeCompare(b.prod ?? b.nm ?? '') ||
    (a.nm ?? a.prod ?? '').localeCompare(b.nm ?? b.prod ?? '')
  );
}

/**
 * One member row under a group: distinct (name, price) - and, when collapsed
 * ded-aware for edit mode, distinct deductible state too - with the merged
 * source line `ids` so an editor can fan a change out to every line the row
 * stands for.
 */
export interface GroupMemberEntry {
  /** Stable React key: the first merged line's id. */
  key: string;
  /** Display name (printed name, else canonical, else "Item"). */
  nm: string;
  /** How many source lines merged into this entry (>= 1). */
  count: number;
  /** Shared per-line price in cents (members of an entry share one price). */
  unit: number;
  /** The merged source line ids, in order (edit fans out to all of them). */
  ids: string[];
  /** Deductible state; present only when grouped ded-aware (edit mode). */
  ded?: boolean;
}

/**
 * Collapse lines into member rows by (display name, price), preserving
 * first-seen order and collecting each entry's source `ids`. With
 * `byDeductible` (edit mode) the deductible state joins the key too, so a
 * mixed-deductible pair never hides behind one checkbox. Generic over the line
 * shape so it serves both the mapping-only `ProposedLine` (view sublines) and
 * the full receipt detail line (the card's editable rows).
 */
export function collapseMembers(
  lines: ReadonlyArray<{
    id: string;
    tot: number;
    nm?: string;
    prod?: string;
    ded?: boolean;
  }>,
  opts: { byDeductible?: boolean } = {},
): GroupMemberEntry[] {
  const entries: GroupMemberEntry[] = [];
  for (const l of lines) {
    const nm = l.nm ?? l.prod ?? 'Item';
    const ded = !!l.ded;
    const existing = entries.find(
      (e) =>
        e.nm === nm &&
        e.unit === l.tot &&
        (!opts.byDeductible || e.ded === ded),
    );
    if (existing) {
      existing.count += 1;
      existing.ids.push(l.id);
    } else {
      entries.push({
        key: l.id,
        nm,
        count: 1,
        unit: l.tot,
        ids: [l.id],
        ...(opts.byDeductible ? { ded } : {}),
      });
    }
  }
  return entries;
}

/**
 * Sentence-case a canonical key for display: "facial tissue" -> "Facial
 * tissue". Canonicals are stored lowercase, so only the first character is
 * uppercased and the rest is left as-is (a lowercase key stays lowercase past
 * the first letter). Used for the display label only - the raw canonical stays
 * the mapping identity.
 */
export function sentenceCase(s: string): string {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/**
 * How a collapsed group presents:
 *
 * - CANONICAL (`byCanonical` true): the group row leads with the canonical
 *   name (the identity a mapping rule moves; the printed name only when the
 *   parser never canonicalized the line). The printed receipt lines render
 *   beneath, collapsed per distinct (name, price): quantities live there
 *   ("2 x $4.36"), and prices show only for multi-line groups (a lone line's
 *   price already sits on the group row). Members hide only when they would
 *   repeat the label verbatim.
 *
 * - PRINTED (`byCanonical` false): the row IS the printed line (name + price;
 *   identical duplicates carry a quantity), with no canonical labels and no
 *   member rows.
 */
export function groupDisplay(g: CollapsedReceiptLine, byCanonical: boolean) {
  if (!byCanonical) {
    const label = g.nm ?? g.prod ?? 'Item';
    return {
      label,
      displayLabel: label,
      entries: [] as GroupMemberEntry[],
      showMembers: false,
    };
  }
  const label = g.prod ?? g.nm ?? 'Item';
  const entries = collapseMembers(g.lines);
  const showMembers = !(
    entries.length === 1 &&
    entries[0].count === 1 &&
    entries[0].nm === label
  );
  // Canonicals are stored as lowercase keys; show them sentence-cased. `label`
  // stays raw for the member comparison above and for the callers' aria-labels;
  // a printed-name fallback (a line with no canonical) is shown as printed.
  return {
    label,
    displayLabel: g.prod ? sentenceCase(g.prod) : label,
    entries,
    showMembers,
  };
}

/**
 * The member entry's right-hand text (see groupDisplay's display rules): a
 * "N × $x.xx" quantity for a merged duplicate, else the lone line's amount.
 * Every printed subline shows its amount - a single-member subline (e.g. a
 * canonical group with one differently-printed line like "KLX ML 4X") must
 * carry its price too, not render blank.
 */
export function memberAmount(e: GroupMemberEntry, cur?: string): string {
  if (e.count > 1) return `${e.count} × ${formatCents(e.unit, cur)}`;
  return formatCents(e.unit, cur);
}

/**
 * The part of a receipt line that scan matching reads: its id, and the product
 * code the REGISTER printed on it (absent at five of the six sampled chains).
 */
export interface ScannedLine {
  id: string;
  /** The printed product code, exactly as `ReceiptLineItem.upc` holds it. */
  upc?: string;
}

/**
 * The GTINs a printed code could stand for when it is NOT a self-consistent
 * GTIN, under the two ways a register drops the check digit.
 *
 * Both are one digit of difference from a real GTIN, and each is a different
 * guess about WHICH digit:
 *
 *   - REPLACED. Walmart prints 11 of the 12 barcode digits with the checksum
 *     replaced: the measured example is `040822346130` on the paper for the
 *     can whose UPC-A is `040822346139` (identity-layer plan, and the worked
 *     example in `receiptProductCode.ts`). Recomputing the last digit over the
 *     leading 11 recovers the barcode.
 *   - OMITTED. The same 11 digits printed with no checksum at all, zero padded
 *     to a printable width (`007874203148` for UPC-A `078742031484`). Here the
 *     derived digit is APPENDED, and left padding is lossless, so the result
 *     canonicalizes to the same 14-digit key.
 *
 * Neither is applied to a code that checks out on its own: see
 * `printedCodeMatchesGtin`. A produce PLU derives nothing, because no
 * completion of 4 or 5 digits is a retail GTIN length and `toCanonicalGtin`
 * refuses every one of them.
 */
function derivedGtinsFor(printed: string): string[] {
  const completed = [printed.slice(0, -1), printed].map((payload) => {
    const check = computeGtinCheckDigit(payload);
    return check === null ? null : toCanonicalGtin(payload + String(check));
  });
  return completed.filter((gtin): gtin is string => gtin !== null);
}

/**
 * True when the product code a REGISTER printed on a line names the same trade
 * item as the GTIN a DECODER read off a package.
 *
 * The two are different facts with different reliability, which is the whole of
 * B1: the scanned GTIN is verified (its check digit passed inside the decoder),
 * the printed one was transcribed off a photograph by a model and may be wrong.
 * So this answers a question about AGREEMENT and never repairs the stored
 * printed code, which stays exactly as printed (`receiptProductCode.ts` D1).
 *
 * A code that IS a self-consistent GTIN is compared as printed and nothing
 * else: a store printing a genuine barcode is left alone, so a scan matches it
 * only by being that barcode. Deriving a digit for it as well would mean one
 * printed code stood for two different trade items at once, and the wrong one
 * of the two would be a valid-LOOKING key for somebody else's product - the
 * false verified fact B1 exists to prevent.
 *
 * Only a code that FAILS its own checksum is a candidate for the derivation,
 * because failing is the observable that says a digit is missing or replaced.
 */
export function printedCodeMatchesGtin(
  printed: string | undefined,
  gtin: string,
): boolean {
  const scanned = toVerifiedGtin(gtin);
  if (scanned === null) return false;
  if (typeof printed !== 'string' || !/^\d+$/.test(printed)) return false;
  const asPrinted = toCanonicalGtin(printed);
  if (asPrinted !== null && isGtinCheckDigitValid(asPrinted)) {
    return asPrinted === scanned;
  }
  return derivedGtinsFor(printed).includes(scanned);
}

/**
 * A receipt line as the rows render it: a name is ALWAYS present, because a
 * line the parser named nothing for still has to be a row somebody can read
 * and point at. The printed text stands in for it.
 */
export type DisplayLine = ReceiptLineItem & { nm: string };

/** One receipt's lines, in the shape every surface that shows rows needs. */
export interface ReceiptRows {
  /** Every line, named (see `DisplayLine`), in the order handed in. */
  displayLines: DisplayLine[];
  /** Alphabetical canonical product groups (D14b) - the rows a scan lands on. */
  productGroups: CollapsedReceiptLine[];
  /** Discounts, collapsed per printed line; never a scan target. */
  reductionGroups: CollapsedReceiptLine[];
  /** Every line by id, which is what `resolveScan` reads printed codes from. */
  lineById: Map<string, DisplayLine>;
}

/**
 * Build one receipt's row model: the groups the line-items card renders AND
 * the rows a scan can land on.
 *
 * IT IS ONE FUNCTION BECAUSE THOSE TWO MUST BE THE SAME ROWS. The card shows
 * the groups and the detail page matches a scanned barcode against them, and
 * if either rebuilt the model on its own - a different sort, a different
 * collapse mode, discounts left in - a barcode would attach to a row the user
 * is not looking at, or fail to attach to the one they are. The rule that
 * discounts never take part is here for the same reason: a coupon has no
 * package to scan.
 */
export function receiptRows(lines: readonly ReceiptLineItem[]): ReceiptRows {
  const displayLines: DisplayLine[] = lines.map((l) => ({
    ...l,
    nm: l.nm ?? l.raw,
  }));
  return {
    displayLines,
    productGroups: collapseReceiptLines(
      displayLines.filter((l) => !l.disc).sort(byLineName),
      'product',
    ),
    reductionGroups: collapseReceiptLines(
      displayLines.filter((l) => l.disc).sort(byLineName),
      'printed',
    ),
    lineById: new Map(displayLines.map((l) => [l.id, l])),
  };
}

/** Which lines one scan resolved, and the collapsed row it landed on. */
export interface ScanResolution {
  /** The member entry's key (its first line's id): the row that resolved. */
  key: string;
  /** Every line the scan resolves, in the entry's order (>= 1). */
  ids: string[];
}

/**
 * Which receipt lines ONE scanned barcode resolves (R17, B15, B1).
 *
 * THE FAN-OUT IS OVER A MEMBER ENTRY, NEVER OVER A GROUP'S `ids`, and that is
 * a data-corruption rule rather than a display preference. A
 * `CollapsedReceiptLine` is keyed on the CANONICAL PRODUCT, so "Face Tissue"
 * and "Great Value 250 Family Facial Tissue" at different prices are ONE group
 * (this module's own opening example) while being two trade items with two
 * barcodes. Writing one GTIN across that group would pair a trade item with a
 * product it is not, and nothing downstream could notice. A `collapseMembers`
 * entry is keyed on the printed name AND the price, so its members are the
 * same line rung up more than once - the case B15 asks one scan to resolve.
 * Entries are collapsed WITHIN each group, so a fan-out cannot reach across
 * two canonical products even when two of them print the same name and price.
 *
 * Two ways a scan finds its row:
 *
 *   - INDICATED (`indicatedEntryKey`): the user pointed at the row before
 *     scanning. This is the path at the five chains in six that print no code
 *     at all, where nothing else could match.
 *   - AUTO: no row was indicated, so the scan matches itself against the codes
 *     the register printed. This is the Walmart path, through the derived
 *     check digit.
 *
 * A member whose OWN printed code names a different trade item is dropped from
 * the answer, and a scan that resolves nothing at all returns null rather than
 * a row the receipt itself contradicts. An unverifiable GTIN resolves nothing:
 * the decoder already verified it, and this re-checks rather than trusting the
 * caller, because the value ends up as the key of a product record.
 */
export function resolveScan(
  groups: readonly CollapsedReceiptLine[],
  lineById: ReadonlyMap<string, ScannedLine>,
  gtin: string,
  indicatedEntryKey?: string,
): ScanResolution | null {
  if (toVerifiedGtin(gtin) === null) return null;
  const entries = groups.flatMap((g) => collapseMembers(g.lines));
  const entry = indicatedEntryKey
    ? entries.find((e) => e.key === indicatedEntryKey)
    : entries.find((e) =>
        e.ids.some((id) => printedCodeMatchesGtin(lineById.get(id)?.upc, gtin)),
      );
  if (!entry) return null;
  const ids = entry.ids.filter((id) => {
    const printed = lineById.get(id)?.upc;
    return printed === undefined || printedCodeMatchesGtin(printed, gtin);
  });
  return ids.length > 0 ? { key: entry.key, ids } : null;
}
