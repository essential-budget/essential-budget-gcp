/**
 * Receipt sync rules + build cache: RLS, write-time precedence, constraint,
 * cascade, cache idempotency/prune, and hook end-to-end tests (receipt-based
 * budgeting v2, slice S3; decision E8) against a REAL database.
 *
 * Every repository mutation embeds an atomic `... AND EXISTS (budget_access
 * ... permission IN ('edit','owner'))` clause - the second defence layer
 * behind requireBudgetAccess. A copy-paste slip would be silent (0 rows, no
 * error), so each path is proven against a non-member (outsider) and a
 * read-only member (viewer), with owner/editor as positive controls. Also
 * proven here, because only a real database can:
 *  - PRECEDENCE: an AI upsert can never overwrite a user ('M') rule; a user
 *    upsert always wins (the ON CONFLICT ... WHERE guard, plan S3's
 *    "user rule > AI rule");
 *  - the 127 CHECK that a product rule can never carry a flow (routing lives
 *    in product_budget_mappings only);
 *  - flow-delete cascade removes ROUTING rules (re-enter residue) while skip
 *    rules survive;
 *  - cache: same-hash idempotency and the newest-N prune;
 *  - the attach/itemize/mapping hooks writing real rules keyed byte-identical
 *    to the residue grouping key.
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching product-mapping-rls.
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
import {
  createReceiptSyncRuleRepository,
  RECEIPT_SYNC_CACHE_KEEP,
} from '../src/repositories/receipt-sync-rule.repository';
import {
  recordMerchantRuleFromAttach,
  recordMerchantSkipFromItemize,
  clearProductSkipsForMappings,
} from '../src/services/receipt-sync-rule-hooks';
import { merchantRuleKey } from '../src/services/receipt-merchant-key';
import { redisService } from '../src/services/redis';

const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let editorId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let otherBudgetId: string; // outsider owns this; the owner does NOT belong
let flowA: string;
let flowB: string;
let otherFlow: string; // a flow in otherBudgetId (cross-budget target)
let scheduleA: string; // a schedule of flowA (the attach hook resolves it)
let receiptId: string; // a receipt with a normalized merchant
let publishSpy: ReturnType<typeof spyOn>;

const repo = () => createReceiptSyncRuleRepository();

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${`firebase_${id}`}, ${`sync-rls-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** A budget flow with its account + category, returning the flow id. */
async function makeFlow(bId: string, name: string): Promise<string> {
  const accountId = randomUUID();
  await sql`INSERT INTO accounts (id, budget_id, name, balance, sort_order) VALUES (${accountId}, ${bId}, ${`Checking ${name}`}, 0, 0)`;
  const categoryId = randomUUID();
  await sql`INSERT INTO categories (id, budget_id, name, type, sort_order) VALUES (${categoryId}, ${bId}, ${name}, 'E', 0)`;
  const flowId = randomUUID();
  await sql`
    INSERT INTO flows (id, budget_id, account_id, category_id, name, spans_period, sort_order)
    VALUES (${flowId}, ${bId}, ${accountId}, ${categoryId}, ${name}, false, 0)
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
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Sync RLS', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${otherBudgetId}, 'Sync RLS Other', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`sync-rls-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${editorId}, ${`sync-rls-editor-${RUN_ID}@example.com`}, 'edit', NOW()),
      (${budgetId}, ${viewerId}, ${`sync-rls-viewer-${RUN_ID}@example.com`}, 'view', NOW()),
      (${otherBudgetId}, ${outsiderId}, ${`sync-rls-outsider-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
  flowA = await makeFlow(budgetId, 'Groceries');
  flowB = await makeFlow(budgetId, 'Household');
  otherFlow = await makeFlow(otherBudgetId, 'Other Groceries');
  scheduleA = randomUUID();
  await sql`
    INSERT INTO schedules (id, flow_id, amount, is_repeating, is_weekly, interval_every)
    VALUES (${scheduleA}, ${flowA}, 5000, true, false, 1)
  `;
  receiptId = randomUUID();
  await sql`
    INSERT INTO receipts (id, budget_id, receipt_date, merchant_raw, merchant_normalized, subtotal_amount, total_amount)
    VALUES (${receiptId}, ${budgetId}, '2026-07-15', 'Walmart #1041', 'walmart', 2000, 2000)
  `;
});

afterAll(async () => {
  // Budget cascade clears flows/schedules/receipts/rules/cache.
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${editorId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(async () => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
  await sql`DELETE FROM receipt_sync_rules WHERE budget_id IN (${budgetId}, ${otherBudgetId})`;
  await sql`DELETE FROM receipt_sync_build_cache WHERE budget_id IN (${budgetId}, ${otherBudgetId})`;
});
afterEach(() => {
  publishSpy.mockRestore();
});

const merchantInput = (flowId: string | null) => ({
  kind: 'M' as const,
  key: 'walmart',
  flowId,
});

describe('receipt_sync_rules RLS (non-member + read-only member)', () => {
  test('upsert: viewer/outsider cannot write; owner + editor can', async () => {
    expect(
      await repo().upsertUserRule(outsiderId, budgetId, merchantInput(flowA)),
    ).toBeNull();
    expect(
      await repo().upsertUserRule(viewerId, budgetId, merchantInput(flowA)),
    ).toBeNull();
    const [{ count: afterDenied }] = await sql<Array<{ count: string }>>`
      SELECT COUNT(*) AS count FROM receipt_sync_rules WHERE budget_id = ${budgetId}
    `;
    expect(Number(afterDenied)).toBe(0); // silent 0-row refusal, nothing written

    const byOwner = await repo().upsertUserRule(
      ownerId,
      budgetId,
      merchantInput(flowA),
    );
    expect(byOwner?.flowId).toBe(flowA);
    expect(byOwner?.source).toBe('M');
    const byEditor = await repo().upsertUserRule(editorId, budgetId, {
      kind: 'M',
      key: 'target',
      flowId: flowB,
    });
    expect(byEditor?.flowId).toBe(flowB);
  });

  test('getRules: members read; outsider sees nothing', async () => {
    await repo().upsertUserRule(ownerId, budgetId, merchantInput(flowA));
    expect(await repo().getRules(viewerId, budgetId)).toHaveLength(1);
    expect(await repo().getRules(outsiderId, budgetId)).toEqual([]);
  });

  test('a routing target flow from ANOTHER budget is refused (no row)', async () => {
    expect(
      await repo().upsertUserRule(ownerId, budgetId, {
        kind: 'M',
        key: 'walmart',
        flowId: otherFlow,
      }),
    ).toBeNull();
    expect(await repo().getRules(ownerId, budgetId)).toEqual([]);
  });

  test('deleteProductSkips: viewer refused, editor deletes', async () => {
    await repo().upsertAiRule(editorId, budgetId, {
      kind: 'P',
      key: 'milk',
      flowId: null,
      taxonomyVer: 1,
    });
    expect(
      await repo().deleteProductSkips(viewerId, budgetId, ['milk'], 1),
    ).toBe(0);
    expect(
      await repo().deleteProductSkips(editorId, budgetId, ['milk'], 1),
    ).toBe(1);
  });

  test('cache: viewer store writes nothing; editor stores; outsider reads nothing', async () => {
    const hash = 'a'.repeat(64);
    const result = { newCategories: [], flows: [], rules: [] };
    await repo().storeCachedBuild(
      viewerId,
      budgetId,
      hash,
      'test-model',
      result,
    );
    expect(await repo().getCachedBuild(ownerId, budgetId, hash)).toBeNull();

    await repo().storeCachedBuild(
      editorId,
      budgetId,
      hash,
      'test-model',
      result,
    );
    expect(await repo().getCachedBuild(ownerId, budgetId, hash)).toEqual({
      residueHash: hash,
      model: 'test-model',
      result: result as never,
    });
    expect(await repo().getCachedBuild(outsiderId, budgetId, hash)).toBeNull();
  });
});

describe('write-time precedence: user rule > AI rule', () => {
  test('an AI upsert never overwrites a user rule (row survives byte-for-byte)', async () => {
    const user = await repo().upsertUserRule(
      ownerId,
      budgetId,
      merchantInput(flowA),
    );
    expect(user?.source).toBe('M');

    const blocked = await repo().upsertAiRule(editorId, budgetId, {
      kind: 'M',
      key: 'walmart',
      flowId: flowB, // the AI disagrees; it must lose
    });
    expect(blocked).toBeNull();

    const [rule] = await repo().getRules(ownerId, budgetId);
    expect(rule.flowId).toBe(flowA);
    expect(rule.source).toBe('M');
    expect(rule.ver).toBe(1); // untouched, not even a version bump
  });

  test('an AI upsert updates an AI rule; a user upsert overwrites an AI rule', async () => {
    const ai1 = await repo().upsertAiRule(
      editorId,
      budgetId,
      merchantInput(flowA),
    );
    expect(ai1?.source).toBe('A');

    const ai2 = await repo().upsertAiRule(editorId, budgetId, {
      kind: 'M',
      key: 'walmart',
      flowId: flowB,
    });
    expect(ai2?.flowId).toBe(flowB);
    expect(ai2?.ver).toBe(2);

    const user = await repo().upsertUserRule(
      ownerId,
      budgetId,
      merchantInput(flowA),
    );
    expect(user?.source).toBe('M');
    expect(user?.flowId).toBe(flowA);
    expect(user?.ver).toBe(3);
  });

  test('a user upsert replaces a user rule (latest user decision wins), including flipping route <-> skip', async () => {
    await repo().upsertUserRule(ownerId, budgetId, merchantInput(flowA));
    const skip = await repo().upsertUserRule(
      ownerId,
      budgetId,
      merchantInput(null),
    );
    expect(skip?.flowId).toBeNull();
    expect((await repo().getRules(ownerId, budgetId))[0].flowId).toBeNull();
  });
});

describe('constraints and cascade', () => {
  test("the 127 CHECK rejects a product ROUTING row (kind 'P' + flow)", async () => {
    await expect(
      repo().upsertUserRule(ownerId, budgetId, {
        kind: 'P',
        key: 'milk',
        flowId: flowA,
        taxonomyVer: 1,
      }),
    ).rejects.toThrow(/receipt_sync_rules_product_skip_only/);
  });

  test('deleting the target flow cascades the ROUTING rule away; skip rules survive', async () => {
    const cascadeFlow = await makeFlow(budgetId, `Cascade ${RUN_ID}`);
    await repo().upsertUserRule(ownerId, budgetId, {
      kind: 'M',
      key: 'cascade-mart',
      flowId: cascadeFlow,
    });
    await repo().upsertUserRule(ownerId, budgetId, {
      kind: 'M',
      key: 'skip-mart',
      flowId: null,
    });

    await sql`DELETE FROM flows WHERE id = ${cascadeFlow}`;

    const rules = await repo().getRules(ownerId, budgetId);
    expect(rules.map((r) => r.key)).toEqual(['skip-mart']);
  });

  test('product skips are per taxonomy version', async () => {
    await repo().upsertAiRule(editorId, budgetId, {
      kind: 'P',
      key: 'milk',
      flowId: null,
      taxonomyVer: 1,
    });
    await repo().upsertAiRule(editorId, budgetId, {
      kind: 'P',
      key: 'milk',
      flowId: null,
      taxonomyVer: 2,
    });
    expect(await repo().getRules(ownerId, budgetId)).toHaveLength(2);
    expect(
      await repo().deleteProductSkips(editorId, budgetId, ['milk'], 2),
    ).toBe(1);
    const left = await repo().getRules(ownerId, budgetId);
    expect(left).toHaveLength(1);
    expect(left[0].taxonomyVer).toBe(1);
  });
});

describe('build cache idempotency and prune', () => {
  const result = { newCategories: [], flows: [], rules: [] };

  test('a same-hash re-store is a no-op (first result kept)', async () => {
    const hash = 'b'.repeat(64);
    await repo().storeCachedBuild(ownerId, budgetId, hash, 'model-one', result);
    await repo().storeCachedBuild(ownerId, budgetId, hash, 'model-two', result);
    const cached = await repo().getCachedBuild(ownerId, budgetId, hash);
    expect(cached?.model).toBe('model-one');
    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT COUNT(*) AS count FROM receipt_sync_build_cache WHERE budget_id = ${budgetId}
    `;
    expect(Number(count)).toBe(1);
  });

  test(`stores are pruned to the newest ${RECEIPT_SYNC_CACHE_KEEP} per budget`, async () => {
    for (let i = 0; i < RECEIPT_SYNC_CACHE_KEEP + 2; i++) {
      // Distinct hashes: a unique 2-digit prefix per row.
      const unique = (String(i).padStart(2, '0') + 'c'.repeat(62)).slice(0, 64);
      await repo().storeCachedBuild(ownerId, budgetId, unique, 'm', result);
    }
    const [{ count }] = await sql<Array<{ count: string }>>`
      SELECT COUNT(*) AS count FROM receipt_sync_build_cache WHERE budget_id = ${budgetId}
    `;
    expect(Number(count)).toBe(RECEIPT_SYNC_CACHE_KEEP);
    // The newest survives, the oldest was pruned.
    const newest = ('11' + 'c'.repeat(62)).slice(0, 64);
    const oldest = ('00' + 'c'.repeat(62)).slice(0, 64);
    expect(
      await repo().getCachedBuild(ownerId, budgetId, newest),
    ).not.toBeNull();
    expect(await repo().getCachedBuild(ownerId, budgetId, oldest)).toBeNull();
  });
});

