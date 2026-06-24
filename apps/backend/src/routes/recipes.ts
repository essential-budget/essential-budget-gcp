/**
 * Recipe routes (shopping-list + recipes plan, sections 10, 11.1). Recipes are a
 * second surface over the shared item-set backbone (D9); these routes expose the
 * already-built `RecipeRepository` and price the detail view through the
 * `recipe-pricing` composer, mirroring the shopping-list routes one-for-one.
 *
 * Security on every route (CLAUDE.md rule 4, plan principle 4):
 *   requireAuth (authMiddleware) -> requireBudgetAccess (sets pgUserId + budgetId,
 *   enforces 'view' for reads / 'edit' for mutations) -> Zod validate -> the
 *   repository, whose every query carries the atomic budget_access RLS clause as
 *   a second defence layer. pgUserId is used for ALL DB ops; the firebaseUid for
 *   SSE routing travels via getRepositoryOptions, never as an argument.
 *
 * Recipes are FREE (D4) with ONE exception: "cost to make", search, URL import
 * and authoring are read-and-compute / deterministic parses with no AI, so they
 * have no premium gate. Recipe SCANNING (POST .../scan) is the single AI-costed
 * ingestion path, so it alone is `requirePremium` and draws the unified AI
 * budget (plan section 8.5, D4/D5/D7).
 *
 * Mutations are idempotent (D15): a repeat delete returns success. Version
 * conflicts re-throw to the global onError handler (409 with
 * currentVersion/currentData) so the client can reconcile. Prices are computed
 * at read time only (D8); the detail endpoint prices stored ingredients in the
 * holder's context and never persists an estimate.
 */

import { Hono } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { createRecipeRepository } from '../repositories';
import { authMiddleware, requirePremium } from '../middleware/auth';
import { requireBudgetAccess } from '../utils/access-control';
import { jsonValidator } from '../utils/validation-helpers';
import { getRepositoryOptions } from '../utils/repository-helpers';
import { isVersionConflictError } from '../errors/version-conflict.error';
import { enrichRecipeIngredients } from '../services/shopping/recipe-pricing.service';
import {
  fetchRecipeHtml,
  RecipeFetchError,
} from '../services/shopping/recipe-url-fetch.service';
import {
  extractRecipeJsonLd,
  normalizeJsonLdRecipe,
  buildImportedRecipe,
} from '../services/shopping/recipe-import.service';
import { scanRecipe } from '../services/shopping/recipe-scan.service';
import { checkRateLimit, RATE_LIMITS } from '../utils/rate-limiter';
import {
  CreateRecipeSchema,
  UpdateRecipeSchema,
  ReplaceIngredientsSchema,
  ImportRecipeUrlSchema,
  ScanRecipeSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { RecipeDetail } from '@my-eb-app/shared/schemas/budget-tracker';
import type { DecodedIdToken } from 'firebase-admin/auth';

/**
 * The one I/O dependency of the import-url handler that must be stubbed in tests:
 * the SSRF-guarded outbound page fetch. It is injected through a mutable holder
 * (mirroring `RecipePricingDeps` in recipe-pricing.service) rather than mocked via
 * bun's process-global `mock.module`, because that would also strip the module's
 * other real exports (the SSRF classifiers) for the unrelated unit test that runs
 * in the same `bun test` process. A test overrides `recipeImportDeps.fetchHtml`;
 * the real `RecipeFetchError` class is imported normally so `instanceof` holds.
 */
export interface RecipeImportDeps {
  fetchHtml: typeof fetchRecipeHtml;
}
export const recipeImportDeps: RecipeImportDeps = {
  fetchHtml: fetchRecipeHtml,
};

const recipesApp = new Hono<{
  Variables: {
    user: DecodedIdToken;
    budgetId?: string;
    pgUserId?: string;
  };
}>();

recipesApp.use('*', authMiddleware);

// GET all recipes for a budget (headers only; archived excluded unless asked).
recipesApp.get(
  '/budgets/:budgetId/recipes',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const includeArchived = c.req.query('archived') === 'true';
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const recipes = await repo.getRecipes(
        pgUserId,
        budgetId,
        includeArchived,
      );
      return c.json({ recipes });
    } catch (error) {
      console.error('Error fetching recipes:', error);
      return c.json({ error: 'Failed to fetch recipes' }, 500);
    }
  },
);

// POST create a recipe.
recipesApp.post(
  '/budgets/:budgetId/recipes',
  requireBudgetAccess('edit'),
  jsonValidator(CreateRecipeSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const input = c.req.valid('json');
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const recipe = await repo.createRecipe(pgUserId, budgetId, input);
      if (!recipe) return c.json({ error: 'Budget not found' }, 404);
      return c.json(recipe, 201);
    } catch (error) {
      console.error('Error creating recipe:', error);
      return c.json({ error: 'Failed to create recipe' }, 500);
    }
  },
);

