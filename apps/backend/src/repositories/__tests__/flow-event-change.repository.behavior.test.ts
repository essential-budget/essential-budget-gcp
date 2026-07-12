/**
 * Behavior coverage for the FlowEventChangeRepository public surface
 * (Item -> Flow rename, slice 1.3: the class/factory and its code-facing
 * types renamed; the `flow_event_changes` table and `flow_id` column (renamed in 6.1), the `itemId` data wire field,
 * are unchanged DB-mirror contracts until 6.1; the SSE event type is
 * 'flow-event' since slice 5.2).
 *
 * Drives the real methods over a dispatching `sql` stub (a `transactionClient`
 * binds `this.sqlClient` and executeInTransaction joins it) and captures every
 * published SSE event via an `eventQueue`. Full SQL semantics against a real
 * DB are covered by the backend integration suites; this locks the renamed
 * surface's wiring: transformations, RLS-shaped queries being issued, and the
 * 'flow-event' wire strings on every published event.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createFlowEventChangeRepository } from '../flow-event-change.repository';
import type { DataChangeEvent, FlowEventChangeEvent } from '../../types/events';
import { VersionConflictError } from '../../errors/version-conflict.error';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const CHANGE = '44444444-4444-4444-8444-444444444444';
const SCHEDULE = '55555555-5555-4555-8555-555555555555';
const TX = '66666666-6666-4666-8666-666666666666';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';

const UPDATED_AT = new Date('2026-07-01T12:00:00.000Z');

/** Row shape returned by the aliased find queries (findByBudgetId etc). */
const aliasedRow = () => ({
  id: CHANGE,
  budgetId: BUDGET,
  itemId: ITEM,
  schId: SCHEDULE,
  pos: 2,
  nm: 'Groceries override',
  des: null,
  cat: null,
  act: null,
  sort: '1.5',
  amt: '2500',
  sts: 'P',
  payOn: new Date('2026-07-03T12:00:00.000Z'),
  pdOn: null,
  in_history: false,
  version: 3,
  updated_at: UPDATED_AT,
});

/** Row shape returned by findById's raw-column query. */
const rawRow = () => ({
  id: CHANGE,
  budget_id: BUDGET,
  flow_id: ITEM,
  schedule_id: SCHEDULE,
  position: 2,
  name: 'Groceries override',
  description: null,
  category_id: null,
  account_id: null,
  sort_order: '1.5',
  amount: '2500',
  status: 'P',
  pay_on_date: new Date('2026-07-03T12:00:00.000Z'),
  paid_date: null,
  version: 3,
  updated_at: UPDATED_AT,
});

/** Row shape RETURNING'd by the upsert / bulkUpsert INSERT. */
const insertReturningRow = () => ({
  ...rawRow(),
  transfer_to_account_id: null,
});

const txRow = () => ({
  id: TX,
  change_id: CHANGE,
  schedule_id: SCHEDULE,
  position: 2,
  amount: '2500',
  date: new Date('2026-07-03T12:00:00.000Z'),
  description: 'Test Mart',
  receipt_id: null,
});

interface Captured {
  query: string;
  values: unknown[];
}

interface StubConfig {
  aliasedRows?: Array<Record<string, unknown>>;
  rawRows?: Array<Record<string, unknown>>;
  versionRows?: Array<{ id: string; version: number }>;
  insertRows?: Array<Record<string, unknown>>;
  txRows?: Array<Record<string, unknown>>;
  joinItemsRows?: Array<Record<string, unknown>>;
}

