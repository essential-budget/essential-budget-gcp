/**
 * Bug batch R013: deleting a category never deletes the flows filed under it.
 *
 * Drives the real `CategoryRepository.delete` over a dispatching `sql` stub (a
 * `transactionClient` binds `this.sqlClient`, so the whole delete runs on the
 * stub) and asserts both the decision and the statements it issues: which
 * refusals happen before any write, that target and replacement are locked in
 * one id-ordered statement with the RLS check embedded, that the final DELETE
 * re-checks flows and subcategories in SQL, and what is published. The real
 * SQL semantics (locks, cascades, concurrency) are covered against Postgres in
 * integration-tests/category-delete-replacement.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createCategoryRepository } from '../category.repository';
import {
  CategoryHasSubcategoriesError,
  CategoryReplacementRequiredError,
  InvalidReplacementCategoryError,
  isCategoryError,
} from '../../errors/category.errors';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const TARGET = '44444444-4444-4444-8444-444444444444';
const REPLACEMENT = '55555555-5555-4555-8555-555555555555';
const FLOW = '99999999-9999-4999-8999-999999999999';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const NOW = new Date('2026-07-01T12:00:00.000Z');

interface Captured {
  query: string;
  values: unknown[];
}

type LockedRow = { id: string; parent_id: string | null; type: string };

interface Scenario {
  /** Rows the id-ordered lock returns (target and/or replacement). */
  locked: LockedRow[];
  /** Dependents counted before the delete, and again if it removes nothing. */
  counts?: Array<{ flows: number; children: number }>;
  /** Rows the guarded DELETE returns. */
  deleted?: Array<{ id: string }>;
}

const targetRow = (over: Partial<LockedRow> = {}): LockedRow => ({
  id: TARGET,
  parent_id: null,
  type: 'E',
  ...over,
});
const replacementRow = (over: Partial<LockedRow> = {}): LockedRow => ({
  id: REPLACEMENT,
  parent_id: null,
  type: 'E',
  ...over,
});

const flowRow = () => ({
  id: FLOW,
  budget_id: BUDGET,
  account_id: ACC,
  category_id: REPLACEMENT,
  transfer_to_account_id: null,
  name: 'Groceries',
  description: null,
  bank_description: null,
  plaid_stream_id: null,
  track_actuals: false,
  auto_pay: false,
  sort_order: 100,
  version: 2,
  created_at: NOW,
  updated_at: NOW,
});

function stubSql(captured: Captured[], scenario: Scenario) {
  const counts = [...(scenario.counts ?? [{ flows: 0, children: 0 }])];
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/SELECT c\.id, c\.parent_id, c\.type FROM categories c/.test(q))
      return Promise.resolve(scenario.locked);
    if (/AS children/.test(q))
      return Promise.resolve([counts.length > 1 ? counts.shift() : counts[0]]);
    if (/DELETE FROM categories c/.test(q))
      return Promise.resolve(scenario.deleted ?? [{ id: TARGET }]);
    if (/UPDATE flows i/.test(q) && /SET category_id/.test(q))
      return Promise.resolve([{ destination_valid: true, id: FLOW }]);
    if (/SELECT i\.\* FROM flows i/.test(q))
      return Promise.resolve([flowRow()]);
    if (/FROM categories/.test(q))
      return Promise.resolve([
        {
          id: REPLACEMENT,
          budget_id: BUDGET,
          type: 'E',
          name: 'Food',
          description: null,
          icon_name: null,
          sort_order: 1,
          parent_id: null,
          created_at: NOW,
          updated_at: NOW,
        },
      ]);
    if (/FROM accounts/.test(q))
      return Promise.resolve([
        {
          id: ACC,
          budget_id: BUDGET,
          name: 'Checking',
          description: null,
          balance: 100000,
          icon_name: null,
          sort_order: 1,
          created_at: NOW,
          updated_at: NOW,
        },
      ]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function run(
  scenario: Scenario,
  replacementCategoryId?: string,
  categoryId = TARGET,
) {
  const captured: Captured[] = [];
  const queue: DataChangeEvent[] = [];
  const promise = createCategoryRepository({
    transactionClient: stubSql(captured, scenario),
    firebaseUid: 'fb-uid',
    correlationId: 'cid-1',
    eventQueue: queue,
  }).delete(PG_USER, BUDGET, categoryId, replacementCategoryId);
  return { promise, captured, queue };
}

const writes = (captured: Captured[]) =>
  captured.filter((c) => /^\s*(UPDATE|DELETE|INSERT)/.test(c.query));

describe('category delete refuses before writing anything', () => {
  it('rejects the category as its own replacement before any SQL', async () => {
    const { promise, captured } = run({ locked: [] }, TARGET);
    await expect(promise).rejects.toBeInstanceOf(
      InvalidReplacementCategoryError,
    );
    expect(captured).toHaveLength(0);
  });

  it('treats a missing or inaccessible target as an idempotent no-op', async () => {
    const { promise, captured, queue } = run({ locked: [] }, REPLACEMENT);
    await expect(promise).resolves.toBeUndefined();
    expect(writes(captured)).toHaveLength(0);
    expect(queue).toHaveLength(0);
  });

  it.each([
    ['missing, other-budget or inaccessible', [targetRow()]],
    ['a different type', [targetRow(), replacementRow({ type: 'I' })]],
    [
      'a child of the target',
      [targetRow(), replacementRow({ parent_id: TARGET })],
    ],
  ])(
    'rejects a replacement that is %s with one 400 shape',
    async (_, locked) => {
      const { promise, captured } = run(
        { locked, counts: [{ flows: 3, children: 0 }] },
        REPLACEMENT,
      );
      const error = await promise.catch((e: unknown) => e);
      expect(error).toBeInstanceOf(InvalidReplacementCategoryError);
      expect((error as InvalidReplacementCategoryError).statusCode).toBe(400);
      expect(
        (error as InvalidReplacementCategoryError).toResponseBody(),
      ).toEqual({
        error: (error as Error).message,
        code: 'INVALID_REPLACEMENT_CATEGORY',
      });
      expect(writes(captured)).toHaveLength(0);
    },
  );

  it('refuses a category with subcategories (409) instead of deleting them', async () => {
    const { promise, captured } = run({
      locked: [targetRow()],
      counts: [{ flows: 0, children: 2 }],
    });
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CategoryHasSubcategoriesError);
    expect((error as CategoryHasSubcategoriesError).statusCode).toBe(409);
    expect((error as CategoryHasSubcategoriesError).code).toBe(
      'CATEGORY_HAS_SUBCATEGORIES',
    );
    expect(writes(captured)).toHaveLength(0);
  });

  it('refuses flows without a replacement (409 with the flow count) and deletes no flow', async () => {
    const { promise, captured } = run({
      locked: [targetRow()],
      counts: [{ flows: 3, children: 0 }],
    });
    const error = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CategoryReplacementRequiredError);
    expect(
      (error as CategoryReplacementRequiredError).toResponseBody(),
    ).toEqual({
      error:
        'This category is used by 3 flows. Choose a replacement category to move them to.',
      code: 'CATEGORY_REPLACEMENT_REQUIRED',
      flowCount: 3,
    });
    expect(writes(captured)).toHaveLength(0);
  });

  it('words the refusal for a single flow', () => {
    expect(new CategoryReplacementRequiredError(1).message).toBe(
      'This category is used by 1 flow. Choose a replacement category to move it to.',
    );
    expect(isCategoryError(new CategoryReplacementRequiredError(1))).toBe(true);
    expect(isCategoryError(new Error('other'))).toBe(false);
  });
});

