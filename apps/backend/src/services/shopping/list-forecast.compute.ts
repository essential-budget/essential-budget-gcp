/**
 * Pure forecast math for the per-Item shopping-list budget forecast (M7, Step 4).
 *
 * Kept dependency-free (type-only imports, erased at runtime) and separate from
 * `list-forecast.service.ts` so the grouping / tallies / ordering are unit-tested
 * directly without pulling the repository + DB graph into the test process. The
 * service does the RLS-checked reads and hands the rows here.
 */

import type { Item } from '@my-eb-app/shared/types/budget-tracker';
import type {
  EnrichedShoppingListItem,
  ProductBudgetMapping,
  ListBudgetForecast,
  ListForecastItem,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Group already-priced list items by their mapped Item and produce the per-Item
 * projected draw.
 *
 * - `priced`: the list's items enriched with a price estimate (holder context).
 * - `mappings`: the remembered rules for those products (resolveForCanonicals).
 * - `items`: the budget's live Items, for the name / category type / track flag.
 * - `cur`: the currency the prices are in.
 *
 * A line with no canonical is not mappable and is ignored. A canonical with no
 * live rule is `unmapped` (actionable). A mapped line with no price estimate is
 * `unpriced` (counted, but adds no draw). A mapped + priced line adds its line
 * total to that Item's draw. Non-tracking Items still appear (M6), flagged
 * `trk: false`.
 */
export function buildListForecast(
  priced: EnrichedShoppingListItem[],
  mappings: ProductBudgetMapping[],
  items: Item[],
  cur: string,
): ListBudgetForecast {
  const ruleFor = new Map(
    mappings.map((m) => [`${m.taxonomyVer}:${m.prod}`, m.itemId]),
  );
  const itemById = new Map(items.map((it) => [it.id, it]));

  const drawByItem = new Map<string, number>();
  let mappedCount = 0;
  let unmappedCount = 0;
  let unpricedCount = 0;
  for (const line of priced) {
    if (!line.prod) continue; // free-text item: not mappable, not counted
    const itemId = ruleFor.get(`${line.taxonomyVer}:${line.prod}`);
    if (!itemId || !itemById.has(itemId)) {
      unmappedCount++; // has a canonical but no live Item rule (actionable)
      continue;
    }
    mappedCount++;
    if (line.estSource === 'none' || line.lineTotal == null) {
      unpricedCount++; // mapped but no price estimate -> contributes no draw
      continue;
    }
    drawByItem.set(itemId, (drawByItem.get(itemId) ?? 0) + line.lineTotal);
  }

  // Per-Item draws, biggest first (most budget-relevant), name as the tiebreak.
  const forecastItems: ListForecastItem[] = [...drawByItem.entries()]
    .map(([itemId, draw]): ListForecastItem => {
      const it = itemById.get(itemId)!;
      return {
        itemId,
        nm: it.nm,
        typ: it.category.typ,
        trk: it.trk === true,
        draw,
      };
    })
    .sort((a, b) => b.draw - a.draw || a.nm.localeCompare(b.nm));

  const total = forecastItems.reduce((s, i) => s + i.draw, 0);

  return {
    state: forecastItems.length > 0 ? 'ready' : 'empty',
    cur,
    total,
    items: forecastItems,
    mappedCount,
    unmappedCount,
    unpricedCount,
  };
}
