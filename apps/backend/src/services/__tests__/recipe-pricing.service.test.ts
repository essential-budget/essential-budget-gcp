/**
 * Unit test for the recipe "cost to make" composer (recipe-pricing.service). It
 * tests the COMPOSER's orchestration only - that it prices in COOKING mode, maps
 * each stored ingredient to a priceable (manual price omitted, recipes have
 * none), zips the per-ingredient enrichment back by index, and hands the
 * resolved prices + servings to buildRecipeCost.
 *
 * The DB-touching primitives are injected (the composer's optional `deps`
 * seam), so this is a pure, DB-free, leak-free unit test - no bun mock.module,
 * which is process-global and leaks across files. The empty-recipe case runs
 * with the REAL defaults (the short-circuit only calls the pure buildRecipeCost,
 * never the DB), which also exercises the default-deps path. The priced math
 * itself (within/cross-dimension, cost aggregation) is covered in item-set.test.ts.
 */

import { describe, it, expect, mock } from 'bun:test';
import type {
  RecipeIngredient,
  ItemPrice,
  RecipeCost,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  enrichRecipeIngredients,
  type RecipePricingDeps,
} from '../shopping/recipe-pricing.service';
import type {
  PriceableItem,
  ResolveContext,
  PriceMode,
} from '../shopping/item-set.service';

const CTX = { pgUserId: 'u1', budgetId: 'b1' };

function ing(
  over: Partial<RecipeIngredient> & { id: string; nm: string },
): RecipeIngredient {
  const { id, nm, ...rest } = over;
  return {
    recipeId: 'r1',
    bgt: 'b1',
    taxonomyVer: 1,
    qty: 1,
    sort: 0,
    cre: new Date('2026-06-22T00:00:00Z'),
    ...rest,
    id,
    nm,
  };
}

describe('enrichRecipeIngredients (cost-to-make composer)', () => {
  it('short-circuits an empty recipe to a zeroed cost without pricing (real deps)', async () => {
    // No deps injected -> real defaults. The empty branch only calls the pure
    // buildRecipeCost, so there is no DB round-trip.
    const { ingredients, cost } = await enrichRecipeIngredients(
      { serv: 4 },
      [],
      CTX,
    );
    expect(ingredients).toEqual([]);
    expect(cost).toEqual({
      total: 0,
      pricedCount: 0,
      unpricedCount: 0,
      approxCount: 0,
      perServing: 0, // 0 / 4 servings
      cur: 'USD',
    });
  });

  it('omits perServing for an empty recipe with unknown servings', async () => {
    const { cost } = await enrichRecipeIngredients({}, [], CTX);
    expect(cost.perServing).toBeUndefined();
  });

  it('prices in COOKING mode, maps priceables (no manual price), and zips by index', async () => {
    const prices: ItemPrice[] = [
      { estSource: 'personal', estUnitPrice: 350, lineTotal: 175 },
      {
        estSource: 'personal',
        estUnitPrice: 200,
        lineTotal: 200,
        approx: true,
      },
      { estSource: 'none' },
    ];
    const COST: RecipeCost = {
      total: 375,
      pricedCount: 1,
      unpricedCount: 1,
      approxCount: 1,
      perServing: 75,
      cur: 'USD',
    };
    // Typed factory params so .mock.calls carries the real call signature.
    const resolvePrices = mock(
      async (
        _items: PriceableItem[],
        _ctx: ResolveContext,
        _mode?: PriceMode,
      ) => ({
        prices,
        cur: 'USD',
      }),
    );
    const buildRecipeCost = mock(
      (
        _prices: ItemPrice[],
        _serv: number | undefined,
        _cur: string,
      ): RecipeCost => COST,
    );
    const deps: RecipePricingDeps = { resolvePrices, buildRecipeCost };

    const ingredients = [
      ing({ id: 'i1', nm: 'milk', prod: 'milk', qty: 2, unit: 'qt' }),
      ing({ id: 'i2', nm: 'flour', prod: 'flour', qty: 1, unit: 'cup' }),
      ing({ id: 'i3', nm: 'saffron', qty: 1 }), // unkeyed, unpriced
    ];

    const result = await enrichRecipeIngredients(
      { serv: 5 },
      ingredients,
      CTX,
      deps,
    );

    // Priced in cooking mode, with the ctx threaded through.
    expect(resolvePrices).toHaveBeenCalledTimes(1);
    const [priceable, passedCtx, mode] = resolvePrices.mock.calls[0];
    expect(mode).toBe('cooking');
    expect(passedCtx).toBe(CTX);
    expect(priceable).toEqual([
      { prod: 'milk', qty: 2, unit: 'qt', manualUnitPrice: null },
      { prod: 'flour', qty: 1, unit: 'cup', manualUnitPrice: null },
      { prod: null, qty: 1, unit: null, manualUnitPrice: null },
    ]);

    // Enrichment is zipped back onto each stored ingredient by index.
    expect(result.ingredients[0]).toMatchObject({
      id: 'i1',
      nm: 'milk',
      estSource: 'personal',
      lineTotal: 175,
    });
    expect(result.ingredients[1]).toMatchObject({
      id: 'i2',
      approx: true,
      lineTotal: 200,
    });
    expect(result.ingredients[2]).toMatchObject({
      id: 'i3',
      estSource: 'none',
    });
    expect(result.ingredients[2].lineTotal).toBeUndefined();

    // Resolved prices + the header's servings + currency drive the cost.
    expect(buildRecipeCost).toHaveBeenCalledTimes(1);
    expect(buildRecipeCost.mock.calls[0]).toEqual([prices, 5, 'USD']);
    expect(result.cost).toBe(COST);
  });
});