describe('category delete locking and guarded statements', () => {
  it('locks target and replacement in one id-ordered statement with RLS and budget checks', async () => {
    const { promise, captured } = run(
      { locked: [targetRow(), replacementRow()] },
      REPLACEMENT,
    );
    await promise;
    const lock = captured.find((c) =>
      /SELECT c\.id, c\.parent_id, c\.type FROM categories c/.test(c.query),
    )!;
    expect(lock.query).toContain('ORDER BY c.id');
    expect(lock.query).toContain('FOR UPDATE OF c');
    expect(lock.query).toContain('budget_access ba');
    expect(lock.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(lock.values).toContainEqual([TARGET, REPLACEMENT]);
    expect(lock.values).toContain(BUDGET);
  });

  it('locks only the target when there is no replacement', async () => {
    const { promise, captured, queue } = run({ locked: [targetRow()] });
    await promise;
    const lock = captured.find((c) => /FOR UPDATE OF c/.test(c.query))!;
    expect(lock.values).toContainEqual([TARGET]);
    // No flows: nothing re-pointed, one plain category delete event.
    expect(captured.some((c) => /UPDATE flows i/.test(c.query))).toBe(false);
    expect(queue).toHaveLength(1);
    expect(queue[0].eventType).not.toBe('composite');
  });

  it('re-checks flows and subcategories inside the final DELETE and never deletes children', async () => {
    const { promise, captured } = run({ locked: [targetRow()] });
    await promise;
    const deletes = captured.filter((c) =>
      /DELETE FROM categories c/.test(c.query),
    );
    expect(deletes).toHaveLength(1);
    expect(deletes[0].query).toContain(
      'NOT EXISTS (SELECT 1 FROM flows f WHERE f.category_id = c.id)',
    );
    expect(deletes[0].query).toContain(
      'NOT EXISTS (SELECT 1 FROM categories ch WHERE ch.parent_id = c.id)',
    );
    expect(deletes[0].query).toContain('RETURNING c.id');
    expect(captured.some((c) => /DELETE FROM flows/.test(c.query))).toBe(false);
  });

  it('moves the flows to a valid replacement, then publishes one composite with them', async () => {
    const { promise, captured, queue } = run(
      {
        locked: [targetRow(), replacementRow()],
        counts: [{ flows: 1, children: 0 }],
      },
      REPLACEMENT,
    );
    await promise;
    const move = captured.find(
      (c) => /UPDATE flows i/.test(c.query) && /SET category_id/.test(c.query),
    )!;
    expect(move.values).toContain(REPLACEMENT);
    expect(move.values).toContain(TARGET);
    const moveAt = captured.indexOf(move);
    const deleteAt = captured.findIndex((c) =>
      /DELETE FROM categories c/.test(c.query),
    );
    expect(moveAt).toBeLessThan(deleteAt);

    expect(queue).toHaveLength(1);
    const composite = queue[0] as DataChangeEvent & {
      affectedEntities?: { categories?: string[]; flows?: string[] };
      data?: { flows?: Array<{ id: string }> };
    };
    expect(composite.eventType).toBe('composite');
    expect(composite.affectedEntities!.categories).toEqual([TARGET]);
    expect(composite.affectedEntities!.flows).toEqual([FLOW]);
    expect(composite.data!.flows![0].id).toBe(FLOW);
  });

  it('refuses (409) when the guarded DELETE removes nothing because a flow is still there', async () => {
    const { promise, queue } = run(
      {
        locked: [targetRow(), replacementRow()],
        counts: [
          { flows: 1, children: 0 },
          { flows: 1, children: 0 },
        ],
        deleted: [],
      },
      REPLACEMENT,
    );
    await expect(promise).rejects.toBeInstanceOf(
      CategoryReplacementRequiredError,
    );
    expect(queue).toHaveLength(0);
  });

  it('refuses (409) when the guarded DELETE finds a subcategory after all', async () => {
    const { promise } = run({
      locked: [targetRow()],
      counts: [
        { flows: 0, children: 0 },
        { flows: 0, children: 1 },
      ],
      deleted: [],
    });
    await expect(promise).rejects.toBeInstanceOf(CategoryHasSubcategoriesError);
  });

  it('never reports success when the guarded DELETE removes nothing for any other reason', async () => {
    const { promise } = run({
      locked: [targetRow()],
      counts: [{ flows: 0, children: 0 }],
      deleted: [],
    });
    await expect(promise).rejects.toThrow('Category was not deleted');
  });

  it('refuses to publish without a Firebase UID (rolls the delete back)', async () => {
    const captured: Captured[] = [];
    const promise = createCategoryRepository({
      transactionClient: stubSql(captured, { locked: [targetRow()] }),
      correlationId: 'cid-1',
      eventQueue: [],
    }).delete(PG_USER, BUDGET, TARGET);
    await expect(promise).rejects.toThrow('Missing firebaseUid');
  });
});

// D-128 review: Postgres returns uuids lower-case, and the repository compares
// ids as strings, so ids arriving upper-case from the URL must be normalized
// or the target reads as missing and a valid replacement as refused.
describe('category delete matches ids case-insensitively', () => {
  // TARGET and REPLACEMENT are all digits, so use ids with hex letters.
  const HEX_TARGET = 'abcdef44-4444-4444-8444-444444444444';
  const HEX_REPLACEMENT = 'fedcba55-5555-4555-8555-555555555555';

  it('deletes the category when the target id arrives upper-case', async () => {
    const { promise, captured } = run(
      {
        locked: [targetRow({ id: HEX_TARGET })],
        deleted: [{ id: HEX_TARGET }],
      },
      undefined,
      HEX_TARGET.toUpperCase(),
    );
    await promise;
    const del = captured.find((c) => /DELETE FROM categories c/.test(c.query));
    expect(del).toBeDefined();
    expect(del!.values).toContain(HEX_TARGET);
  });

  it('moves the flows to a valid replacement that arrives upper-case', async () => {
    const { promise, captured } = run(
      {
        locked: [
          targetRow({ id: HEX_TARGET }),
          replacementRow({ id: HEX_REPLACEMENT }),
        ],
        counts: [{ flows: 1, children: 0 }],
        deleted: [{ id: HEX_TARGET }],
      },
      HEX_REPLACEMENT.toUpperCase(),
      HEX_TARGET,
    );
    await promise;
    const move = captured.find(
      (c) => /UPDATE flows i/.test(c.query) && /SET category_id/.test(c.query),
    );
    expect(move).toBeDefined();
    expect(move!.values).toContain(HEX_REPLACEMENT);
  });

  it('still refuses a child replacement when the target id arrives upper-case', async () => {
    const { promise, captured } = run(
      {
        locked: [
          targetRow({ id: HEX_TARGET }),
          replacementRow({ id: HEX_REPLACEMENT, parent_id: HEX_TARGET }),
        ],
        counts: [{ flows: 1, children: 0 }],
      },
      HEX_REPLACEMENT,
      HEX_TARGET.toUpperCase(),
    );
    await expect(promise).rejects.toBeInstanceOf(
      InvalidReplacementCategoryError,
    );
    expect(writes(captured)).toHaveLength(0);
  });

  it('still refuses a mixed-case self-replacement before any SQL', async () => {
    const { promise, captured } = run(
      { locked: [] },
      HEX_TARGET.toUpperCase(),
      HEX_TARGET,
    );
    await expect(promise).rejects.toBeInstanceOf(
      InvalidReplacementCategoryError,
    );
    expect(captured).toHaveLength(0);
  });
});
