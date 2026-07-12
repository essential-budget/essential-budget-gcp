/**
 * Behavior coverage for the ProductMappingRepository surface touched by the
 * Item -> Flow rename (slice 5.1): the wire speaks `flowId` only (requests
 * target the Flow by `flowId`; emitted mappings + SSE payloads
 * carry BOTH keys), the renamed `reassignAllForFlow`, and the RLS-shaped SQL
 * still being issued against the legacy `product_budget_mappings.flow_id`
 * column. Same harness as the other repository behavior tests: the real
 * methods run over a dispatching `sql` stub (a `transactionClient` binds
 * `this.sqlClient` and executeInTransaction joins it) and every published SSE
 * event lands in an `eventQueue`. Full SQL semantics against a real DB are in
 * integration-tests/product-mapping-rls.test.ts.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import type {
  DataChangeEvent,
  ProductMappingChangeEvent,
} from '../../types/events';

// Static imports are hoisted, so the db-config env defaults must be set before
// the repository module loads -> dynamic import (route-test pattern).
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const { createProductMappingRepository } = await import(
  '../product-mapping.repository'
);

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW_A = '33333333-3333-4333-8333-333333333333';
const FLOW_B = '44444444-4444-4444-8444-444444444444';
const MAPPING = '55555555-5555-4555-8555-555555555555';

const CREATED_AT = new Date('2026-07-01T12:00:00.000Z');

const mappingRow = (over: Record<string, unknown> = {}) => ({
  id: MAPPING,
  budget_id: BUDGET,
  product_canonical: 'milk',
  taxonomy_version: 1,
  flow_id: FLOW_A,
  created_by_user_id: PG_USER,
  source: 'M',
  created_at: CREATED_AT,
  updated_at: CREATED_AT,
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
  reassignOk?: boolean;
  updateRows?: Array<Record<string, unknown>>;
  deleteRows?: Array<Record<string, unknown>>;
}

function stubSql(captured: Captured[], cfg: StubConfig = {}) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/INSERT INTO product_budget_mappings/.test(q))
      return Promise.resolve(
        cfg.insertRows ?? [{ ...mappingRow(), inserted: true }],
      );
    if (/UPDATE product_budget_mappings a/.test(q))
      return Promise.resolve(cfg.updateRows ?? []);
    if (/DELETE FROM product_budget_mappings m/.test(q))
      return Promise.resolve(cfg.deleteRows ?? []);
    if (/SELECT true AS ok/.test(q))
      return Promise.resolve(cfg.reassignOk === false ? [] : [{ ok: true }]);
    if (/SELECT m\.\* FROM product_budget_mappings m/.test(q))
      return Promise.resolve(cfg.selectRows ?? [mappingRow()]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(
  captured: Captured[],
  queue: DataChangeEvent[],
  cfg?: StubConfig,
) {
  return createProductMappingRepository({
    transactionClient: stubSql(captured, cfg),
    correlationId: 'cid-map',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

const asMappingEvent = (e: DataChangeEvent) => e as ProductMappingChangeEvent;

describe('ProductMappingRepository flowId emission (slice 5.1)', () => {
  it('getMappings emits the flowId wire key with the RLS join', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const [m] = await repo.getMappings(PG_USER, BUDGET);

    expect(m.flowId).toBe(FLOW_A); // mirrors the flow_id column (renames in 6.1)
    expect(m).not.toHaveProperty('itemId');
    const q = captured.find((c) =>
      /SELECT m\.\* FROM product_budget_mappings m/.test(c.query),
    );
    expect(q!.query).toContain('INNER JOIN budget_access ba');
    expect(q!.query).toContain('ba.accepted_at IS NOT NULL');
  });

  it('resolveForCanonicals emits both keys too and short-circuits on empty input', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);
    expect(await repo.resolveForCanonicals(PG_USER, BUDGET, [])).toEqual([]);
    expect(captured).toHaveLength(0); // no query for an empty canonical set

    const [m] = await repo.resolveForCanonicals(PG_USER, BUDGET, ['milk']);
    expect(m.flowId).toBe(FLOW_A);
  });
});

describe('ProductMappingRepository upsert (flowId requests)', () => {
  it('a flowId input inserts that Flow id', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const m = await repo.upsertMapping(PG_USER, BUDGET, {
      prod: 'milk',
      flowId: FLOW_A,
      src: 'M',
    });

    const insert = captured.find((c) =>
      /INSERT INTO product_budget_mappings/.test(c.query),
    );
    // The normalized Flow id is interpolated for BOTH the insert value and the
    // flow-in-budget guard; RLS ('edit'/'owner') is embedded in the WHERE.
    expect(insert!.values).toContain(FLOW_A);
    expect(insert!.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(insert!.query).toContain('SELECT 1 FROM flows it');
    expect(m?.flowId).toBe(FLOW_A);
  });

  it('the SSE payload carries the flowId key', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.upsertMapping(PG_USER, BUDGET, {
      prod: 'milk',
      flowId: FLOW_A,
      src: 'M',
    });

    expect(queue).toHaveLength(1);
    const evt = asMappingEvent(queue[0]);
    expect(evt.eventType).toBe('product-mapping'); // wire string unchanged
    expect(evt.operation).toBe('created');
    expect(evt.data.flowId).toBe(FLOW_A);
    expect(evt.data).not.toHaveProperty('itemId');
  });

  it('an update (xmax != 0) publishes an updated event', async () => {
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo([], queue, {
      insertRows: [{ ...mappingRow({ version: 2 }), inserted: false }],
    });
    await repo.upsertMapping(PG_USER, BUDGET, {
      prod: 'milk',
      flowId: FLOW_B,
      src: 'M',
    });
    expect(asMappingEvent(queue[0]).operation).toBe('updated');
  });

  it('no row (no access / Flow not in budget) returns null and publishes nothing', async () => {
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo([], queue, { insertRows: [] });
    const m = await repo.upsertMapping(PG_USER, BUDGET, {
      prod: 'milk',
      flowId: FLOW_A,
      src: 'M',
    });
    expect(m).toBeNull();
    expect(queue).toHaveLength(0);
  });

  it('upsertMany reports a skipped canonical for a rejected row and saves the rest', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    let call = 0;
    const repo = createProductMappingRepository({
      transactionClient: ((
        strings: TemplateStringsArray,
        ...values: unknown[]
      ) => {
        const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
        captured.push({ query: q, values });
        if (/INSERT INTO product_budget_mappings/.test(q)) {
          call += 1;
          return Promise.resolve(
            call === 1 ? [{ ...mappingRow(), inserted: true }] : [],
          );
        }
        return Promise.resolve([]);
      }) as unknown as postgres.TransactionSql,
      correlationId: 'cid-map',
      firebaseUid: 'fb-uid',
      eventQueue: queue,
    });

    const result = await repo.upsertMany(PG_USER, BUDGET, [
      { prod: 'milk', flowId: FLOW_A, src: 'M' },
      { prod: 'caviar', flowId: FLOW_B, src: 'M' },
    ]);

    expect(result.mappings).toHaveLength(1);
    expect(result.mappings[0].flowId).toBe(FLOW_A);
    expect(result.skipped).toEqual(['caviar']);
    expect(queue).toHaveLength(1); // one SSE per SAVED row only
  });
});

describe('ProductMappingRepository reassignAllForFlow (renamed surface)', () => {
  it('repoints mappings with RLS + both-Flows-in-budget embedded, one update SSE per row', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue, {
      updateRows: [
        mappingRow({ flow_id: FLOW_B, version: 2 }),
        mappingRow({
          id: '66666666-6666-4666-8666-666666666666',
          product_canonical: 'eggs',
          flow_id: FLOW_B,
          version: 2,
        }),
      ],
    });

    const result = await repo.reassignAllForFlow(
      PG_USER,
      BUDGET,
      FLOW_A,
      FLOW_B,
    );

    expect(result).toEqual({ reassigned: 2 });
    const update = captured.find((c) =>
      /UPDATE product_budget_mappings a/.test(c.query),
    );
    expect(update!.query).toContain("ba.permission IN ('edit', 'owner')");
    expect(update!.query).toContain('SELECT 1 FROM flows it');
    expect(queue).toHaveLength(2);
    for (const e of queue) {
      expect(asMappingEvent(e).operation).toBe('updated');
      expect(asMappingEvent(e).data.flowId).toBe(FLOW_B);
    }
  });

  it('returns null (route 404) when the access/in-budget gate fails, moving nothing', async () => {
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo([], queue, { reassignOk: false });
    const result = await repo.reassignAllForFlow(
      PG_USER,
      BUDGET,
      FLOW_A,
      FLOW_B,
    );
    expect(result).toBeNull();
    expect(queue).toHaveLength(0);
  });
});

describe('ProductMappingRepository delete (unchanged wiring, flowId payload)', () => {
  it('publishes the pre-delete mapping with both keys; a repeat delete is a silent no-op', async () => {
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo([], queue, { deleteRows: [mappingRow()] });
    expect(await repo.deleteMapping(PG_USER, BUDGET, MAPPING)).toBe(true);
    expect(asMappingEvent(queue[0]).operation).toBe('deleted');
    expect(asMappingEvent(queue[0]).data.flowId).toBe(FLOW_A);

    const emptyQueue: DataChangeEvent[] = [];
    const repo2 = makeRepo([], emptyQueue, { deleteRows: [] });
    expect(await repo2.deleteMapping(PG_USER, BUDGET, MAPPING)).toBe(false);
    expect(emptyQueue).toHaveLength(0);
  });
});