describe('attach/confirm hooks against the real schema', () => {
  test('the attach hook resolves the schedule flow and writes a routing rule keyed like the residue', async () => {
    await recordMerchantRuleFromAttach(
      { pgUserId: ownerId, budgetId },
      receiptId,
      scheduleA,
    );
    const [rule] = await repo().getRules(ownerId, budgetId);
    expect(rule).toMatchObject({
      kind: 'M',
      key: merchantRuleKey('walmart', 'Walmart #1041'),
      flowId: flowA,
      source: 'M',
      taxonomyVer: 0,
    });
  });

  test('the itemize hook writes a merchant SKIP verdict', async () => {
    await recordMerchantSkipFromItemize(
      { pgUserId: editorId, budgetId },
      receiptId,
    );
    const [rule] = await repo().getRules(ownerId, budgetId);
    expect(rule).toMatchObject({ kind: 'M', key: 'walmart', flowId: null });
  });

  test('hooks are RLS-bound: a viewer action writes nothing (and does not throw)', async () => {
    await recordMerchantRuleFromAttach(
      { pgUserId: viewerId, budgetId },
      receiptId,
      scheduleA,
    );
    await recordMerchantSkipFromItemize(
      { pgUserId: viewerId, budgetId },
      receiptId,
    );
    expect(await repo().getRules(ownerId, budgetId)).toEqual([]);
  });

  test('the mapping hook clears a product skip so a later unmap re-opens the product', async () => {
    await repo().upsertAiRule(editorId, budgetId, {
      kind: 'P',
      key: 'milk',
      flowId: null,
      taxonomyVer: 1,
    });
    await clearProductSkipsForMappings({ pgUserId: editorId, budgetId }, [
      { prod: 'milk', taxonomyVer: 1 },
    ]);
    expect(await repo().getRules(ownerId, budgetId)).toEqual([]);
  });
});
