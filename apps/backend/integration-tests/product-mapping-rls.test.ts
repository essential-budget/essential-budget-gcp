/**
 * Product -> budget Item mapping RLS, upsert idempotency, cross-budget safety,
 * and Item-delete cascade tests (product-budget-item-mapping plan, Step 2; D15).
 *
 * Every repository mutation embeds an atomic
 * `... AND EXISTS (budget_access ... accepted_at IS NOT NULL AND permission IN
 * ('edit','owner'))` clause - the second defence layer behind requireBudgetAccess.
 * The upsert additionally requires the target Item to live in the SAME budget, so
 * a mapping can never point across budgets. A copy-paste slip would be silent
 * (0 rows, no error), so each path is proven against a non-member (outsider) and
 * a read-only member (viewer), with the owner/editor as positive controls. Also
 * proves the M10 "unmap on Item delete" cascade and the D15 idempotency the UI
 * relies on (re-map replaces + bumps version; repeat delete is a no-op).
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the shopping-list-* tests.
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createProductMappingRepository } from '../src/repositories/product-mapping.repository';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string; // outsider owns this; the owner does NOT belong
let itemA: string;
let itemB: string;
let otherItem: string; // an Item in otherBudgetId (cross-budget target)
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createProductMappingRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`pm-rls-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** A budget with an account + category + one item, returning the item id. */
async function makeItem(
  bId: string,
  name: string,
  track = false,
): Promise<string> {
  const accountId = randomUUID();
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${bId}, ${`Checking ${name}`}, 0, 0)`;
  const categoryId = randomUUID();
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${bId}, ${name}, 'E', 0)`;
  const flowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, track_actuals, sort_order)
    VALUES (${flowId}, ${bId}, ${accountId}, ${categoryId}, ${name}, ${track}, 0)
  `;
  return flowId;
}

beforeAll(async () => {
  ownerId = await makeUser('owner');
  editorId = await makeUser('editor');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider');
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'PM RLS', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'PM RLS Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`pm-rls-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${editorId}, ${`pm-rls-editor-${RUN_ID}@example.com`}, 'edit', NOW()),
      (${budgetId}, ${viewerId}, ${`pm-rls-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`pm-rls-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  itemA = await makeItem(budgetId, 'Groceries', true);
  itemB = await makeItem(budgetId, 'Household', false);
  otherItem = await makeItem(otherBudgetId, 'Other Groceries', true);
});

afterAll(async () => {
  // Budget cascade clears accounts/categories/items/mappings.
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  // Each test starts with a clean mapping set (the unique key is per canonical).
  await sql`DELETE FROM product_budget_mappings WHERE budget_id IN (${budgetId}, ${otherBudgetId})`;
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('product mapping RLS (non-member + read-only member)', () => {
  test('upsert: viewer/outsider cannot map; owner + editor can', async () => {
    expect(
      await repo(outsiderId).upsertMapping(outsiderId, budgetId, {
        prod: 'milk',
        flowId: itemA,
        src: 'M',
      }),
    ).toBeNull();
    expect(
      await repo(viewerId).upsertMapping(viewerId, budgetId, {
        prod: 'milk',
        flowId: itemA,
        src: 'M',
      }),
    ).toBeNull();
    const byOwner = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(byOwner?.flowId).toBe(itemA);
    expect(byOwner?.prod).toBe('milk');
    const byEditor = await repo(editorId).upsertMapping(editorId, budgetId, {
      prod: 'eggs',
      flowId: itemB,
      src: 'M',
    });
    expect(byEditor?.flowId).toBe(itemB);
  });

  test('flowId wire key (slice 5.1): a flowId upsert maps, and emitted rows carry flowId only', async () => {
    const byFlowKey = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'butter',
      flowId: itemA,
      src: 'M',
    });
    expect(byFlowKey?.flowId).toBe(itemA);
    expect(byFlowKey).not.toHaveProperty('itemId');
    const [row] = await repo(ownerId).getMappings(ownerId, budgetId);
    expect(row!.flowId).toBe(itemA);
  });

  test('getMappings: members read; outsider sees nothing', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(await repo(viewerId).getMappings(viewerId, budgetId)).toHaveLength(
      1,
    ); // view can read
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toHaveLength(1);
    expect(await repo(outsiderId).getMappings(outsiderId, budgetId)).toEqual(
      [],
    );
  });

  test('delete: viewer/outsider cannot unmap; owner can', async () => {
    const m = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(
      await repo(outsiderId).deleteMapping(outsiderId, budgetId, m!.id),
    ).toBe(false);
    expect(await repo(viewerId).deleteMapping(viewerId, budgetId, m!.id)).toBe(
      false,
    );
    expect(await repo(ownerId).deleteMapping(ownerId, budgetId, m!.id)).toBe(
      true,
    );
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toEqual([]);
  });
});

