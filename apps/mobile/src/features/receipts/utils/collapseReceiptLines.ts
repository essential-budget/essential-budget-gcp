/**
 * Collapse duplicate receipt product lines into one display row per
 * (product, unit price), carrying a quantity. A grocery receipt that rang the
 * same item up several times arrives as several separate `ProposedLine`s, each a
 * single unit at the same price (the parser does not merge them). Showing each
 * copy on its own row is noisy; this groups the copies so the UI can render
 * "Organic Avocado / 2 x $4.36 ... $8.72" instead of two identical rows.
 *
 * Grouping key = the product identity (`prod` when present, else the display
 * `nm`) AND the per-line price `tot`. Two copies merge only when they are the
 * same item at the same price, so the "count x unit" math is always exact and a
 * genuine price difference (one copy on sale) stays on its own row rather than
 * hiding behind a single, wrong unit price.
 *
 * Money stays in integer cents end to end (the app-wide rule): the combined
 * `total` is the SUM of the members' `tot`, never `unit * count`. They are equal
 * by construction here, but summing the stored cents is the form that can never
 * drift, so the collapsed total reconciles to the bucket total exactly.
 *
 * First-seen order is preserved (a group emits at the position of its first
 * member), so collapsing never reshuffles the list the caller passed in.
 */

import type { ProposedLine } from '@my-eb-app/shared/schemas/budget-tracker';

export interface CollapsedReceiptLine {
  /** Stable React key: the first member line's id. */
  key: string;
  /** Display name, from the first member (may be undefined, like the source). */
  nm?: string;
  /** Canonical product key, from the first member (the mapping key). */
  prod?: string;
  /** Taxonomy version, from the first member (needed to persist a mapping). */
  taxonomyVer: number;
  /** Per-unit price in cents (the shared `tot` of every member). */
  unit: number;
  /** How many source lines merged into this group (>= 1). */
  count: number;
  /** Combined price in cents = sum of the members' `tot`. */
  total: number;
  /** The merged source line ids (for selection / bulk actions). */
  ids: string[];
  /** The merged source lines, in their original order. */
  lines: ProposedLine[];
}

export function collapseReceiptLines(
  lines: ProposedLine[],
): CollapsedReceiptLine[] {
  const groups = new Map<string, CollapsedReceiptLine>();
  const order: string[] = [];

  for (const line of lines) {
    // Prefer the canonical product key (also the mapping key); fall back to the
    // display name so lines the parser never canonicalized still collapse when
    // they look identical. A JSON tuple keeps the identity and the numeric price
    // unambiguous without a hand-picked separator char.
    const identity = line.prod ?? line.nm ?? '';
    const key = JSON.stringify([identity, line.tot]);
    const existing = groups.get(key);
    if (existing) {
      existing.count += 1;
      existing.total += line.tot;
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
