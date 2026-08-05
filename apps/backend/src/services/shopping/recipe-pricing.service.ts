/**
 * Recipe "cost to make" read-model pricing (shopping-list + recipes plan,
 * sections 7.1, 7.3, 9). The recipe analog of `list-pricing.service`: prices are
 * NEVER stored (D8); they are computed at read time for whoever holds the recipe
 * by feeding the stored ingredients through the shared `resolvePrices` primitive
 * in COOKING mode (ingredient quantities are in cooking terms, so units convert
 * within-dimension, bridge cross-dimension by density where there is one, and
 * otherwise coarsen to an `approx` estimate, D13 + density plan D.2),
 * folding the per-ingredient enrichment back onto each stored ingredient, and
 * summing into the "cost to make" estimate.
 *
 * Kept separate from the surface-agnostic item-set backbone so that backbone
 * stays shared by lists AND recipes; this composer knows the recipe-detail shape
 * (`EnrichedRecipeIngredient` + `RecipeCost`, with per-serving from the header).
 */

import type postgres from 'postgres';
import type {
  Recipe,
  RecipeIngredient,
  EnrichedRecipeIngredient,
  RecipeCost,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  resolvePrices,
  buildRecipeCost,
  type PriceableItem,
} from './item-set.service';

type Sql = postgres.Sql | postgres.TransactionSql;

/**
 * The DB-touching primitives this composer orchestrates. Injectable so the
 * composer's own logic (cooking mode, priceable mapping, index-zip, the empty
 * short-circuit) can be unit-tested without a database, mirroring this
 * codebase's provider-injection convention (e.g. TrackedAIProvider's optional
 * `provider`). Production callers omit it and get the real implementations.
 */
export interface RecipePricingDeps {
  resolvePrices: typeof resolvePrices;
  buildRecipeCost: typeof buildRecipeCost;
}

const DEFAULT_DEPS: RecipePricingDeps = { resolvePrices, buildRecipeCost };

/**
 * Resolve a per-ingredient estimate for a recipe's stored ingredients in the
 * holder's context and build the "cost to make" total (an estimate, D13). A
 * recipe with no ingredients short-circuits to a zeroed USD cost without a DB
 * round-trip (mirrors the list composer's empty-basket cold start); the zeroed
 * cost still carries a per-serving figure when servings are known, exactly as
 * `buildRecipeCost` would compute it.
 */
export async function enrichRecipeIngredients(
  recipe: Pick<Recipe, 'serv'>,
  ingredients: RecipeIngredient[],
  ctx: { pgUserId: string; budgetId: string; sql?: Sql },
  deps: RecipePricingDeps = DEFAULT_DEPS,
): Promise<{ ingredients: EnrichedRecipeIngredient[]; cost: RecipeCost }> {
  if (ingredients.length === 0) {
    return {
      ingredients: [],
      cost: deps.buildRecipeCost([], recipe.serv, 'USD'),
    };
  }

  // Recipes carry no manual/override price (check/assign/manual state is
  // list-only), so every ingredient prices from history/community alone.
  const priceable: PriceableItem[] = ingredients.map((i) => ({
    prod: i.prod ?? null,
    qty: i.qty,
    unit: i.unit ?? null,
    manualUnitPrice: null,
  }));

  const { prices, cur } = await deps.resolvePrices(priceable, ctx, 'cooking');

  const enriched: EnrichedRecipeIngredient[] = ingredients.map((ing, idx) => ({
    ...ing,
    ...prices[idx],
  }));

  return {
    ingredients: enriched,
    cost: deps.buildRecipeCost(prices, recipe.serv, cur),
  };
}
