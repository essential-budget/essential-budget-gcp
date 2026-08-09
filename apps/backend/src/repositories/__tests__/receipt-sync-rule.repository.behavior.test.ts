/**
 * Behavior coverage for ReceiptSyncRuleRepository (receipt-based budgeting
 * v2, slice S3; decision E8): the RLS-shaped SQL each method issues, the
 * write-time precedence seam (a user upsert overwrites unconditionally; an AI
 * upsert's ON CONFLICT update is guarded so it can never replace a user
 * rule), merchant-vs-product key handling, and the cache's insert-then-prune
 * shape. Same harness as the other repository behavior tests: the real
 * methods run over a dispatching `sql` stub bound via `transactionClient`.
 * Full SQL semantics against a real database (including the precedence
 * outcomes and RLS refusals) are in
 * integration-tests/receipt-sync-rules-rls.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

// Static imports are hoisted, so the db-config env defaults must be set before
// the repository module loads -> dynamic import (route-test pattern).
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const { createReceiptSyncRuleRepository, RECEIPT_SYNC_CACHE_KEEP } =
  await import('../receipt-sync-rule.repository');

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const HASH = 'a'.repeat(64);

const ruleRow = (over: Record<string, unknown> = {}) => ({
  id: '55555555-5555-4555-8555-555555555555',
  budget_id: BUDGET,
  kind: 'M',
  rule_key: 'costco',
  taxonomy_version: 0,
  flow_id: FLOW,
  created_by_user_id: PG_USER,
  source: 'M',
  created_at: new Date('2026-08-01T12:00:00.000Z'),
  updated_at: new Date('2026-08-01T12:00:00.000Z'),
  version: 1,
  ...over,
});

interface Captured {
  query: string;
  values: unknown[];
}

interface StubConfig {
  selectRows?: Array<Record<string, unknown>>;
  insertRows?: Array<Record<string, unknown>>;
  deleteRows?: Array<Record<string, unknown>>;
  cacheRows?: Array<Record<string, unknown>>;
}

function stubSql(captured: Captured[], cfg: StubConfig = {}) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/INSERT INTO receipt_sync_rules/.test(q))
      return Promise.resolve(cfg.insertRows ?? [ruleRow()]);
    if (/DELETE FROM receipt_sync_rules sr/.test(q))
      return Promise.resolve(cfg.deleteRows ?? []);
    if (/SELECT sr\.\* FROM receipt_sync_rules sr/.test(q))
      return Promise.resolve(cfg.selectRows ?? [ruleRow()]);
    if (/FROM receipt_sync_build_cache bc/.test(q))
      return Promise.resolve(cfg.cacheRows ?? []);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(captured: Captured[], cfg?: StubConfig) {
  return createReceiptSyncRuleRepository({
    transactionClient: stubSql(captured, cfg),
    correlationId: 'cid-sync-rules',
  });
}

describe('ReceiptSyncRuleRepository reads', () => {
  it('getRules issues the accepted-access RLS join and maps rows to the wire shape', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    const [rule] = await repo.getRules(PG_USER, BUDGET);

    expect(rule).toEqual({
      id: '55555555-5555-4555-8555-555555555555',
      bgt: BUDGET,
      kind: 'M',
      key: 'costco',
      taxonomyVer: 0,
      flowId: FLOW,
      source: 'M',
      ver: 1,
    });
    const q = captured[0];
    expect(q.query).toContain('INNER JOIN budget_access ba');
    expect(q.query).toContain('ba.accepted_at IS NOT NULL');
    expect(q.values).toContain(PG_USER);
  });

  it('getCachedBuild reads through the RLS join and returns null on a miss', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, { cacheRows: [] });
    expect(await repo.getCachedBuild(PG_USER, BUDGET, HASH)).toBeNull();

    const hit = makeRepo([], {
      cacheRows: [
        {
          residue_hash: HASH,
          model: 'gemini-3.1-pro-preview',
          result: { x: 1 },
        },
      ],
    });
    expect(await hit.getCachedBuild(PG_USER, BUDGET, HASH)).toEqual({
      residueHash: HASH,
      model: 'gemini-3.1-pro-preview',
      result: { x: 1 } as never,
    });
    expect(captured[0].query).toContain('INNER JOIN budget_access ba');
  });
});

describe('ReceiptSyncRuleRepository upsert precedence seam', () => {
  const input = { kind: 'M' as const, key: 'costco', flowId: FLOW };

  it('a USER upsert binds the unconditional-overwrite flag (latest user decision wins)', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    const rule = await repo.upsertUserRule(PG_USER, BUDGET, input);

    expect(rule?.source).toBe('M');
    const q = captured.find((c) =>
      /INSERT INTO receipt_sync_rules/.test(c.query),
    )!;
    // The edit-level RLS and the flow-in-budget guard are embedded.
    expect(q.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(q.query).toContain('FROM flows f');
    expect(q.query).toContain(
      'ON CONFLICT (budget_id, kind, rule_key, taxonomy_version)',
    );
    // The DO UPDATE guard: `WHERE <overwrite> OR source <> 'M'`, bound true.
    expect(q.query).toContain("OR receipt_sync_rules.source <> 'M'");
    expect(q.values).toContain(true);
    expect(q.values).not.toContain(false);
    // Source bound as 'M'.
    expect(q.values).toContain('M');
  });

  it('an AI upsert binds the guard false so a user rule is never overwritten', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, {
      insertRows: [ruleRow({ source: 'A', version: 2 })],
    });
    const rule = await repo.upsertAiRule(PG_USER, BUDGET, input);

    expect(rule?.source).toBe('A');
    const q = captured.find((c) =>
      /INSERT INTO receipt_sync_rules/.test(c.query),
    )!;
    expect(q.values).toContain(false);
    expect(q.values).toContain('A');
  });

  it('a blocked AI upsert (no row returned) resolves null, not a throw', async () => {
    const repo = makeRepo([], { insertRows: [] });
    expect(await repo.upsertAiRule(PG_USER, BUDGET, input)).toBeNull();
  });

  it('merchant rules pin taxonomy_version 0; product rules default to 1', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, {
      insertRows: [
        ruleRow({
          kind: 'P',
          rule_key: 'milk',
          taxonomy_version: 1,
          flow_id: null,
        }),
      ],
    });
    await repo.upsertUserRule(PG_USER, BUDGET, {
      kind: 'M',
      key: 'costco',
      flowId: FLOW,
      taxonomyVer: 7, // ignored for merchants
    });
    await repo.upsertAiRule(PG_USER, BUDGET, {
      kind: 'P',
      key: 'milk',
      flowId: null,
    });
    const [merchant, product] = captured.filter((c) =>
      /INSERT INTO receipt_sync_rules/.test(c.query),
    );
    expect(merchant.values).toContain(0);
    expect(merchant.values).not.toContain(7);
    expect(product.values).toContain(1);
  });
});

describe('ReceiptSyncRuleRepository.deleteProductSkips', () => {
  it('short-circuits on an empty canonical set', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    expect(await repo.deleteProductSkips(PG_USER, BUDGET, [], 1)).toBe(0);
    expect(captured).toHaveLength(0);
  });

  it("deletes only kind-'P' rows for the keys, RLS-guarded, and reports the count", async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, { deleteRows: [{ id: 'x' }, { id: 'y' }] });
    const removed = await repo.deleteProductSkips(
      PG_USER,
      BUDGET,
      ['milk', 'eggs'],
      1,
    );

    expect(removed).toBe(2);
    const q = captured.find((c) =>
      /DELETE FROM receipt_sync_rules sr/.test(c.query),
    )!;
    expect(q.query).toContain("sr.kind = 'P'");
    expect(q.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(q.values).toContainEqual(['milk', 'eggs']);
  });
});

describe('ReceiptSyncRuleRepository cache writes', () => {
  it('storeCachedBuild inserts idempotently then prunes beyond the keep window, both RLS-guarded', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    await repo.storeCachedBuild(
      PG_USER,
      BUDGET,
      HASH,
      'gemini-3.1-pro-preview',
      {
        newCategories: [],
        flows: [],
        rules: [],
      },
    );

    const insert = captured.find((c) =>
      /INSERT INTO receipt_sync_build_cache/.test(c.query),
    )!;
    expect(insert.query).toContain(
      'ON CONFLICT (budget_id, residue_hash) DO NOTHING',
    );
    expect(insert.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(insert.values).toContain(HASH);

    const prune = captured.find((c) =>
      /DELETE FROM receipt_sync_build_cache bc/.test(c.query),
    )!;
    expect(prune.query).toContain('ORDER BY keep.created_at DESC');
    expect(prune.values).toContain(RECEIPT_SYNC_CACHE_KEEP);
    expect(prune.query).toContain("ba.permission IN ('edit', 'owner')");
  });
});