describe('product mapping behavior (M2/M6/M8/M10, D15)', () => {
  test('re-mapping a product replaces the Item and bumps version (one row, M2)', async () => {
    const first = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(first?.flowId).toBe(itemA);
    expect(first?.ver).toBe(1);

    const second = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemB,
      src: 'M',
    });
    expect(second?.id).toBe(first?.id); // same row (keyed by canonical)
    expect(second?.flowId).toBe(itemB); // re-pointed
    expect(second?.ver).toBe(2); // version bumped

    const all = await repo(ownerId).getMappings(ownerId, budgetId);
    expect(all).toHaveLength(1); // never a duplicate for the same canonical
  });

  test('a product may map to any Item incl. a non-tracking one (M6)', async () => {
    const m = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'paper towels',
      flowId: itemB, // itemB has track_actuals = false
      src: 'M',
    });
    expect(m?.flowId).toBe(itemB);
  });

  test('cross-budget Item is rejected (cannot map to another budget Item)', async () => {
    const m = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: otherItem, // lives in otherBudgetId
      src: 'M',
    });
    expect(m).toBeNull();
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toEqual([]);
  });

  test('resolveForCanonicals returns mappings for the given products only', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'eggs',
      flowId: itemB,
      src: 'M',
    });
    const resolved = await repo(ownerId).resolveForCanonicals(
      ownerId,
      budgetId,
      ['milk', 'bread'], // bread is unmapped
    );
    expect(resolved).toHaveLength(1);
    expect(resolved[0]!.prod).toBe('milk');
    expect(resolved[0]!.flowId).toBe(itemA);
    expect(
      await repo(ownerId).resolveForCanonicals(ownerId, budgetId, []),
    ).toEqual([]);
  });

  test('deleting the mapped Item unmaps the product (M10 cascade)', async () => {
    const throwaway = await makeItem(budgetId, 'Throwaway', false);
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'bread',
      flowId: throwaway,
      src: 'M',
    });
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toHaveLength(1);

    // Delete the Item (its BEFORE DELETE triggers run; the FK cascade unmaps).
    await sql`DELETE FROM flows WHERE id = ${throwaway}`;

    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toEqual([]);
  });

  test('delete is idempotent (second delete is a no-op)', async () => {
    const m = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(await repo(ownerId).deleteMapping(ownerId, budgetId, m!.id)).toBe(
      true,
    );
    expect(await repo(ownerId).deleteMapping(ownerId, budgetId, m!.id)).toBe(
      false,
    );
  });

  test('SSE fires on create/update/delete', async () => {
    publishSpy.mockClear();
    const m = await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(publishSpy).toHaveBeenCalledTimes(1); // create
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemB,
      src: 'M',
    });
    expect(publishSpy).toHaveBeenCalledTimes(2); // update
    await repo(ownerId).deleteMapping(ownerId, budgetId, m!.id);
    expect(publishSpy).toHaveBeenCalledTimes(3); // delete
  });
});

