/**
 * Recipe repository (shopping-list + recipes plan, sections 6.2, 10, 11.1).
 *
 * Budget-scoped CRUD for recipes and their ingredients, sharing the backbone
 * and the same security/idempotency/SSE rules as the shopping list repository:
 * atomic RLS against `budget_access` in every query, mutations in
 * `executeInTransaction()`, idempotent delete, version-stamped SSE routed to the
 * budget's collaborators. Ingredients are replaced wholesale (one PUT), so a
 * recipe carries one version that bumps on header OR ingredient changes.
 *
 * pgUserId for ALL DB ops; firebaseUid for SSE routing only.
 */

import { sql } from '../db/config';
import { BaseRepository, type RepositoryOptions } from './base.repository';
import { VersionConflictError } from '../errors/version-conflict.error';
import { createRecipeEvent } from '../types/events';
import { resolveEntryCanonical } from '../services/shopping/item-set.service';
import { PRODUCT_TAXONOMY_VERSION } from '@my-eb-app/shared';
import type {
  Recipe,
  RecipeIngredient,
  RecipeSummary,
  CreateRecipe,
  UpdateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';

interface RecipeRow {
  id: string;
  budget_id: string;
  title: string;
  instructions: string | null;
  servings: number | null;
  prep_minutes: number | null;
  cook_minutes: number | null;
  source_published_id: string | null;
  source_url: string | null;
  created_by_user_id: string | null;
  archived: boolean;
  sort_order: number;
  created_at: Date;
  updated_at: Date;
  version: number;
  ingredient_count?: number | string;
}

interface RecipeIngredientRow {
  id: string;
  recipe_id: string;
  budget_id: string;
  product_canonical: string | null;
  taxonomy_version: number;
  name: string;
  raw_input: string | null;
  brand: string | null;
  quantity: number | string | null;
  unit: string | null;
  category_hint: string | null;
  note: string | null;
  sort_order: number;
  created_at: Date;
}

function rowToRecipe(row: RecipeRow): Recipe {
  return {
    id: row.id,
    bgt: row.budget_id,
    title: row.title,
    ...(row.instructions && { instr: row.instructions }),
    ...(row.servings != null && { serv: row.servings }),
    ...(row.prep_minutes != null && { prep: row.prep_minutes }),
    ...(row.cook_minutes != null && { cook: row.cook_minutes }),
    ...(row.source_published_id && { srcPub: row.source_published_id }),
    ...(row.source_url && { srcUrl: row.source_url }),
    ...(row.created_by_user_id && { by: row.created_by_user_id }),
    arch: row.archived,
    sort: row.sort_order,
    ingredientCount: Number(row.ingredient_count ?? 0),
    cre: row.created_at,
    upd: row.updated_at,
    ver: row.version,
  };
}

function toRecipeSummary(row: RecipeRow): RecipeSummary {
  return {
    id: row.id,
    bgt: row.budget_id,
    ver: row.version,
    title: row.title,
    ...(row.servings != null && { serv: row.servings }),
    arch: row.archived,
    sort: row.sort_order,
    ingredientCount: Number(row.ingredient_count ?? 0),
  };
}

function rowToIngredient(row: RecipeIngredientRow): RecipeIngredient {
  return {
    id: row.id,
    recipeId: row.recipe_id,
    bgt: row.budget_id,
    ...(row.product_canonical && { prod: row.product_canonical }),
    taxonomyVer: row.taxonomy_version,
    nm: row.name,
    ...(row.raw_input && { raw: row.raw_input }),
    ...(row.brand && { brand: row.brand }),
    qty: row.quantity == null ? 1 : Number(row.quantity),
    ...(row.unit && { unit: row.unit }),
    ...(row.category_hint && { catHint: row.category_hint }),
    ...(row.note && { note: row.note }),
    sort: row.sort_order,
    cre: row.created_at,
  };
}

export class RecipeRepository extends BaseRepository<Recipe> {
  constructor(options?: RepositoryOptions) {
    super(options);
  }

  async getRecipes(
    pgUserId: string,
    budgetId: string,
    includeArchived = false,
  ): Promise<Recipe[]> {
    const rows = await this.sqlClient<RecipeRow[]>`
      SELECT r.*,
             (SELECT count(*) FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
      FROM recipes r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        ${includeArchived ? this.sqlClient`` : this.sqlClient`AND r.archived = false`}
      ORDER BY r.sort_order, r.created_at
    `;
    return rows.map(rowToRecipe);
  }

  /**
   * Most-recently-updated recipes across every budget the user can access, for
   * the home "Recent Recipes" card. Cross-budget RLS: budget_access scoped to
   * this user (accepted, unexpired) with NO single budget_id filter. Returns a
   * lean projection (id, budgetId, label) - the card only needs a title and a
   * deep-link target.
   */
  async listRecentAcrossBudgets(
    pgUserId: string,
    limit = 10,
  ): Promise<
    Array<{ id: string; budgetId: string; budgetName: string; label: string }>
  > {
    const clamped = Math.min(Math.max(Math.floor(limit), 1), 50);
    const rows = await this.sqlClient<
      Array<{
        id: string;
        budget_id: string;
        budget_name: string;
        label: string;
      }>
    >`
      SELECT r.id, r.budget_id, b.name AS budget_name, r.title AS label
      FROM recipes r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      INNER JOIN budgets b ON b.id = r.budget_id
      WHERE ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
        AND (ba.expires_at IS NULL OR ba.expires_at > NOW())
        AND r.archived = false
      ORDER BY r.updated_at DESC
      LIMIT ${clamped}
    `;
    return rows.map((r) => ({
      id: r.id,
      budgetId: r.budget_id,
      budgetName: r.budget_name,
      label: r.label,
    }));
  }

  async getRecipeById(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<Recipe | null> {
    const [row] = await this.sqlClient<RecipeRow[]>`
      SELECT r.*,
             (SELECT count(*) FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
      FROM recipes r
      INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
      WHERE r.id = ${recipeId}::uuid
        AND r.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
    `;
    return row ? rowToRecipe(row) : null;
  }

  async getIngredients(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<RecipeIngredient[]> {
    const rows = await this.sqlClient<RecipeIngredientRow[]>`
      SELECT ri.* FROM recipe_ingredients ri
      INNER JOIN budget_access ba ON ba.budget_id = ri.budget_id
      WHERE ri.recipe_id = ${recipeId}::uuid
        AND ri.budget_id = ${budgetId}::uuid
        AND ba.shared_with_user_id = ${pgUserId}::uuid
        AND ba.accepted_at IS NOT NULL
      ORDER BY ri.sort_order, ri.created_at
    `;
    return rows.map(rowToIngredient);
  }

  /**
   * Search the budget's recipes by title/instructions (the stored
   * `search_vector`) OR ingredient name, scoped to budgets the caller can read
   * (any accepted membership). Archived recipes are excluded. Title/instruction
   * matches rank above the substring/ingredient-only matches.
   *
   * Matching mirrors `fn_search_history`: whole-word full text via
   * `websearch_to_tsquery` (so user free text - quoted phrases, OR, -negation -
   * parses safely and never throws) PLUS an `ILIKE '%q%'` substring fallback, so
   * partial words like "Pum" still find "Pumpkin Pie" (a tsquery lexeme alone
   * never matches inside a longer word). An empty query returns nothing without a
   * round-trip.
   *
   * The caller's readable, active rows are scoped FIRST (the `accessible` CTE,
   * the budget_access RLS gate), so the text match only ever runs over recipes
   * this user is allowed to see - the substring fallback can never read across
   * budgets.
   */
  async searchRecipes(
    pgUserId: string,
    budgetId: string,
    query: string,
  ): Promise<Recipe[]> {
    const q = query.trim();
    if (!q) return [];
    const like = `%${q}%`;
    const rows = await this.sqlClient<RecipeRow[]>`
      WITH accessible AS (
        SELECT r.*
        FROM recipes r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND r.archived = false
      )
      SELECT a.*,
             (SELECT count(*) FROM recipe_ingredients ri WHERE ri.recipe_id = a.id) AS ingredient_count
      FROM accessible a
      WHERE a.search_vector @@ websearch_to_tsquery('english', ${q})
        OR a.title ILIKE ${like}
        OR a.instructions ILIKE ${like}
        OR EXISTS (
          SELECT 1 FROM recipe_ingredients ri
          WHERE ri.recipe_id = a.id
            AND (
              to_tsvector('english', ri.name) @@ websearch_to_tsquery('english', ${q})
              OR ri.name ILIKE ${like}
            )
        )
      ORDER BY ts_rank(a.search_vector, websearch_to_tsquery('english', ${q})) DESC,
               a.sort_order, a.created_at
    `;
    return rows.map(rowToRecipe);
  }

  /**
   * Create a recipe. `provenance.srcPub` is a server-set source_published_id used
   * when a recipe is IMPORTED from a published snapshot (plan section 8, D8): it
   * is never client-supplied (not on `CreateRecipeSchema`), so the column can
   * only be set through this trusted import path.
   */
  async createRecipe(
    pgUserId: string,
    budgetId: string,
    input: CreateRecipe,
    provenance: { srcPub?: string } = {},
  ): Promise<Recipe | null> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<RecipeRow[]>`
        INSERT INTO recipes
          (budget_id, title, instructions, servings, prep_minutes, cook_minutes,
           source_url, source_published_id, created_by_user_id, sort_order)
        SELECT ${budgetId}::uuid, ${input.title}, ${input.instr ?? null},
               ${input.serv ?? null}, ${input.prep ?? null}, ${input.cook ?? null},
               ${input.srcUrl ?? null}, ${provenance.srcPub ?? null}::uuid, ${pgUserId}::uuid,
               COALESCE((SELECT max(sort_order) + 1 FROM recipes WHERE budget_id = ${budgetId}::uuid), 0)
        WHERE EXISTS (
          SELECT 1 FROM budget_access ba
          WHERE ba.budget_id = ${budgetId}::uuid
            AND ba.shared_with_user_id = ${pgUserId}::uuid
            AND ba.accepted_at IS NOT NULL
            AND ba.permission IN ('edit', 'owner')
        )
        RETURNING *
      `;
      if (!row) return null;
      await this.publishRecipeEvent('create', pgUserId, budgetId, row);
      return rowToRecipe(row);
    });
  }

  async updateRecipe(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    patch: UpdateRecipe,
  ): Promise<Recipe | null> {
    return this.executeInTransaction(async () => {
      const [cur] = await this.sqlClient<RecipeRow[]>`
        SELECT r.* FROM recipes r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${recipeId}::uuid AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!cur) return null;
      if (patch.ver !== undefined && cur.version !== patch.ver) {
        throw new VersionConflictError(
          'This recipe was changed by someone else. Refresh and try again.',
          cur.version,
          rowToRecipe(cur),
        );
      }

      const f: Record<string, unknown> = {};
      if (patch.title !== undefined && patch.title !== cur.title) {
        f.title = patch.title;
      }
      if (
        patch.instr !== undefined &&
        (patch.instr ?? null) !== cur.instructions
      ) {
        f.instructions = patch.instr ?? null;
      }
      if (patch.serv !== undefined && (patch.serv ?? null) !== cur.servings) {
        f.servings = patch.serv ?? null;
      }
      if (
        patch.prep !== undefined &&
        (patch.prep ?? null) !== cur.prep_minutes
      ) {
        f.prep_minutes = patch.prep ?? null;
      }
      if (
        patch.cook !== undefined &&
        (patch.cook ?? null) !== cur.cook_minutes
      ) {
        f.cook_minutes = patch.cook ?? null;
      }
      if (patch.arch !== undefined && patch.arch !== cur.archived) {
        f.archived = patch.arch;
      }
      if (patch.sort !== undefined && patch.sort !== cur.sort_order) {
        f.sort_order = patch.sort;
      }
      if (Object.keys(f).length === 0) return rowToRecipe(cur);

      const [row] = await this.sqlClient<RecipeRow[]>`
        UPDATE recipes r
        SET ${sql(f)}, version = r.version + 1
        WHERE r.id = ${recipeId}::uuid
        RETURNING r.*,
          (SELECT count(*) FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
      `;
      await this.publishRecipeEvent('update', pgUserId, budgetId, row);
      return rowToRecipe(row);
    });
  }

  /** Delete a recipe (cascades to ingredients). Idempotent: a second delete is a no-op. */
  async deleteRecipe(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
  ): Promise<boolean> {
    return this.executeInTransaction(async () => {
      const [row] = await this.sqlClient<RecipeRow[]>`
        DELETE FROM recipes r
        WHERE r.id = ${recipeId}::uuid
          AND r.budget_id = ${budgetId}::uuid
          AND EXISTS (
            SELECT 1 FROM budget_access ba
            WHERE ba.budget_id = r.budget_id
              AND ba.shared_with_user_id = ${pgUserId}::uuid
              AND ba.accepted_at IS NOT NULL
              AND ba.permission IN ('edit', 'owner')
          )
        RETURNING *
      `;
      if (!row) return false;
      await this.publishRecipeEvent('delete', pgUserId, budgetId, row);
      return true;
    });
  }

  /**
   * Replace ALL ingredients of a recipe in one transaction, bumping the recipe
   * version and emitting a single recipe-update event. Returns null when the
   * recipe is absent or the caller lacks edit access. Each ingredient is
   * canonicalized identically to every other producer (D14) and stamped with
   * the current taxonomy version.
   */
  async replaceIngredients(
    pgUserId: string,
    budgetId: string,
    recipeId: string,
    ingredients: RecipeIngredientInput[],
  ): Promise<RecipeIngredient[] | null> {
    return this.executeInTransaction(async () => {
      const [recipe] = await this.sqlClient<RecipeRow[]>`
        SELECT r.* FROM recipes r
        INNER JOIN budget_access ba ON ba.budget_id = r.budget_id
        WHERE r.id = ${recipeId}::uuid AND r.budget_id = ${budgetId}::uuid
          AND ba.shared_with_user_id = ${pgUserId}::uuid
          AND ba.accepted_at IS NOT NULL
          AND ba.permission IN ('edit', 'owner')
        FOR UPDATE OF r
      `;
      if (!recipe) return null;

      await this.sqlClient`
        DELETE FROM recipe_ingredients WHERE recipe_id = ${recipeId}::uuid
      `;

      // Per-row inserts: recipes carry a few dozen ingredients at most, and the
      // postgres.js driver cannot type-cast smallint (taxonomy_version) params
      // for a multi-row unnest (same reason receipt_line_items insert per row).
      // The parent recipe is already verified + FOR UPDATE-locked above.
      const inserted: RecipeIngredientRow[] = [];
      for (let idx = 0; idx < ingredients.length; idx++) {
        const ing = ingredients[idx];
        const prod = resolveEntryCanonical({ prod: ing.prod, nm: ing.nm });
        const [row] = await this.sqlClient<RecipeIngredientRow[]>`
          INSERT INTO recipe_ingredients
            (recipe_id, budget_id, product_canonical, taxonomy_version, name,
             raw_input, brand, quantity, unit, category_hint, note, sort_order)
          VALUES
            (${recipeId}::uuid, ${budgetId}::uuid, ${prod}, ${PRODUCT_TAXONOMY_VERSION},
             ${ing.nm}, ${ing.raw ?? null}, ${ing.brand ?? null}, ${ing.qty ?? 1},
             ${ing.unit ?? null}, ${ing.catHint ?? null}, ${ing.note ?? null}, ${idx})
          RETURNING *
        `;
        inserted.push(row);
      }

      const [updated] = await this.sqlClient<RecipeRow[]>`
        UPDATE recipes r SET version = r.version + 1
        WHERE r.id = ${recipeId}::uuid
        RETURNING r.*,
          (SELECT count(*) FROM recipe_ingredients ri WHERE ri.recipe_id = r.id) AS ingredient_count
      `;
      await this.publishRecipeEvent('update', pgUserId, budgetId, updated);
      return inserted.map(rowToIngredient);
    });
  }

  private async publishRecipeEvent(
    action: 'create' | 'update' | 'delete',
    pgUserId: string,
    budgetId: string,
    row: RecipeRow,
  ): Promise<void> {
    if (!this.firebaseUid) return;
    const shared = await this.getBudgetUserIds(pgUserId, budgetId);
    await this.publishEvent(
      createRecipeEvent(
        action,
        this.firebaseUid,
        budgetId,
        row.id,
        toRecipeSummary(row),
        this.correlationId,
        shared,
      ),
    );
  }
}

export function createRecipeRepository(
  options?: RepositoryOptions,
): RecipeRepository {
  return new RecipeRepository(options);
}