// POST import a recipe from a URL (FREE; plan section 8.5, D10). The server
// fetches the page (SSRF-guarded), reads its schema.org/Recipe JSON-LD, parses
// the ingredient lines deterministically (no AI), and persists via the same
// create + replace-ingredients path as manual authoring (so ingredients are
// canonicalized + taxonomy-stamped identically, D14). Only functional content
// is kept (legal guardrail); `source_url` is stored for provenance. Declared
// before /:recipeId so "import-url" is never captured as a recipe id.
//
// Rate-limited because it triggers an outbound fetch (a cost/abuse surface),
// matching how every other external-call endpoint is bounded (CLAUDE.md rule 4).
recipesApp.post(
  '/budgets/:budgetId/recipes/import-url',
  requireBudgetAccess('edit'),
  jsonValidator(ImportRecipeUrlSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const { url } = c.req.valid('json');

    const rl = await checkRateLimit(
      `recipe-import-url:${pgUserId}`,
      RATE_LIMITS.RECIPE_URL_IMPORT,
    );
    if (!rl.allowed) {
      return c.json(
        { error: 'Too many imports. Try again later.', code: 'rate_limited' },
        429,
      );
    }

    let html: string;
    try {
      html = await recipeImportDeps.fetchHtml(url);
    } catch (error) {
      if (error instanceof RecipeFetchError) {
        // A disallowed URL (bad scheme/host) is the caller's bad input -> 400;
        // a reachable-but-failed fetch is an upstream issue -> 422.
        return c.json({ error: error.message }, error.blocked ? 400 : 422);
      }
      console.error('Error fetching recipe URL:', error);
      return c.json({ error: 'Failed to import recipe' }, 500);
    }

    const node = extractRecipeJsonLd(html);
    const recipe = node ? normalizeJsonLdRecipe(node) : null;
    if (!recipe) {
      // No machine-readable recipe: degrade to manual entry / the premium scan
      // (plan section 8.5). Not an error in our system; a clear 422 the client
      // turns into the "couldn't read this page" fallback prompt.
      return c.json(
        {
          error:
            "We couldn't find a recipe on that page. Try entering it manually or scanning it.",
          code: 'no_recipe_found',
        },
        422,
      );
    }

    const { create, ingredients } = buildImportedRecipe(recipe, url);
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const created = await repo.createRecipe(pgUserId, budgetId, create);
      if (!created) return c.json({ error: 'Budget not found' }, 404);
      if (ingredients.length > 0) {
        await repo.replaceIngredients(
          pgUserId,
          budgetId,
          created.id,
          ingredients,
        );
      }
      // Return the fresh header (its version reflects the ingredient replace).
      const recipeRow = await repo.getRecipeById(
        pgUserId,
        budgetId,
        created.id,
      );
      return c.json(recipeRow ?? created, 201);
    } catch (error) {
      console.error('Error saving imported recipe:', error);
      return c.json({ error: 'Failed to import recipe' }, 500);
    }
  },
);

// POST scan a recipe image / PDF (PREMIUM, AI; plan section 8.5, Phase 8). The
// ONE AI-costed recipe ingestion path (D4/D5/D7): a photo / screenshot / scanned
// PDF of a recipe with no machine-readable data. Gating mirrors the product-
// mapping-suggest precedent exactly: requireBudgetAccess('edit') -> requirePremium
// (403 for free) -> Zod (base64 image/PDF) -> daily rate limit -> the tracked
// Gemini call (draws the unified AI budget under the `recipe-scan` label; a 429
// from the dollar/token cap propagates to the client) -> persist via the SAME
// create + replace-ingredients path as authoring / URL import, so the scanned
// ingredients are canonicalized + taxonomy-stamped identically (D14). A shared-
// budget collaborator (free included) can read the result afterward (D7), since
// it is a normal budget recipe. Declared before /:recipeId so "scan" is never
// captured as a recipe id.
recipesApp.post(
  '/budgets/:budgetId/recipes/scan',
  requireBudgetAccess('edit'),
  requirePremium,
  jsonValidator(ScanRecipeSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const body = c.req.valid('json');
    const options = getRepositoryOptions(c);

    const rl = await checkRateLimit(
      `recipe-scan:${pgUserId}`,
      RATE_LIMITS.RECIPE_SCAN,
    );
    if (!rl.allowed) {
      return c.json(
        {
          error: `Too many scans. Try again in ${Math.ceil(rl.resetInSeconds / 60)} minutes.`,
          code: 'rate_limited',
        },
        429,
      );
    }

    try {
      const outcome = await scanRecipe({
        pgUserId,
        budgetId,
        firebaseUid: c.get('user')!.uid,
        source: body.pdfBase64
          ? { kind: 'pdf', pdfBase64: body.pdfBase64 }
          : { kind: 'image', imageBase64: body.imageBase64! },
        correlationId: options.correlationId,
        options,
      });
      if (!outcome.ok) {
        // No usable recipe read: a clear 422 the client turns into a "couldn't
        // read this" fallback prompt, NOT a persisted empty shell or a 500.
        return c.json({ error: outcome.message, code: outcome.code }, 422);
      }

      // Persist via the shared authoring path (atomic budget_access RLS + the
      // shared canonicalizer live in the repo; D14).
      const repo = createRecipeRepository(options);
      const created = await repo.createRecipe(
        pgUserId,
        budgetId,
        outcome.create,
      );
      if (!created) return c.json({ error: 'Budget not found' }, 404);
      if (outcome.ingredients.length > 0) {
        await repo.replaceIngredients(
          pgUserId,
          budgetId,
          created.id,
          outcome.ingredients,
        );
      }
      // Return the fresh header (its version reflects the ingredient replace).
      const recipeRow = await repo.getRecipeById(
        pgUserId,
        budgetId,
        created.id,
      );
      return c.json(recipeRow ?? created, 201);
    } catch (error) {
      if (error instanceof HTTPException) throw error; // AI budget / token 429s
      console.error('Error scanning recipe:', error);
      return c.json({ error: 'Failed to scan recipe' }, 500);
    }
  },
);

