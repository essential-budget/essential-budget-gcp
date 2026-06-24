/**
 * Unit test for PublishedItemSetRepository via an injected capturing sql client
 * (BaseRepository uses `transactionClient` as its sqlClient; executeInTransaction
 * runs the callback inline when one is set). It proves the method logic without a
 * database: the source is read under the atomic budget_access edit clause (no
 * access -> null, nothing published), the snapshot built from the source is
 * price-free, re-publish UPDATEs in place (keeps the row) vs first-publish
 * INSERTs with a generated slug, a slug collision retries, unpublish + listOwn +
 * getPublicBySlug shape correctly, and a jsonb snapshot returned as a string is
 * parsed. The real RLS + persistence is proven in integration-tests/publishing.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import { createPublishedItemSetRepository } from '../published-item-set.repository';

interface Call {
  sql: string;
  values: unknown[];
}

/** A captured snapshot param the mock `.json()` produced, so we can assert on it. */
const JSON_PARAM = Symbol('jsonParam');
interface JsonParam {
  [JSON_PARAM]: true;
  value: unknown;
}
function isJsonParam(v: unknown): v is JsonParam {
  return typeof v === 'object' && v !== null && JSON_PARAM in v;
}

interface MockOpts {
  /** Rows the source list/recipe SELECT returns ([] = no access). */
  sourceHeader?: Array<Record<string, unknown>>;
  sourceItems?: Array<Record<string, unknown>>;
  /** Rows the re-publish UPDATE returns ([] = no existing row -> INSERT path). */
  updateRows?: Array<Record<string, unknown>>;
  /** How many INSERT attempts throw a slug collision before one succeeds. */
  slugCollisions?: number;
  /** A non-collision error the INSERT throws (must propagate, not retry). */
  insertError?: unknown;
  /** Rows getPublicBySlug / listOwn return. */
  selectRows?: Array<Record<string, unknown>>;
  /** Rows the unpublish DELETE returns ([] = nothing deleted). */
  deleteRows?: Array<Record<string, unknown>>;
}

function makeRepo(opts: MockOpts = {}) {
  const calls: Call[] = [];
  let insertAttempt = 0;

  // Tagged-template handler; also callable as a function (the dynamic column-name
  // fragment) and carries a `.json()` method (the jsonb param helper).
  const mockSql = ((
    strings: TemplateStringsArray | string,
    ...values: unknown[]
  ) => {
    // Called as sql('source_list_id') -> a column-name fragment passthrough.
    if (typeof strings === 'string') return strings;

    const sql = strings.join(' ? ');
    calls.push({ sql, values });

    if (/FROM shopping_lists sl/.test(sql) || /FROM recipes r/.test(sql)) {
      return Promise.resolve(opts.sourceHeader ?? []);
    }
    if (
      /FROM shopping_list_items/.test(sql) ||
      /FROM recipe_ingredients/.test(sql)
    ) {
      return Promise.resolve(opts.sourceItems ?? []);
    }
    if (/UPDATE published_item_sets/.test(sql)) {
      return Promise.resolve(opts.updateRows ?? []);
    }
    if (/INSERT INTO published_item_sets/.test(sql)) {
      if (opts.insertError !== undefined) {
        return Promise.reject(opts.insertError);
      }
      if (insertAttempt < (opts.slugCollisions ?? 0)) {
        insertAttempt++;
        return Promise.reject({ code: '23505' }); // unique_violation on slug
      }
      const slug = values[5]; // slug is the 6th VALUES param
      return Promise.resolve([
        {
          id: 'pub-1',
          owner_user_id: values[0],
          source_budget_id: values[1],
          source_list_id: values[2],
          source_recipe_id: values[3],
          kind: values[4],
          slug,
          title: values[6],
          snapshot: isJsonParam(values[7]) ? values[7].value : values[7],
          created_at: new Date('2026-06-23T00:00:00Z'),
          updated_at: new Date('2026-06-23T00:00:00Z'),
        },
      ]);
    }
    if (/DELETE FROM published_item_sets/.test(sql)) {
      return Promise.resolve(opts.deleteRows ?? []);
    }
    if (/SELECT \* FROM published_item_sets/.test(sql)) {
      return Promise.resolve(opts.selectRows ?? []);
    }
    if (/SELECT slug, kind, title, snapshot/.test(sql)) {
      return Promise.resolve(opts.selectRows ?? []);
    }
    if (/SELECT id, snapshot/.test(sql)) {
      return Promise.resolve(opts.selectRows ?? []);
    }
    return Promise.resolve([]);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  }) as any;
  mockSql.json = (value: unknown): JsonParam => ({ [JSON_PARAM]: true, value });

  const repo = createPublishedItemSetRepository({ transactionClient: mockSql });
  const find = (re: RegExp) => calls.filter((c) => re.test(c.sql));
  return { repo, calls, find };
}

const listHeader = [{ name: 'Weekly groceries' }];
const listItems = [
  {
    product_canonical: 'milk',
    name: 'Milk',
    raw_input: null,
    brand: null,
    quantity: '2',
    unit: 'gal',
    category_hint: null,
    note: null,
  },
];

