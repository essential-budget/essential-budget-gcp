/**
 * Unit test for RecipeRepository.searchRecipes. A capturing mock is injected as
 * the repository's sql client (BaseRepository uses `transactionClient` as its
 * sqlClient), so the method body runs without a database. It proves the testable
 * logic + the security-relevant query construction: the empty-query short
 * circuit, the row -> API mapping, and that the budget_access RLS clause + the
 * full-text-search pieces (websearch_to_tsquery, the ingredient-name join,
 * archived exclusion) actually reach SQL with the right bind params. The real
 * filtering/ranking behavior is proven end-to-end against Postgres in
 * integration-tests/recipe-search.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import { createRecipeRepository } from '../recipe.repository';

function makeRepo(rows: unknown[]) {
  const captured: { strings: string[]; values: unknown[] } = {
    strings: [],
    values: [],
  };
  // Tagged-template call: sql`... ${v} ...` -> sql(strings, ...values).
  const mockSql = ((strings: TemplateStringsArray, ...values: unknown[]) => {
    captured.strings.push(strings.join(' ? '));
    captured.values.push(...values);
    return Promise.resolve(rows);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  const repo = createRecipeRepository({ transactionClient: mockSql });
  return { repo, captured };
}

const ROW = {
  id: 'r1',
  budget_id: 'b1',
  title: 'Pancakes',
  instructions: null,
  servings: 4,
  prep_minutes: null,
  cook_minutes: null,
  source_published_id: null,
  source_url: null,
  created_by_user_id: 'u1',
  archived: false,
  sort_order: 0,
  created_at: new Date('2026-06-22T00:00:00Z'),
  updated_at: new Date('2026-06-22T00:00:00Z'),
  version: 1,
  ingredient_count: 3,
};

describe('RecipeRepository.searchRecipes', () => {
  it('returns [] for a blank query without touching the database', async () => {
    const { repo, captured } = makeRepo([ROW]);
    expect(await repo.searchRecipes('u1', 'b1', '   ')).toEqual([]);
    expect(captured.values).toHaveLength(0); // sql never invoked
  });

  it('maps rows to the API Recipe shape', async () => {
    const { repo } = makeRepo([ROW]);
    const result = await repo.searchRecipes('u1', 'b1', 'pancake');
    expect(result).toHaveLength(1);
    expect(result[0]).toMatchObject({
      id: 'r1',
      bgt: 'b1',
      title: 'Pancakes',
      serv: 4,
      ingredientCount: 3,
      ver: 1,
    });
  });

  it('embeds the budget_access RLS clause + FTS and binds budgetId/pgUserId/query', async () => {
    const { repo, captured } = makeRepo([ROW]);
    await repo.searchRecipes('u1', 'b1', 'pancake');
    const queryText = captured.strings.join(' ');
    // Security: every row gated by the atomic budget_access clause.
    expect(queryText).toContain('budget_access');
    expect(queryText).toContain('shared_with_user_id');
    expect(queryText).toContain('accepted_at IS NOT NULL');
    // Search: title/instructions vector + ingredient-name join, active only.
    expect(queryText).toContain('websearch_to_tsquery');
    expect(queryText).toContain('recipe_ingredients');
    expect(queryText).toContain('archived = false');
    // Bind params reach SQL (budgetId, pgUserId, and the query for the tsquery).
    expect(captured.values).toContain('b1');
    expect(captured.values).toContain('u1');
    expect(captured.values).toContain('pancake');
  });

  it('scopes rows to the caller FIRST (accessible CTE) before any text match', async () => {
    const { repo, captured } = makeRepo([ROW]);
    await repo.searchRecipes('u1', 'b1', 'pancake');
    const queryText = captured.strings.join(' ');
    // The RLS gate lives in a CTE that the text-matching SELECT reads from, so
    // the substring fallback can never run over rows from another budget.
    const cteIndex = queryText.indexOf('accessible');
    const matchIndex = queryText.indexOf('ILIKE');
    expect(cteIndex).toBeGreaterThanOrEqual(0);
    expect(matchIndex).toBeGreaterThan(cteIndex); // RLS scoping precedes matching
    // The budget_access gate sits inside the CTE, ahead of the search predicates.
    expect(queryText.indexOf('budget_access')).toBeLessThan(matchIndex);
  });

  it('adds the ILIKE substring fallback (so "Pum" can match "Pumpkin Pie")', async () => {
    const { repo, captured } = makeRepo([ROW]);
    await repo.searchRecipes('u1', 'b1', 'Pum');
    const queryText = captured.strings.join(' ');
    // Substring fallback on title, instructions, and ingredient name.
    expect(queryText).toContain('title ILIKE');
    expect(queryText).toContain('instructions ILIKE');
    expect(queryText).toContain('name ILIKE');
    // The wildcarded query is bound (not interpolated) - injection-safe.
    expect(captured.values).toContain('%Pum%');
  });
});

describe('RecipeRepository.createRecipe', () => {
  it('binds source_published_id from provenance (the import path, D8)', async () => {
    const { repo, captured } = makeRepo([
      { ...ROW, source_published_id: 'pub-1' },
    ]);
    const created = await repo.createRecipe(
      'u1',
      'b1',
      { title: 'Pancakes', serv: 4 },
      { srcPub: 'pub-1' },
    );
    expect(created).not.toBeNull();
    const queryText = captured.strings.join(' ');
    // The INSERT carries the provenance column under the atomic budget_access RLS.
    expect(queryText).toContain('source_published_id');
    expect(queryText).toContain('INSERT INTO recipes');
    expect(queryText).toContain('budget_access');
    expect(queryText).toContain("permission IN ('edit', 'owner')");
    // The provenance id is bound (the 8th SELECT value, after the 7 input fields).
    expect(captured.values).toContain('pub-1');
  });

  it('defaults provenance to {} (a manual create binds a null source_published_id)', async () => {
    const { repo, captured } = makeRepo([ROW]);
    const created = await repo.createRecipe('u1', 'b1', { title: 'Plain' });
    expect(created).not.toBeNull();
    // The provenance bind is null when no provenance arg is passed (default = {}).
    // The 8th positional value is source_published_id (index 7 of the SELECT binds).
    expect(captured.values[7]).toBeNull();
  });

  it('returns null when the INSERT writes no row (RLS denied the budget)', async () => {
    const { repo } = makeRepo([]); // WHERE EXISTS false -> no row
    expect(
      await repo.createRecipe('outsider', 'b1', { title: 'Nope' }),
    ).toBeNull();
  });
});