// GET search the budget's own recipes (title/instructions + ingredient name).
// Declared before /:recipeId so the static "search" segment is never captured
// as a recipe id.
recipesApp.get(
  '/budgets/:budgetId/recipes/search',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const q = c.req.query('q') ?? '';
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const recipes = await repo.searchRecipes(pgUserId, budgetId, q);
      return c.json({ recipes });
    } catch (error) {
      console.error('Error searching recipes:', error);
      return c.json({ error: 'Failed to search recipes' }, 500);
    }
  },
);

// GET one recipe with its ingredients priced in the holder's context + the
// "cost to make" estimate (D8/D13).
recipesApp.get(
  '/budgets/:budgetId/recipes/:recipeId',
  requireBudgetAccess(),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const recipeId = c.req.param('recipeId');
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const recipe = await repo.getRecipeById(pgUserId, budgetId, recipeId);
      if (!recipe) return c.json({ error: 'Recipe not found' }, 404);

      const stored = await repo.getIngredients(pgUserId, budgetId, recipeId);
      const { ingredients, cost } = await enrichRecipeIngredients(
        recipe,
        stored,
        { pgUserId, budgetId },
      );
      const detail: RecipeDetail = { recipe, ingredients, cost };
      return c.json(detail);
    } catch (error) {
      console.error('Error fetching recipe detail:', error);
      return c.json({ error: 'Failed to fetch recipe' }, 500);
    }
  },
);

// PUT update a recipe header (rename / instructions / servings / archive / re-sort).
recipesApp.put(
  '/budgets/:budgetId/recipes/:recipeId',
  requireBudgetAccess('edit'),
  jsonValidator(UpdateRecipeSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const recipeId = c.req.param('recipeId');
    const patch = c.req.valid('json');
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const recipe = await repo.updateRecipe(
        pgUserId,
        budgetId,
        recipeId,
        patch,
      );
      if (!recipe) return c.json({ error: 'Recipe not found' }, 404);
      return c.json(recipe);
    } catch (error) {
      if (isVersionConflictError(error)) throw error;
      console.error('Error updating recipe:', error);
      return c.json({ error: 'Failed to update recipe' }, 500);
    }
  },
);

// DELETE a recipe (cascades to ingredients). Idempotent: success even if gone.
recipesApp.delete(
  '/budgets/:budgetId/recipes/:recipeId',
  requireBudgetAccess('edit'),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const recipeId = c.req.param('recipeId');
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      await repo.deleteRecipe(pgUserId, budgetId, recipeId);
      return c.json({ success: true });
    } catch (error) {
      console.error('Error deleting recipe:', error);
      return c.json({ error: 'Failed to delete recipe' }, 500);
    }
  },
);

// PUT replace ALL ingredients of a recipe in one transaction (bumps the recipe
// version, emits one recipe-update SSE). Returns the stored ingredients; the
// client refetches the detail for the recomputed cost + new version.
recipesApp.put(
  '/budgets/:budgetId/recipes/:recipeId/ingredients',
  requireBudgetAccess('edit'),
  jsonValidator(ReplaceIngredientsSchema),
  async (c) => {
    const budgetId = c.get('budgetId')!;
    const pgUserId = c.get('pgUserId')!;
    const recipeId = c.req.param('recipeId');
    const { ingredients: input } = c.req.valid('json');
    try {
      const repo = createRecipeRepository(getRepositoryOptions(c));
      const ingredients = await repo.replaceIngredients(
        pgUserId,
        budgetId,
        recipeId,
        input,
      );
      if (!ingredients) return c.json({ error: 'Recipe not found' }, 404);
      return c.json({ ingredients });
    } catch (error) {
      console.error('Error replacing recipe ingredients:', error);
      return c.json({ error: 'Failed to replace ingredients' }, 500);
    }
  },
);

export default recipesApp;