describe('upsertMany (bulk map-many, receipt "Needs mapping")', () => {
  test('maps many products in one call (owner)', async () => {
    const result = await repo(ownerId).upsertMany(ownerId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' },
      { prod: 'eggs', flowId: itemB, src: 'M' },
      { prod: 'bread', flowId: itemA, src: 'A' },
    ]);
    expect(result.skipped).toEqual([]);
    expect(result.mappings).toHaveLength(3);
    expect(result.mappings.map((m) => m.prod).sort()).toEqual([
      'bread',
      'eggs',
      'milk',
    ]);
    expect(result.mappings.find((m) => m.prod === 'bread')?.src).toBe('A');
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toHaveLength(3);
  });

  test('a cross-budget Item is reported as skipped, the rest still map', async () => {
    const result = await repo(ownerId).upsertMany(ownerId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' },
      { prod: 'caviar', flowId: otherItem, src: 'M' }, // Item in another budget
    ]);
    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0]!.prod).toBe('milk');
    expect(result.skipped).toEqual(['caviar']);
    // Only the valid one persisted.
    const all = await repo(ownerId).getMappings(ownerId, budgetId);
    expect(all).toHaveLength(1);
    expect(all[0]!.prod).toBe('milk');
  });

  test('re-mapping the same products replaces the Item and bumps version (idempotent)', async () => {
    await repo(ownerId).upsertMany(ownerId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' },
      { prod: 'eggs', flowId: itemA, src: 'M' },
    ]);
    const second = await repo(ownerId).upsertMany(ownerId, budgetId, [
      { prod: 'milk', flowId: itemB, src: 'M' },
      { prod: 'eggs', flowId: itemB, src: 'M' },
    ]);
    expect(second.skipped).toEqual([]);
    expect(second.mappings.every((m) => m.flowId === itemB)).toBe(true);
    expect(second.mappings.every((m) => m.ver === 2)).toBe(true); // each re-pointed
    const all = await repo(ownerId).getMappings(ownerId, budgetId);
    expect(all).toHaveLength(2); // no duplicate rows for the same canonicals
  });

  test('viewer/outsider cannot bulk-map (every row skipped, nothing persists)', async () => {
    const denied = await repo(viewerId).upsertMany(viewerId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' },
      { prod: 'eggs', flowId: itemB, src: 'M' },
    ]);
    expect(denied.mappings).toEqual([]);
    expect(denied.skipped.sort()).toEqual(['eggs', 'milk']);
    const denied2 = await repo(outsiderId).upsertMany(outsiderId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' },
    ]);
    expect(denied2.mappings).toEqual([]);
    expect(denied2.skipped).toEqual(['milk']);
    // Nothing the unauthorized callers tried persisted.
    expect(await repo(ownerId).getMappings(ownerId, budgetId)).toEqual([]);
  });

  test('SSE fires once per saved row only (skipped rows fire nothing)', async () => {
    publishSpy.mockClear();
    const result = await repo(ownerId).upsertMany(ownerId, budgetId, [
      { prod: 'milk', flowId: itemA, src: 'M' }, // create -> SSE
      { prod: 'eggs', flowId: itemB, src: 'M' }, // create -> SSE
      { prod: 'caviar', flowId: otherItem, src: 'M' }, // skipped -> no SSE
    ]);
    expect(result.mappings).toHaveLength(2);
    expect(publishSpy).toHaveBeenCalledTimes(2); // one per saved row, none for the skip
  });
});

describe('reassignAllForFlow (M10 reassign-before-delete, Step 5)', () => {
  test('repoints every mapping from one Item to another (owner)', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'eggs',
      flowId: itemA,
      src: 'M',
    });
    const result = await repo(ownerId).reassignAllForFlow(
      ownerId,
      budgetId,
      itemA,
      itemB,
    );
    expect(result).toEqual({ reassigned: 2 });
    const all = await repo(ownerId).getMappings(ownerId, budgetId);
    expect(all).toHaveLength(2);
    expect(all.every((m) => m.flowId === itemB)).toBe(true); // both moved to B
  });

  test('no mappings on the source returns reassigned 0 (a valid no-op, not null)', async () => {
    const result = await repo(ownerId).reassignAllForFlow(
      ownerId,
      budgetId,
      itemA,
      itemB,
    );
    expect(result).toEqual({ reassigned: 0 });
  });

  test('editor can reassign; viewer + outsider cannot (null -> route 404)', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(
      await repo(viewerId).reassignAllForFlow(viewerId, budgetId, itemA, itemB),
    ).toBeNull();
    expect(
      await repo(outsiderId).reassignAllForFlow(
        outsiderId,
        budgetId,
        itemA,
        itemB,
      ),
    ).toBeNull();
    // denied -> the mapping did not move
    expect(
      (await repo(ownerId).getMappings(ownerId, budgetId))[0]!.flowId,
    ).toBe(itemA);
    const result = await repo(editorId).reassignAllForFlow(
      editorId,
      budgetId,
      itemA,
      itemB,
    );
    expect(result).toEqual({ reassigned: 1 });
  });

  test('a cross-budget source or target is rejected (null), nothing moves', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    expect(
      await repo(ownerId).reassignAllForFlow(
        ownerId,
        budgetId,
        itemA,
        otherItem, // target lives in another budget
      ),
    ).toBeNull();
    expect(
      await repo(ownerId).reassignAllForFlow(
        ownerId,
        budgetId,
        otherItem, // source lives in another budget
        itemB,
      ),
    ).toBeNull();
    expect(
      (await repo(ownerId).getMappings(ownerId, budgetId))[0]!.flowId,
    ).toBe(itemA);
  });

  test('SSE fires an update per repointed mapping', async () => {
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'milk',
      flowId: itemA,
      src: 'M',
    });
    await repo(ownerId).upsertMapping(ownerId, budgetId, {
      prod: 'eggs',
      flowId: itemA,
      src: 'M',
    });
    publishSpy.mockClear();
    await repo(ownerId).reassignAllForFlow(ownerId, budgetId, itemA, itemB);
    expect(publishSpy).toHaveBeenCalledTimes(2); // one update per moved mapping
  });
});