function stubSql(captured: Captured[], cfg: StubConfig = {}) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/SELECT c\.id, c\.version FROM flow_event_changes c/.test(q))
      return Promise.resolve(cfg.versionRows ?? []);
    if (/FROM flow_event_changes iec/.test(q) && /FOR UPDATE OF iec/.test(q))
      return Promise.resolve([
        { id: CHANGE, flow_id: ITEM, schedule_id: SCHEDULE, position: 2 },
      ]);
    if (/JOIN flows i ON c\.flow_id = i\.id/.test(q))
      return Promise.resolve(cfg.joinItemsRows ?? []);
    if (/as "budgetId"/.test(q))
      return Promise.resolve(cfg.aliasedRows ?? [aliasedRow()]);
    if (/INSERT INTO flow_event_changes/.test(q))
      return Promise.resolve(cfg.insertRows ?? [insertReturningRow()]);
    if (/UPDATE flow_event_changes iec/.test(q)) return Promise.resolve([]);
    if (/DELETE FROM flow_event_changes iec/.test(q))
      return Promise.resolve([]);
    if (/FROM flow_event_changes c/.test(q))
      return Promise.resolve(cfg.rawRows ?? [rawRow()]);
    if (/INSERT INTO transactions/.test(q))
      return Promise.resolve([{ id: TX }]);
    if (/FROM transactions t/.test(q))
      return Promise.resolve(cfg.txRows ?? [txRow()]);
    if (/FROM\s+flows\s+i/.test(q))
      return Promise.resolve([
        {
          id: ITEM,
          account_id: ACC,
          transfer_to_account_id: null,
          category_type: 'E',
        },
      ]);
    if (/UPDATE\s+accounts\s+a/.test(q))
      return Promise.resolve([{ balance: 97500 }]);
    if (/FROM\s+accounts\s+a/.test(q))
      return Promise.resolve([
        {
          id: ACC,
          budget_id: BUDGET,
          name: 'Checking',
          description: null,
          balance: 97500,
          icon_name: null,
          sort_order: 0,
          type: 1,
          version: 1,
          updated_at: UPDATED_AT,
          plaid_account_id: null,
        },
      ]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(
  captured: Captured[],
  queue: DataChangeEvent[],
  cfg?: StubConfig,
) {
  return createFlowEventChangeRepository({
    transactionClient: stubSql(captured, cfg),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

const asChangeEvent = (e: DataChangeEvent) => e as FlowEventChangeEvent;

describe('FlowEventChangeRepository finds (renamed surface, legacy SQL intact)', () => {
  it('findByBudgetId transforms aliased rows and attaches transactions', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findByBudgetId(PG_USER, BUDGET);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(CHANGE);
    expect(result[0].itemId).toBe(ITEM);
    expect(result[0].schId).toBe(SCHEDULE);
    expect(result[0].amt).toBe(2500);
    expect(result[0].sort).toBe(1.5);
    expect(result[0].upd).toBe(UPDATED_AT.toISOString());
    expect(result[0].txs).toHaveLength(1);
    expect(result[0].txs![0].id).toBe(TX);
    // The RLS join is present in the issued SQL.
    const find = captured.find((c) =>
      /FROM flow_event_changes c/.test(c.query),
    );
    expect(find!.query).toContain('INNER JOIN budget_access ba');
  });

  it('findByBudgetId(includeInHistory) skips the in_history filter', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    await repo.findByBudgetId(PG_USER, BUDGET, true);

    const find = captured.find((c) =>
      /FROM flow_event_changes c/.test(c.query),
    );
    expect(find!.query).not.toContain('c.in_history = false');
  });

  it('findByPublicBudget goes through public_budget_users, not budget_access', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findByPublicBudget(PG_USER, BUDGET);

    expect(result).toHaveLength(1);
    expect(result[0].txs).toHaveLength(1);
    const find = captured.find((c) =>
      /FROM flow_event_changes c/.test(c.query),
    );
    expect(find!.query).toContain('INNER JOIN public_budget_users pbu');
  });

  it('findByFlowId returns transformed changes for one flow', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findByFlowId(PG_USER, ITEM, BUDGET);

    expect(result).toHaveLength(1);
    expect(result[0].id).toBe(CHANGE);
    expect(result[0].sts).toBe('P');
  });

  it('findBySchedulePosition returns one transformed change with txs', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findBySchedulePosition(
      PG_USER,
      SCHEDULE,
      2,
      BUDGET,
    );

    expect(result).not.toBeNull();
    expect(result!.schId).toBe(SCHEDULE);
    expect(result!.txs).toHaveLength(1);
  });

  it('findBySchedulePosition returns null when no row matches', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], { aliasedRows: [] });

    const result = await repo.findBySchedulePosition(
      PG_USER,
      SCHEDULE,
      9,
      BUDGET,
    );

    expect(result).toBeNull();
  });

  it('findByPosition (deprecated item-position path) still resolves', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findByPosition(PG_USER, ITEM, 2, BUDGET);

    expect(result).not.toBeNull();
    expect(result!.itemId).toBe(ITEM);
    expect(result!.txs).toHaveLength(1);
  });

  it('findBySchedulePositions maps txs onto each change by schedule|pos', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findBySchedulePositions(PG_USER, BUDGET, [
      { scheduleId: SCHEDULE, position: 2 },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].txs).toHaveLength(1);
    expect(await repo.findBySchedulePositions(PG_USER, BUDGET, [])).toEqual([]);
  });

  it('findByFlowPositions (deprecated) maps txs onto each change', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findByFlowPositions(PG_USER, BUDGET, [
      { flowId: ITEM, position: 2 },
    ]);

    expect(result).toHaveLength(1);
    expect(result[0].txs).toHaveLength(1);
    expect(await repo.findByFlowPositions(PG_USER, BUDGET, [])).toEqual([]);
  });

  it('findById transforms the raw-column row and attaches txs', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.findById(PG_USER, CHANGE, BUDGET);

    expect(result).not.toBeNull();
    expect(result!.id).toBe(CHANGE);
    expect(result!.amt).toBe(2500);
    expect(result!.txs).toHaveLength(1);
  });

  it('findById returns null when RLS yields no row', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], { rawRows: [] });

    expect(await repo.findById(PG_USER, CHANGE, BUDGET)).toBeNull();
  });

  it('raw AtomicOperations reads join flows with RLS', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], {
      joinItemsRows: [{ id: CHANGE, flow_name: 'Groceries' }],
    });

    const one = await repo.findChangeWithFlowDataRaw(PG_USER, ITEM, 2, BUDGET);
    expect(one?.flow_name).toBe('Groceries');

    const many = await repo.findChangesWithFullDetailsRaw(
      PG_USER,
      BUDGET,
      [ITEM],
      [2],
    );
    expect(many).toHaveLength(1);
    expect(
      await repo.findChangesWithFullDetailsRaw(PG_USER, BUDGET, [], []),
    ).toEqual([]);
    for (const c of captured.filter((x) => /JOIN flows i/.test(x.query))) {
      expect(c.query).toContain('INNER JOIN budget_access ba');
    }
  });
});

