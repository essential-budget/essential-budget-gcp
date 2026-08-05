/**
 * The four item-set primitives (shopping-list + recipes plan, section 5).
 *
 * An item set is an ordered collection of canonical-keyed entries; a list and a
 * recipe are two surfaces over it. These primitives are built ONCE here and
 * reused by both, so the pricing / merge / publish / import logic never forks:
 *
 *   1. resolvePrices       - per-item estimate + basket/recipe totals (DB read)
 *   2. materializeIntoList - merge one or more item sets, scaled, by canonical
 *   3. buildPublishSnapshot- freeze a price-free public snapshot
 *   4. snapshotToEntries   - read a published snapshot back into entries
 *
 * Matching is ALWAYS by `product_canonical` within the current taxonomy
 * version, never by display name (plan section 7.1). Prices are resolved in the
 * HOLDER's context (D8): solo = your prices, shared budget = each collaborator's
 * own, published+cloned = the cloner's own. Nothing here persists rows; the
 * repositories (Phase 2/4) and the publishing store (Phase 6) wrap these cores.
 */

import { sql as defaultSql } from '../../db/config';
import type postgres from 'postgres';
import { normalizeCanonicalProduct, summarizeBasket } from '@my-eb-app/shared';
import type {
  ItemSetEntry,
  ItemPrice,
  BasketSummary,
  RecipeCost,
  PublishedSnapshot,
  PublishedSnapshotImage,
  EstSource,
  CommunityGeoLevel,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { getProductPriceHistory } from './price-history.service';
import {
  convertQuantity,
  convertQuantityWithDensity,
  dimensionOf,
} from './unit-conversion';
import {
  getCommunityAccess,
  getUserArea,
  lookupCells,
} from '../receipt-community.service';

type Sql = postgres.Sql | postgres.TransactionSql;

/** Whether quantities are in PURCHASE terms (lists) or COOKING terms (recipes). */
export type PriceMode = 'purchase' | 'cooking';

/**
 * "Above your norm" thresholds (plan section 7.2, Phase 3). The signal is the
 * same current-vs-typical comparison the receipt price-watch makes
 * (`computePriceWatch`), but derived from the per-product history aggregates we
 * already load (median = your norm, latest = current) instead of re-scanning
 * every line fact on each list read. A norm needs a few real purchases, and the
 * latest must clear the norm by a clear margin, so a single pricey trip does not
 * cry wolf.
 */
export const ABOVE_NORM_MIN_PURCHASES = 3;
export const ABOVE_NORM_THRESHOLD = 0.15;

/** The minimum an item needs to be priced. */
export interface PriceableItem {
  prod?: string | null;
  qty?: number | null;
  unit?: string | null;
  /** Explicit user/publisher-set price, cents - wins over history (plan section 7.1). */
  manualUnitPrice?: number | null;
}

export interface ResolveContext {
  pgUserId: string;
  budgetId: string;
  sql?: Sql;
}

export interface ResolvedPrices {
  /** Per-item enrichment, aligned by index with the input items. */
  prices: ItemPrice[];
  /** Currency the totals are in (the holder's dominant, else USD). */
  cur: string;
}

/**
 * Derive the canonical key for a NEW entry (plan D14: every producer - receipts,
 * list autocomplete, recipe author/import - uses the identical canonicalizer).
 * An explicit `prod` wins. Otherwise the name is clamped to the taxonomy and
 * kept ONLY on an exact match; free text that falls back to 'other' is left
 * unkeyed (null) rather than over-matching every unrelated item to one 'other'
 * price. The repository stamps the current `taxonomy_version` alongside this.
 */
export function resolveEntryCanonical(input: {
  prod?: string | null;
  nm: string;
}): string | null {
  if (input.prod) return input.prod;
  const norm = normalizeCanonicalProduct(input.nm);
  return norm && norm !== 'other' ? norm : null;
}

// --- 1. resolvePrices -------------------------------------------------------

/**
 * Resolve a per-item price estimate for each item, in the holder's context.
 * Fallback chain (plan section 7.1): explicit manual price -> the holder's
 * personal history for that canonical -> community median (geo-fallback
 * postal->city->state->national) -> unpriced. Lists price at typical-purchase
 * granularity (no conversion); recipes convert cooking units within-dimension
 * and coarsen cross-dimension to an `approx` estimate (D13).
 */
export async function resolvePrices(
  items: PriceableItem[],
  ctx: ResolveContext,
  mode: PriceMode = 'purchase',
): Promise<ResolvedPrices> {
  const sql = ctx.sql ?? defaultSql;

  // Personal history for every canonical that is not already manually priced.
  const personalProds = items
    .filter((i) => i.manualUnitPrice == null && i.prod)
    .map((i) => i.prod as string);
  const personal = await getProductPriceHistory(
    ctx.pgUserId,
    ctx.budgetId,
    personalProds,
    sql,
  );

  const cur = [...personal.values()][0]?.currency ?? 'USD'; // US-only app; personal wins when present

  // Community fallback only for canonicals with no manual and no personal price.
  const communityByProd = await loadCommunityFallback(
    items,
    personal,
    cur,
    ctx,
    sql,
  );

  const prices = items.map((item) => {
    // 1. Explicit manual price.
    if (item.manualUnitPrice != null) {
      return applyUnitPrice(
        'manual',
        item.manualUnitPrice,
        item.unit,
        item,
        mode,
      );
    }
    // 2. Personal history.
    const p = item.prod ? personal.get(item.prod) : undefined;
    if (p) {
      const out = applyUnitPrice('personal', p.medianPrice, p.unit, item, mode);
      // Above-your-norm flag (plan 7.2): your most recent price is clearly
      // above your typical (median) for this product, with enough purchases to
      // have a norm. Only flagged against the holder's OWN history, never a
      // community estimate (that is not "your" norm).
      if (
        p.unitCount >= ABOVE_NORM_MIN_PURCHASES &&
        p.latestPrice > p.medianPrice * (1 + ABOVE_NORM_THRESHOLD)
      ) {
        out.aboveNorm = true;
      }
      return out;
    }
    // 3. Community median (geo-fallback).
    const c = item.prod ? communityByProd.get(item.prod) : undefined;
    if (c) {
      const out = applyUnitPrice('community', c.median, c.unit, item, mode);
      out.communityLevel = c.level;
      return out;
    }
    // 4. Unpriced (item still shown).
    return { estSource: 'none' as EstSource };
  });

  return { prices, cur };
}

/** One community cell resolved for a product (unit recovered from the cell key). */
interface CommunityHit {
  median: number;
  unit: string | null;
  level: CommunityGeoLevel;
}

async function loadCommunityFallback(
  items: PriceableItem[],
  personal: Map<string, { unit: string | null }>,
  currency: string,
  ctx: ResolveContext,
  sql: Sql,
): Promise<Map<string, CommunityHit>> {
  const need = [
    ...new Set(
      items
        .filter(
          (i) => i.manualUnitPrice == null && i.prod && !personal.has(i.prod),
        )
        .map((i) => i.prod as string),
    ),
  ];
  if (need.length === 0) return new Map();

  // Gated exactly like every other community surface (plan section 7.1 step 3):
  // sharing + a recent legitimate receipt, and a saved area.
  const access = await getCommunityAccess(sql, ctx.pgUserId);
  if (!access.eligible) return new Map();
  const area = await getUserArea(sql, ctx.pgUserId);
  if (!area) return new Map();

  const cells = await lookupCells(sql, need, currency, area);

  // pickCells keys cells by `${prod}|${unit ?? ''}` and drops the unit from the
  // value; recover it from the key, keeping the finest-level cell per product.
  const byProd = new Map<string, CommunityHit>();
  for (const [key, cell] of cells) {
    const sep = key.indexOf('|');
    const prod = sep >= 0 ? key.slice(0, sep) : key;
    const unit = sep >= 0 ? key.slice(sep + 1) : '';
    if (!byProd.has(prod)) {
      byProd.set(prod, {
        median: cell.median,
        unit: unit === '' ? null : unit,
        level: cell.level,
      });
    }
  }
  return byProd;
}

/**
 * Apply a unit price to an item, producing the computed enrichment. Lists
 * (purchase mode) multiply directly at typical-purchase granularity; recipes
 * (cooking mode) convert within-dimension, then bridge volume <-> weight
 * through the product's density where one exists (density plan D.2), and only
 * then coarsen to an `approx` typical-package estimate (D13). Both the density
 * and the coarsened path are flagged `approx`. Exported so the unit-pricing
 * rules are tested directly, without a database.
 */
export function applyUnitPrice(
  source: EstSource,
  unitPrice: number,
  priceUnit: string | null | undefined,
  item: PriceableItem,
  mode: PriceMode,
): ItemPrice {
  const qty = item.qty != null && item.qty > 0 ? item.qty : 1;

  if (mode === 'purchase') {
    // Lists: quantity is in purchase terms; no conversion (plan section 7.1).
    return {
      estSource: source,
      estUnitPrice: unitPrice,
      lineTotal: Math.round(unitPrice * qty),
    };
  }

  // Recipes: a bare cooking quantity is a count.
  const itemUnit = item.unit ?? 'ea';

  // Identical unit string (covers units we do not model, e.g. 'bunch').
  if (
    priceUnit &&
    itemUnit.trim().toLowerCase() === priceUnit.trim().toLowerCase()
  ) {
    return {
      estSource: source,
      estUnitPrice: unitPrice,
      lineTotal: Math.round(unitPrice * qty),
    };
  }

  const converted =
    priceUnit != null ? convertQuantity(qty, itemUnit, priceUnit) : null;
  if (converted != null) {
    return {
      estSource: source,
      estUnitPrice: unitPrice,
      lineTotal: Math.round(unitPrice * converted),
    };
  }

  // Cross-dimension: bridge volume <-> weight through the product's density
  // where we have one (density plan D.2), so "1 cup ground beef" against a
  // price per pound costs the cup rather than the whole pound - and "3 cups"
  // costs three times as much, which the flat fallback below never did. The
  // `approx` flag STAYS SET (locked decision 4): packing varies enough that
  // the estimate label is still the honest one, so only the money moves.
  const byDensity =
    priceUnit != null
      ? convertQuantityWithDensity(qty, itemUnit, priceUnit, item.prod)
      : null;
  if (byDensity != null) {
    return {
      estSource: source,
      estUnitPrice: unitPrice,
      lineTotal: Math.round(unitPrice * byDensity),
      approx: true,
    };
  }

  // No density for this product / unmodeled unit: coarsen to a typical-package
  // estimate (D13).
  return {
    estSource: source,
    estUnitPrice: unitPrice,
    lineTotal: unitPrice,
    approx: true,
  };
}

/** Basket total for a list: summed over priced items, with an unpriced count.
 * Delegates to the shared `summarizeBasket` so the backend read model and the
 * mobile store's live basket never drift (CLAUDE.md rule 2). */
export function buildBasketSummary(
  prices: ItemPrice[],
  cur: string,
): BasketSummary {
  return summarizeBasket(prices, cur);
}

/** "Cost to make" for a recipe: priced confidently + approx (D13), with counts. */
export function buildRecipeCost(
  prices: ItemPrice[],
  servings: number | undefined,
  cur: string,
): RecipeCost {
  let total = 0;
  let pricedCount = 0;
  let approxCount = 0;
  let unpricedCount = 0;
  for (const p of prices) {
    if (p.estSource === 'none' || p.lineTotal == null) {
      unpricedCount++;
      continue;
    }
    total += p.lineTotal;
    if (p.approx) approxCount++;
    else pricedCount++;
  }
  const perServing =
    servings && servings > 0 ? Math.round(total / servings) : undefined;
  return { total, pricedCount, unpricedCount, approxCount, perServing, cur };
}

// --- 2. materializeIntoList -------------------------------------------------

export interface ItemSetGroup {
  entries: ItemSetEntry[];
  /** Recipe-servings scale (default 1). */
  scale?: number;
}

export interface MaterializeOptions {
  /** Merge entries sharing a canonical + dimension into one summed line (default true). */
  mergeByCanonical?: boolean;
}

/**
 * Materialize one or MORE item sets into a single ordered entry list, each
 * optionally scaled, all merged by `product_canonical` (plan section 5 primitive
 * 2): three recipes that each need eggs become one line, quantities summed.
 * Entries with no canonical never merge (kept in first-seen order). Same-
 * dimension units are converted to the first line's unit before summing;
 * cross-dimension or unmodeled units stay as their own line. Pure: the caller
 * inserts the result.
 */
export function materializeIntoList(
  groups: ItemSetGroup[],
  options: MaterializeOptions = {},
): ItemSetEntry[] {
  const mergeByCanonical = options.mergeByCanonical ?? true;

  const scaled: ItemSetEntry[] = [];
  for (const g of groups) {
    const scale = g.scale ?? 1;
    for (const e of g.entries) {
      scaled.push({ ...e, qty: (e.qty ?? 1) * scale });
    }
  }
  if (!mergeByCanonical) return scaled;

  const buckets = new Map<string, ItemSetEntry>();
  // Preserve first-seen order; a string is a bucket key, an entry is a passthrough.
  const order: Array<string | ItemSetEntry> = [];

  for (const e of scaled) {
    if (!e.prod) {
      order.push(e);
      continue;
    }
    const dim =
      dimensionOf(e.unit) ??
      (e.unit ? `u:${e.unit.trim().toLowerCase()}` : 'none');
    const key = `${e.prod}|${dim}`;
    const existing = buckets.get(key);
    if (!existing) {
      buckets.set(key, { ...e });
      order.push(key);
    } else {
      const add =
        existing.unit && e.unit
          ? (convertQuantity(e.qty ?? 1, e.unit, existing.unit) ?? e.qty ?? 1)
          : (e.qty ?? 1);
      existing.qty = (existing.qty ?? 1) + add;
    }
  }

  return order.map((o) => (typeof o === 'string' ? buckets.get(o)! : o));
}

// --- 3 & 4. publish / import snapshot ---------------------------------------

export interface SnapshotMetadata {
  instructions?: string;
  servings?: number;
  prepMinutes?: number;
  cookMinutes?: number;
  sourceUrl?: string;
  headlineTotal?: number;
  /** Photos travelling with a published recipe (recipe photos plan, decision 4). */
  images?: PublishedSnapshotImage[];
}

/**
 * Freeze an item set into a price-free public snapshot (plan sections 5, 8). The
 * snapshot carries items by canonical + name + qty + unit + brand + note and
 * NEVER personal prices or stores (D8). Pure; the publishing store (Phase 6)
 * persists the returned payload.
 */
export function buildPublishSnapshot(
  kind: 'list' | 'recipe',
  title: string,
  entries: ItemSetEntry[],
  metadata: SnapshotMetadata = {},
): PublishedSnapshot {
  return {
    kind,
    title,
    items: entries.map((e) => ({
      prod: e.prod,
      nm: e.nm,
      raw: e.raw,
      brand: e.brand,
      qty: e.qty ?? 1,
      unit: e.unit,
      catHint: e.catHint,
      note: e.note,
    })),
    ...(metadata.instructions !== undefined && {
      instructions: metadata.instructions,
    }),
    ...(metadata.servings !== undefined && { servings: metadata.servings }),
    ...(metadata.prepMinutes !== undefined && {
      prepMinutes: metadata.prepMinutes,
    }),
    ...(metadata.cookMinutes !== undefined && {
      cookMinutes: metadata.cookMinutes,
    }),
    ...(metadata.sourceUrl !== undefined && { sourceUrl: metadata.sourceUrl }),
    ...(metadata.headlineTotal !== undefined && {
      headlineTotal: metadata.headlineTotal,
    }),
    // Omitted entirely when there are none, rather than frozen as an empty
    // array, so a snapshot published before photos existed and one published
    // from a recipe with no photos are the same document.
    ...(metadata.images !== undefined &&
      metadata.images.length > 0 && { images: metadata.images }),
  };
}

/**
 * Read a published snapshot back into entries for import into a budget (plan
 * section 5 primitive 4). Re-clamps each entry onto the current taxonomy so a
 * snapshot published under an older version still matches the importer's keys;
 * prices resolve locally afterward (D8). Pure; the repository stamps the current
 * taxonomy_version and inserts.
 */
export function snapshotToEntries(snapshot: PublishedSnapshot): ItemSetEntry[] {
  return snapshot.items.map((e) => ({
    // Re-clamp identically to manual entry (D14): free text stays unkeyed, not 'other'.
    prod: resolveEntryCanonical({ prod: e.prod, nm: e.nm }) ?? undefined,
    nm: e.nm,
    raw: e.raw,
    brand: e.brand,
    qty: e.qty ?? 1,
    unit: e.unit,
    catHint: e.catHint,
    note: e.note,
  }));
}
