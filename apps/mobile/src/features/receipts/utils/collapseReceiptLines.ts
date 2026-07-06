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

import type { ProposedLine } from '@my-eb-app/shared/schemas/budget-tracker';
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

/** One printed-line entry under a group row: distinct (name, price) + count. */
export interface GroupMemberEntry {
  key: string;
  nm: string;
  count: number;
  unit: number;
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
    return {
      label: g.nm ?? g.prod ?? 'Item',
      entries: [] as GroupMemberEntry[],
      showMembers: false,
    };
  }
  const label = g.prod ?? g.nm ?? 'Item';
  const entries: GroupMemberEntry[] = [];
  for (const l of g.lines) {
    const nm = l.nm ?? l.prod ?? 'Item';
    const existing = entries.find((e) => e.nm === nm && e.unit === l.tot);
    if (existing) existing.count += 1;
    else entries.push({ key: l.id, nm, count: 1, unit: l.tot });
  }
  const showMembers = !(
    entries.length === 1 &&
    entries[0].count === 1 &&
    entries[0].nm === label
  );
  return { label, entries, showMembers };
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