describe('FlowEventChangeRepository mutations publish legacy item-event SSE', () => {
  it('upsert inserts atomically and publishes a flow-event SSE with flowId', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const result = await repo.upsert(PG_USER, {
      budgetId: BUDGET,
      itemId: ITEM,
      schId: SCHEDULE,
      pos: 2,
      amt: 2500,
      upd: UPDATED_AT.toISOString(),
    });

    expect(result.id).toBe(CHANGE);
    expect(result.txs).toHaveLength(1);
    const insert = captured.find((c) =>
      /INSERT INTO flow_event_changes/.test(c.query),
    );
    // Atomic RLS: permission check embedded in the INSERT itself.
    expect(insert!.query).toContain('WHERE EXISTS');
    expect(insert!.query).toContain("ba.permission IN ('edit', 'owner')");

    expect(queue).toHaveLength(1);
    const ev = asChangeEvent(queue[0]);
    expect(ev.eventType).toBe('flow-event'); // wire string, renamed in 5.2
    expect(ev.operation).toBe('updated');
    expect(ev.entityId).toBe(CHANGE);
    expect(ev.flowId).toBe(ITEM);
    expect(ev.correlationId).toBe('cid-own');
  });

  it('upsert requires schId', async () => {
    const repo = makeRepo([], []);
    await expect(
      repo.upsert(PG_USER, {
        budgetId: BUDGET,
        itemId: ITEM,
        pos: 2,
      } as Parameters<typeof repo.upsert>[1]),
    ).rejects.toThrow('schId');
  });

  it('upsert throws VersionConflictError with the server row on stale ver', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, [], {
      versionRows: [{ id: CHANGE, version: 7 }],
    });

    await expect(
      repo.upsert(PG_USER, {
        budgetId: BUDGET,
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        ver: 3,
        upd: UPDATED_AT.toISOString(),
      }),
    ).rejects.toBeInstanceOf(VersionConflictError);
  });

  it('upsert throws access-denied when the RLS-guarded INSERT returns no row', async () => {
    const repo = makeRepo([], [], { insertRows: [] });

    await expect(
      repo.upsert(PG_USER, {
        budgetId: BUDGET,
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        upd: UPDATED_AT.toISOString(),
      }),
    ).rejects.toThrow('Access denied');
  });

  it('upsertWithTransactions commits change + txs in ONE transaction and publishes once', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.upsertWithTransactions(
      PG_USER,
      {
        budgetId: BUDGET,
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        amt: 2500,
        upd: UPDATED_AT.toISOString(),
      },
      [
        {
          date: '2026-07-03T12:00:00.000Z',
          description: 'Test Mart',
          amount: 2500,
        },
      ],
    );

    // upsert suppressed its own event; updateTransactions published the
    // complete one (change + txs) after the single commit.
    const changeEvents = queue.filter((e) => e.eventType === 'flow-event');
    expect(changeEvents).toHaveLength(1);
    expect(asChangeEvent(changeEvents[0]).operation).toBe('updated');
  });

  it('delete removes with atomic RLS and publishes a deleted item-event', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.delete(PG_USER, BUDGET, CHANGE);

    const del = captured.find((c) =>
      /DELETE FROM flow_event_changes iec/.test(c.query),
    );
    expect(del!.query).toContain('AND EXISTS (');
    const ev = asChangeEvent(queue[0]);
    expect(ev.eventType).toBe('flow-event');
    expect(ev.operation).toBe('deleted');
    expect(ev.entityId).toBe(CHANGE);
  });

  it('delete is a no-op (no SQL delete, no event) when the change is invisible', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue, { rawRows: [] });

    await repo.delete(PG_USER, BUDGET, CHANGE);

    expect(
      captured.some((c) => /DELETE FROM flow_event_changes/.test(c.query)),
    ).toBeFalse();
    expect(queue).toHaveLength(0);
  });

  it('deleteByPosition deletes by item+position and publishes deleted', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.deleteByPosition(PG_USER, BUDGET, ITEM, 2);

    const del = captured.find((c) =>
      /DELETE FROM flow_event_changes iec/.test(c.query),
    );
    expect(del).toBeDefined();
    expect(asChangeEvent(queue[0]).operation).toBe('deleted');
    expect(asChangeEvent(queue[0]).flowId).toBe(ITEM);
  });

  it('markAsInHistory / restoreFromHistory flip in_history and publish updated', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.markAsInHistory(PG_USER, CHANGE, BUDGET);
    await repo.restoreFromHistory(PG_USER, CHANGE, BUDGET);

    const updates = captured.filter((c) =>
      /UPDATE flow_event_changes iec/.test(c.query),
    );
    expect(updates).toHaveLength(2);
    expect(updates[0].query).toContain('SET in_history = true');
    expect(updates[1].query).toContain('SET in_history = false');
    expect(queue).toHaveLength(2);
    expect(queue.every((e) => e.eventType === 'flow-event')).toBeTrue();
  });

  it('addTransaction inserts with atomic RLS and applies the balance impact', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.addTransaction(PG_USER, CHANGE, BUDGET, {
      amount: 2500,
      date: new Date('2026-07-03T12:00:00.000Z'),
      description: 'Test Mart',
    });

    const insert = captured.find((c) =>
      /INSERT INTO transactions/.test(c.query),
    );
    expect(insert!.query).toContain('WHERE EXISTS');
    // Balance impact path ran and broadcast an account event.
    expect(
      captured.some((c) => /UPDATE\s+accounts\s+a/.test(c.query)),
    ).toBeTrue();
    expect(queue.some((e) => e.eventType === 'account')).toBeTrue();
  });

  it('bulkUpsert returns results in request order and publishes ONE bulk event', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const second = {
      ...insertReturningRow(),
      id: '99999999-9999-4999-8999-999999999999',
      position: 5,
    };
    const repo = makeRepo(captured, queue, {
      insertRows: [second, insertReturningRow()],
    });

    const results = await repo.bulkUpsert(PG_USER, [
      {
        budgetId: BUDGET,
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 2,
        upd: UPDATED_AT.toISOString(),
      },
      {
        budgetId: BUDGET,
        itemId: ITEM,
        schId: SCHEDULE,
        pos: 5,
        upd: UPDATED_AT.toISOString(),
      },
    ]);

    // RETURNING order was reversed; results must match request order.
    expect(results.map((r) => r.pos)).toEqual([2, 5]);
    expect(results[0].txs).toHaveLength(1);

    expect(queue).toHaveLength(1);
    const bulk = queue[0] as DataChangeEvent & {
      changes: Array<{ entityType: string; entityId: string }>;
    };
    expect(bulk.eventType).toBe('bulk');
    expect(bulk.changes).toHaveLength(2);
    expect(bulk.changes.every((c) => c.entityType === 'flow-event')).toBeTrue();
  });

  it('bulkUpsert rejects mixed budgets and RLS-denied batches', async () => {
    const repo = makeRepo([], [], { insertRows: [] });

    await expect(
      repo.bulkUpsert(PG_USER, [
        {
          budgetId: BUDGET,
          itemId: ITEM,
          schId: SCHEDULE,
          pos: 2,
          upd: UPDATED_AT.toISOString(),
        },
        {
          budgetId: '99999999-9999-4999-8999-999999999999',
          itemId: ITEM,
          schId: SCHEDULE,
          pos: 3,
          upd: UPDATED_AT.toISOString(),
        },
      ]),
    ).rejects.toThrow('same budget');

    await expect(
      repo.bulkUpsert(PG_USER, [
        {
          budgetId: BUDGET,
          itemId: ITEM,
          schId: SCHEDULE,
          pos: 2,
          upd: UPDATED_AT.toISOString(),
        },
      ]),
    ).rejects.toThrow('Access denied');

    expect(await repo.bulkUpsert(PG_USER, [])).toEqual([]);
  });

  it('bulkCreateMinimal is idempotent (ON CONFLICT DO NOTHING) with atomic RLS', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    await repo.bulkCreateMinimal(PG_USER, BUDGET, [
      { flowId: ITEM, scheduleId: SCHEDULE, position: 2 },
    ]);
    await repo.bulkCreateMinimal(PG_USER, BUDGET, []);

    const inserts = captured.filter((c) =>
      /INSERT INTO flow_event_changes/.test(c.query),
    );
    expect(inserts).toHaveLength(1);
    expect(inserts[0].query).toContain('ON CONFLICT');
    expect(inserts[0].query).toContain('DO NOTHING');
    expect(inserts[0].query).toContain('WHERE EXISTS');
  });
});