describe('PublishedItemSetRepository.publishList', () => {
  it('reads the source under the edit RLS clause and inserts a price-free snapshot', async () => {
    const { repo, calls, find } = makeRepo({
      sourceHeader: listHeader,
      sourceItems: listItems,
    });
    const result = await repo.publishList('u1', 'b1', 'l1');
    expect(result).not.toBeNull();
    expect(result!.kind).toBe('list');
    expect(result!.slug).toMatch(/^weekly-groceries-[a-z0-9]{6}$/);
    expect(result!.srcListId).toBe('l1');

    // Source verified with the atomic budget_access edit clause + FOR UPDATE.
    const verify = find(/FROM shopping_lists sl/)[0].sql;
    expect(verify).toContain('budget_access');
    expect(verify).toContain("permission IN ('edit', 'owner')");
    expect(verify).toContain('FOR UPDATE');

    // The inserted snapshot carries items but no price field (D8).
    const insert = find(/INSERT INTO published_item_sets/)[0];
    const snapParam = insert.values[7] as JsonParam;
    const snap = JSON.stringify(snapParam.value);
    expect(snap).toContain('milk');
    expect(snap).not.toContain('manualUnitPrice');
    expect(snap).not.toContain('lineTotal');

    // First-publish path: tried the UPDATE, found nothing, then INSERTed.
    expect(calls.some((c) => /UPDATE published_item_sets/.test(c.sql))).toBe(
      true,
    );
  });

  it('returns null and publishes nothing when the source is not edit-accessible', async () => {
    const { repo, find } = makeRepo({ sourceHeader: [] });
    const result = await repo.publishList('u1', 'b1', 'l1');
    expect(result).toBeNull();
    expect(find(/INSERT INTO published_item_sets/)).toHaveLength(0);
    expect(find(/UPDATE published_item_sets/)).toHaveLength(0);
  });

  it('passes an opt-in headlineTotal into the snapshot', async () => {
    const { repo, find } = makeRepo({
      sourceHeader: listHeader,
      sourceItems: listItems,
    });
    await repo.publishList('u1', 'b1', 'l1', { headlineTotal: 4200 });
    const insert = find(/INSERT INTO published_item_sets/)[0];
    const snap = (insert.values[7] as JsonParam).value as {
      headlineTotal?: number;
    };
    expect(snap.headlineTotal).toBe(4200);
  });

  it('re-publish UPDATEs in place (keeps the row) and does not INSERT', async () => {
    const { repo, find } = makeRepo({
      sourceHeader: listHeader,
      sourceItems: listItems,
      updateRows: [
        {
          id: 'pub-existing',
          owner_user_id: 'u1',
          source_budget_id: 'b1',
          source_list_id: 'l1',
          source_recipe_id: null,
          kind: 'list',
          slug: 'weekly-groceries-keep01',
          title: 'Weekly groceries',
          snapshot: { kind: 'list', title: 'Weekly groceries', items: [] },
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });
    const result = await repo.publishList('u1', 'b1', 'l1');
    expect(result!.id).toBe('pub-existing');
    expect(result!.slug).toBe('weekly-groceries-keep01');
    expect(find(/INSERT INTO published_item_sets/)).toHaveLength(0);
  });

  it('retries a slug collision then succeeds', async () => {
    const { repo, find } = makeRepo({
      sourceHeader: listHeader,
      sourceItems: listItems,
      slugCollisions: 2,
    });
    const result = await repo.publishList('u1', 'b1', 'l1');
    expect(result).not.toBeNull();
    // 2 collisions + 1 success = 3 INSERT attempts.
    expect(find(/INSERT INTO published_item_sets/)).toHaveLength(3);
  });

  it('propagates a non-collision INSERT error (does not retry)', async () => {
    const { repo, find } = makeRepo({
      sourceHeader: listHeader,
      sourceItems: listItems,
      insertError: new Error('connection lost'),
    });
    await expect(repo.publishList('u1', 'b1', 'l1')).rejects.toThrow(
      'connection lost',
    );
    // A non-collision error is re-thrown on the first attempt, not retried.
    expect(find(/INSERT INTO published_item_sets/)).toHaveLength(1);
  });
});

describe('PublishedItemSetRepository.publishRecipe', () => {
  const recipeHeader = [
    {
      title: 'Pancakes',
      instructions: 'Mix and cook.',
      servings: 4,
      prep_minutes: 5,
      cook_minutes: 10,
      source_url: 'https://example.com/p',
    },
  ];
  const recipeIngredients = [
    {
      product_canonical: 'flour',
      name: 'flour',
      raw_input: null,
      brand: null,
      quantity: '2',
      unit: 'cup',
      category_hint: null,
      note: null,
    },
  ];

  it('snapshots the recipe metadata (functional content only) and inserts', async () => {
    const { repo, find } = makeRepo({
      sourceHeader: recipeHeader,
      sourceItems: recipeIngredients,
    });
    const result = await repo.publishRecipe('u1', 'b1', 'r1');
    expect(result!.kind).toBe('recipe');
    expect(result!.srcRecipeId).toBe('r1');

    const verify = find(/FROM recipes r/)[0].sql;
    expect(verify).toContain("permission IN ('edit', 'owner')");

    const snap = (
      find(/INSERT INTO published_item_sets/)[0].values[7] as JsonParam
    ).value as Record<string, unknown>;
    expect(snap.instructions).toBe('Mix and cook.');
    expect(snap.servings).toBe(4);
    expect(snap.prepMinutes).toBe(5);
    expect(snap.cookMinutes).toBe(10);
    expect(snap.sourceUrl).toBe('https://example.com/p');
  });

  it('returns null when the recipe is not edit-accessible', async () => {
    const { repo } = makeRepo({ sourceHeader: [] });
    expect(await repo.publishRecipe('u1', 'b1', 'r1')).toBeNull();
  });
});

describe('PublishedItemSetRepository.unpublish', () => {
  it('returns true when a row was deleted (owner-scoped)', async () => {
    const { repo, find } = makeRepo({ deleteRows: [{ id: 'pub-1' }] });
    expect(await repo.unpublish('u1', 'pub-1')).toBe(true);
    const del = find(/DELETE FROM published_item_sets/)[0].sql;
    expect(del).toContain('owner_user_id');
  });

  it('returns false (idempotent) when nothing was deleted', async () => {
    const { repo } = makeRepo({ deleteRows: [] });
    expect(await repo.unpublish('u1', 'missing')).toBe(false);
  });
});

describe('PublishedItemSetRepository.listOwn', () => {
  it('maps owner rows and parses a snapshot returned as a JSON string', async () => {
    const { repo } = makeRepo({
      selectRows: [
        {
          id: 'pub-1',
          owner_user_id: 'u1',
          source_budget_id: 'b1',
          source_list_id: 'l1',
          source_recipe_id: null,
          kind: 'list',
          slug: 'groceries-aaa111',
          title: 'Groceries',
          // jsonb returned as a STRING (the unsafe()/driver path) -> must parse.
          snapshot: JSON.stringify({
            kind: 'list',
            title: 'Groceries',
            items: [],
          }),
          created_at: new Date(),
          updated_at: new Date(),
        },
      ],
    });
    const own = await repo.listOwn('u1');
    expect(own).toHaveLength(1);
    expect(own[0].snapshot.title).toBe('Groceries'); // parsed from the string
    expect(own[0].srcRecipeId).toBeNull();
  });
});

describe('PublishedItemSetRepository.getPublicBySlug', () => {
  it('returns the minimal public view (object snapshot) for a known slug', async () => {
    const { repo } = makeRepo({
      selectRows: [
        {
          slug: 'pancakes-bbb222',
          kind: 'recipe',
          title: 'Pancakes',
          snapshot: { kind: 'recipe', title: 'Pancakes', items: [] },
        },
      ],
    });
    const view = await repo.getPublicBySlug('pancakes-bbb222');
    expect(view).not.toBeNull();
    expect(Object.keys(view!).sort()).toEqual([
      'kind',
      'slug',
      'snapshot',
      'title',
    ]);
  });

  it('returns null for an unknown slug', async () => {
    const { repo } = makeRepo({ selectRows: [] });
    expect(await repo.getPublicBySlug('nope')).toBeNull();
  });
});

describe('PublishedItemSetRepository.getForImportBySlug', () => {
  it('returns the publish id + parsed snapshot for a known slug', async () => {
    const { repo, find } = makeRepo({
      selectRows: [
        {
          id: 'pub-9',
          snapshot: { kind: 'list', title: 'Weekly', items: [{ nm: 'Milk' }] },
        },
      ],
    });
    const src = await repo.getForImportBySlug('weekly-abc123');
    expect(src).not.toBeNull();
    expect(src!.id).toBe('pub-9');
    expect(src!.snapshot.items).toHaveLength(1);
    // It is the narrow id+snapshot SELECT (no SELECT *), slug-scoped only.
    const q = find(/SELECT id, snapshot/);
    expect(q).toHaveLength(1);
    expect(q[0].values).toContain('weekly-abc123');
  });

  it('parses a jsonb snapshot returned as a JSON string', async () => {
    const { repo } = makeRepo({
      selectRows: [
        {
          id: 'pub-10',
          snapshot: JSON.stringify({
            kind: 'recipe',
            title: 'Pancakes',
            items: [],
          }),
        },
      ],
    });
    const src = await repo.getForImportBySlug('pancakes-xyz');
    expect(src!.snapshot.kind).toBe('recipe');
    expect(src!.snapshot.title).toBe('Pancakes');
  });

  it('returns null for an unknown slug', async () => {
    const { repo } = makeRepo({ selectRows: [] });
    expect(await repo.getForImportBySlug('nope')).toBeNull();
  });
});

describe('slugify edge cases (via publishList)', () => {
  it('falls back to a stem for a symbol-only title', async () => {
    const { repo } = makeRepo({
      sourceHeader: [{ name: '!!!' }],
      sourceItems: [],
    });
    const result = await repo.publishList('u1', 'b1', 'l1');
    expect(result!.slug).toMatch(/^item-[a-z0-9]{6}$/);
  });
});
