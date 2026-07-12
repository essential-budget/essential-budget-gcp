/**
 * Unit tests for the pure forecast math (`buildListForecast`) - the per-Flow
 * projected-draw grouping (M7, Step 4). Imports only the dependency-free compute
 * module (no repositories / DB), so it stays a fast, isolated unit test; the
 * orchestrator's RLS-checked reads are covered by
 * integration-tests/shopping-intelligence.test.ts. Fixture `flowId` keys are
 * the mapping's legacy wire name for the mapped Flow.
 */

import { describe, test, expect } from 'bun:test';
import { buildListForecast } from '../shopping/list-forecast.compute';
import type {
  EnrichedShoppingListItem,
  ProductFlowMapping,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';

/** Minimal priced list item (only the fields buildListForecast reads). */
function line(
  prod: string | undefined,
  estSource: string,
  lineTotal: number | undefined,
  taxonomyVer = 1,
): EnrichedShoppingListItem {
  return {
    prod,
    taxonomyVer,
    estSource,
    lineTotal,
  } as unknown as EnrichedShoppingListItem;
}

function rule(
  prod: string,
  flowId: string, // wire key: the mapped Flow's id
  taxonomyVer = 1,
): ProductFlowMapping {
  return { prod, flowId, taxonomyVer } as unknown as ProductFlowMapping;
}

function item(
  id: string,
  nm: string,
  typ: 'I' | 'E' | 'T',
  trk: boolean,
): Flow {
  return { id, nm, trk, category: { typ } } as unknown as Flow;
}

describe('buildListForecast', () => {
  test('groups priced lines by mapped Item, biggest draw first', () => {
    const f = buildListForecast(
      [
        line('milk', 'personal', 600), // -> groceries
        line('eggs', 'personal', 250), // -> groceries
        line('nails', 'community', 500), // -> home
      ],
      [
        rule('milk', 'groceries'),
        rule('eggs', 'groceries'),
        rule('nails', 'home'),
      ],
      [
        item('groceries', 'Weekly groceries', 'E', true),
        item('home', 'Home supplies', 'E', false),
      ],
      'USD',
    );

    expect(f.state).toBe('ready');
    expect(f.total).toBe(1350);
    expect(f.flows.map((i) => i.flowId)).toEqual(['groceries', 'home']); // 850 > 500
    expect(f.flows[0]).toEqual({
      flowId: 'groceries',
      nm: 'Weekly groceries',
      typ: 'E',
      trk: true,
      draw: 850,
    });
    expect(f.flows[1].trk).toBe(false); // non-tracking Flow still shown (M6)
    expect(f.mappedCount).toBe(3);
    expect(f.unmappedCount).toBe(0);
    expect(f.unpricedCount).toBe(0);
  });

  test('counts a canonical with no rule as unmapped; ignores free-text lines', () => {
    const f = buildListForecast(
      [
        line('milk', 'personal', 300), // mapped
        line('candy', 'personal', 200), // canonical, no rule -> unmapped
        line(undefined, 'none', undefined), // free-text -> ignored entirely
      ],
      [rule('milk', 'groceries')],
      [item('groceries', 'Groceries', 'E', true)],
      'USD',
    );
    expect(f.total).toBe(300);
    expect(f.mappedCount).toBe(1);
    expect(f.unmappedCount).toBe(1); // candy only; the free-text line is not counted
    expect(f.unpricedCount).toBe(0);
  });

  test('a mapped line with no price is unpriced (counted, adds no draw)', () => {
    const f = buildListForecast(
      [
        line('milk', 'personal', 300),
        line('soap', 'none', undefined), // mapped but unpriced
      ],
      [rule('milk', 'groceries'), rule('soap', 'groceries')],
      [item('groceries', 'Groceries', 'E', true)],
      'USD',
    );
    expect(f.total).toBe(300);
    expect(f.mappedCount).toBe(2);
    expect(f.unpricedCount).toBe(1);
    expect(f.flows).toHaveLength(1);
    expect(f.flows[0].draw).toBe(300);
  });

  test('a rule in a different taxonomy version does not match (treated unmapped)', () => {
    const f = buildListForecast(
      [line('milk', 'personal', 300, 2)], // line at v2
      [rule('milk', 'groceries', 1)], // rule at v1
      [item('groceries', 'Groceries', 'E', true)],
      'USD',
    );
    expect(f.state).toBe('empty');
    expect(f.unmappedCount).toBe(1);
    expect(f.mappedCount).toBe(0);
  });

  test('no mapped + priced products -> state empty, carrying the tally', () => {
    const f = buildListForecast(
      [line('mystery', 'personal', 100)], // canonical, no rule
      [],
      [],
      'USD',
    );
    expect(f.state).toBe('empty');
    expect(f.total).toBe(0);
    expect(f.flows).toEqual([]);
    expect(f.unmappedCount).toBe(1);
  });

  test('a mapping pointing at a deleted Item is treated as unmapped', () => {
    const f = buildListForecast(
      [line('milk', 'personal', 300)],
      [rule('milk', 'ghost-item')], // rule survives but the Item is gone
      [], // no live Items
      'USD',
    );
    expect(f.state).toBe('empty');
    expect(f.unmappedCount).toBe(1);
  });
});
