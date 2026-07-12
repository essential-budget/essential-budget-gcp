/**
 * Pure forecast math for the per-Flow shopping-list budget forecast (M7, Step 4).
 *
 * Kept dependency-free (type-only imports, erased at runtime) and separate from
 * `list-forecast.service.ts` so the grouping / tallies / ordering are unit-tested
 * directly without pulling the repository + DB graph into the test process. The
 * service does the RLS-checked reads and hands the rows here. The forecast
 * response keys renamed with the wire in slice 5.1 (`flows`, per-draw `flowId`).
 */

import type { Flow } from '@my-eb-app/shared/types/budget-tracker';
import type {
  EnrichedShoppingListItem,
  ProductFlowMapping,
  ListBudgetForecast,
  ListForecastFlow,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * Group already-priced list items by their mapped Flow and produce the per-Flow
 * projected draw.
 *
 * - `priced`: the list's items enriched with a price estimate (holder context).
 * - `mappings`: the remembered rules for those products (resolveForCanonicals).
 * - `flows`: the budget's live Flows, for the name / category type / track flag.
 * - `cur`: the currency the prices are in.
 *
 * A line with no canonical is not mappable and is ignored. A canonical with no
 * live rule is `unmapped` (actionable). A mapped line with no price estimate is
 * `unpriced` (counted, but adds no draw). A mapped + priced line adds its line
 * total to that Flow's draw. Non-tracking Flows still appear (M6), flagged
 * `trk: false`.
 */
export function buildListForecast(
  priced: EnrichedShoppingListItem[],
  mappings: ProductFlowMapping[],
  flows: Flow[],
  cur: string,
): ListBudgetForecast {
  const ruleFor = new Map(
    mappings.map((m) => [`${m.taxonomyVer}:${m.prod}`, m.flowId]),
  );
  const flowById = new Map(flows.map((f) => [f.id, f]));

  const drawByFlow = new Map<string, number>();
  let mappedCount = 0;
  let unmappedCount = 0;
  let unpricedCount = 0;
  for (const line of priced) {
    if (!line.prod) continue; // free-text item: not mappable, not counted
    const flowId = ruleFor.get(`${line.taxonomyVer}:${line.prod}`);
    if (!flowId || !flowById.has(flowId)) {
      unmappedCount++; // has a canonical but no live Flow rule (actionable)
      continue;
    }
    mappedCount++;
    if (line.estSource === 'none' || line.lineTotal == null) {
      unpricedCount++; // mapped but no price estimate -> contributes no draw
      continue;
    }
    drawByFlow.set(flowId, (drawByFlow.get(flowId) ?? 0) + line.lineTotal);
  }

  // Per-Flow draws, biggest first (most budget-relevant), name as the tiebreak.
  const forecastFlows: ListForecastFlow[] = [...drawByFlow.entries()]
    .map(([flowId, draw]): ListForecastFlow => {
      const f = flowById.get(flowId)!;
      return {
        flowId,
        nm: f.nm,
        typ: f.category.typ,
        trk: f.trk === true,
        draw,
      };
    })
    .sort((a, b) => b.draw - a.draw || a.nm.localeCompare(b.nm));

  const total = forecastFlows.reduce((s, i) => s + i.draw, 0);

  return {
    state: forecastFlows.length > 0 ? 'ready' : 'empty',
    cur,
    total,
    flows: forecastFlows,
    mappedCount,
    unmappedCount,
    unpricedCount,
  };
}
