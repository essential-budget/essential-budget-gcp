/**
 * Behavior coverage for the FlowRepository public surface
 * (Item -> Flow rename, slice 2.1: the class/factory, its code-facing types,
 * and the parent-flavored public methods renamed; the `items` table, its
 * `flow_id` foreign keys are unchanged DB contracts until 6.1; the SSE event
 * type is 'flow' since slice 5.2, previously
 * wire/DB contracts).
 *
 * Drives the real methods over a dispatching `sql` stub (a `transactionClient`
 * binds `this.sqlClient` and executeInTransaction joins it) and captures every
 * published SSE event via an `eventQueue`. Full SQL semantics against a real
 * DB are covered by the backend integration suites (rls-flow-repository etc.);
 * this locks the renamed surface's wiring: transformations, RLS-shaped
 * queries being issued, and the 'flow' wire strings on every published
 * event.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { FlowRepository, createFlowRepository } from '../flow.repository';
import type { DataChangeEvent } from '../../types/events';
import { InvalidReplacementCategoryError } from '../../errors/category.errors';
import { InvalidReplacementAccountError } from '../../errors/account.errors';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const CAT = '44444444-4444-4444-8444-444444444444';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAT_OLD = '55555555-5555-4555-8555-555555555555';
const ACC_OLD = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';

const NOW = new Date('2026-07-01T12:00:00.000Z');

const dbFlowRow = () => ({
  id: FLOW,
  budget_id: BUDGET,
  account_id: ACC,
  category_id: CAT,
  transfer_to_account_id: null,
  name: 'Groceries',
  description: null,
  bank_description: null,
  plaid_stream_id: null,
  track_actuals: false,
  auto_pay: false,
  sort_order: 100,
  version: 1,
  created_at: NOW,
  updated_at: NOW,
});

const dbCategory = () => ({
  id: CAT,
  budget_id: BUDGET,
  type: 'E',
  name: 'Food',
  description: null,
  icon_name: null,
  sort_order: 1,
  parent_id: null,
  created_at: NOW,
  updated_at: NOW,
});

const dbAccount = () => ({
  id: ACC,
  budget_id: BUDGET,
  name: 'Checking',
  description: null,
  balance: 100000,
  icon_name: null,
  sort_order: 1,
  created_at: NOW,
  updated_at: NOW,
});

interface Captured {
  query: string;
  values: unknown[];
}

function stubSql(captured: Captured[]) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/INSERT INTO flows/.test(q)) return Promise.resolve([dbFlowRow()]);
    if (/SELECT i\.budget_id, i\.version FROM flows i/.test(q))
      return Promise.resolve([{ budget_id: BUDGET, version: 1 }]);
    if (/SELECT i\.budget_id FROM flows i/.test(q))
      return Promise.resolve([{ budget_id: BUDGET }]);
    if (/UPDATE flows i/.test(q) && /SET category_id =/.test(q))
      return Promise.resolve([{ destination_valid: true, id: FLOW }]);
    if (/UPDATE flows i/.test(q) && /SET account_id =/.test(q))
      return Promise.resolve([{ destination_valid: true, id: FLOW }]);
    if (/UPDATE flows i/.test(q))
      return Promise.resolve([{ ...dbFlowRow(), name: 'Rent' }]);
    if (/DELETE FROM flows i/.test(q)) return Promise.resolve([]);
    if (/SELECT s\.id FROM schedules s WHERE s\.flow_id/.test(q))
      return Promise.resolve([]);
    if (/SELECT DISTINCT ON \(s\.flow_id\)/.test(q))
      return Promise.resolve([{ flow_id: FLOW, amount: '2500' }]);
    if (/FROM schedules/.test(q)) return Promise.resolve([]);
    if (/FROM transaction_hashes|transaction_hashes/i.test(q))
      return Promise.resolve([]);
    if (/SELECT DISTINCT c\.\* FROM categories c/.test(q))
      return Promise.resolve([dbCategory()]);
    if (/FROM categories WHERE id|SELECT \* FROM categories/.test(q))
      return Promise.resolve([dbCategory()]);
    if (/SELECT DISTINCT a\.\* FROM accounts a/.test(q))
      return Promise.resolve([dbAccount()]);
    if (/FROM accounts WHERE id|SELECT \* FROM accounts/.test(q))
      return Promise.resolve([dbAccount()]);
    if (/SELECT i\.\* FROM flows i/.test(q))
      return Promise.resolve([dbFlowRow()]);
    if (/SELECT DISTINCT ON \(s\.flow_id\)/.test(q))
      return Promise.resolve([{ flow_id: FLOW, amount: '2500' }]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(captured: Captured[], queue: DataChangeEvent[]) {
  return createFlowRepository({
    transactionClient: stubSql(captured),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

describe('FlowRepository (renamed surface, legacy SQL + SSE strings intact)', () => {
  it('createFlowRepository returns a FlowRepository instance', () => {
    const repo = makeRepo([], []);
    expect(repo).toBeInstanceOf(FlowRepository);
  });

  it('findById transforms a DB row to the frontend Flow shape', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const flow = await repo.findById(PG_USER, FLOW, BUDGET);

    expect(flow).not.toBeNull();
    expect(flow!.id).toBe(FLOW);
    expect(flow!.nm).toBe('Groceries');
    expect(flow!.act).toBe(ACC);
    expect(flow!.cat).toBe(CAT);
    expect(flow!.sch).toEqual([]);
    // The RLS join is present in the issued SQL.
    const find = captured.find((c) =>
      /SELECT i\.\* FROM flows i/.test(c.query),
    );
    expect(find!.query).toContain('INNER JOIN budget_access ba');
  });

  it('create inserts atomically (RLS + limit embedded) and publishes a legacy item event', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const created = await repo.create(PG_USER, BUDGET, {
      nm: 'Groceries',
      des: undefined,
      act: ACC,
      cat: CAT,
      auto: false,
      sort: 100,
      sch: [],
    } as unknown as Parameters<FlowRepository['create']>[2]);

    expect(created!.id).toBe(FLOW);
    const insert = captured.find((c) => /INSERT INTO flows/.test(c.query));
    // Atomic RLS + resource-limit checks live in the INSERT itself.
    expect(insert!.query).toContain('WHERE EXISTS');
    expect(insert!.query).toContain('budget_access ba');
    expect(insert!.query).toContain('< 250');
    // SSE event carries the 'flow' entity type (wire string since 5.2).
    expect(queue).toHaveLength(1);
    const evt = queue[0] as unknown as {
      eventType: string;
      operation: string;
      entityId: string;
    };
    expect(evt.eventType).toBe('flow');
    expect(evt.operation).toBe('created');
    expect(evt.entityId).toBe(FLOW);
  });

  it('update (fields only) locks the row with RLS, updates, and publishes a legacy item event', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const updated = await repo.update(PG_USER, FLOW, { nm: 'Rent' });

    expect(updated!.id).toBe(FLOW);
    const lock = captured.find((c) =>
      /SELECT i\.budget_id, i\.version FROM flows i/.test(c.query),
    );
    expect(lock!.query).toContain('FOR UPDATE OF i');
    expect(lock!.query).toContain('budget_access ba');
    const upd = captured.find((c) => /UPDATE flows i/.test(c.query));
    expect(upd!.query).toContain('EXISTS');
    expect(queue).toHaveLength(1);
    const evt = queue[0] as unknown as { eventType: string; operation: string };
    expect(evt.eventType).toBe('flow');
    expect(evt.operation).toBe('updated');
  });

  it('delete locks with RLS, deletes, and publishes a legacy item delete event', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.delete(PG_USER, BUDGET, FLOW);

    const del = captured.find((c) => /DELETE FROM flows i/.test(c.query));
    expect(del!.query).toContain('EXISTS');
    expect(del!.query).toContain('budget_access ba');
    expect(queue).toHaveLength(1);
    const evt = queue[0] as unknown as {
      eventType: string;
      operation: string;
      entityId: string;
    };
    expect(evt.eventType).toBe('flow');
    expect(evt.operation).toBe('deleted');
    expect(evt.entityId).toBe(FLOW);
  });

  it('reorderFlows is a no-op for an empty order list', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);
    const count = await repo.reorderFlows(PG_USER, BUDGET, []);
    expect(count).toBe(0);
    expect(captured).toHaveLength(0);
  });

  it('updateCategoryReferences bulk-updates atomically and returns transformed flows', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const result = await repo.updateCategoryReferences(
      PG_USER,
      BUDGET,
      CAT_OLD,
      CAT,
    );

    expect(result.count).toBe(1);
    expect(result.flows).toHaveLength(1);
    expect(result.flows[0].id).toBe(FLOW);
    const upd = captured.find(
      (c) => /UPDATE flows i/.test(c.query) && /SET category_id/.test(c.query),
    );
    expect(upd!.query).toContain('EXISTS');
    expect(upd!.query).toContain('budget_access ba');
    // R013: the destination is checked in the same statement, same budget and
    // same type as the old category, so no caller can move flows across
    // budgets or flip their money direction. The verdict feeds the UPDATE
    // (one statement, one snapshot), never a separate check first.
    expect(upd!.query).toContain('WITH destination AS');
    expect(upd!.query).toContain('nc.budget_id =');
    expect(upd!.query).toContain('SELECT oc.type FROM categories oc');
    expect(upd!.query).toContain('AND (SELECT valid FROM destination)');
    // D-128 review: the destination itself requires the caller's edit access,
    // so a caller without it gets the same refusal for any id. One access
    // check in the destination, one in the UPDATE.
    expect(upd!.query.match(/budget_access ba/g)).toHaveLength(2);
    expect(upd!.query).toContain('ba.budget_id = nc.budget_id');
    expect(upd!.values).toContain(PG_USER);
    expect(upd!.values).toContain(CAT);
    expect(upd!.values).toContain(CAT_OLD);
    expect(upd!.values).toContain(BUDGET);
  });

  it('updateCategoryReferences throws InvalidReplacementCategoryError for a refused destination', async () => {
    const captured: Captured[] = [];
    const repo = makeRepoWith(captured, [], (q) =>
      /WITH destination AS/.test(q)
        ? [{ destination_valid: false, id: null }]
        : undefined,
    );

    await expect(
      repo.updateCategoryReferences(PG_USER, BUDGET, CAT_OLD, CAT),
    ).rejects.toBeInstanceOf(InvalidReplacementCategoryError);
  });

  it('updateCategoryReferences returns 0 for a valid destination with nothing to move', async () => {
    const captured: Captured[] = [];
    const repo = makeRepoWith(captured, [], (q) =>
      /WITH destination AS/.test(q)
        ? [{ destination_valid: true, id: null }]
        : undefined,
    );

    const result = await repo.updateCategoryReferences(
      PG_USER,
      BUDGET,
      CAT_OLD,
      CAT,
    );

    expect(result).toEqual({ count: 0, flows: [] });
  });

  it('updateAccountReferences moves account and transfer references in one statement that checks the destination', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    const count = await repo.updateAccountReferences(
      PG_USER,
      BUDGET,
      ACC_OLD,
      ACC,
    );

    expect(count).toBe(1);
    const moves = captured.filter((c) => /UPDATE flows i/.test(c.query));
    // D-128: ONE statement carries the verdict and both moves (one snapshot,
    // no check-then-act gap), and the destination must be another account in
    // the flows' own budget.
    expect(moves).toHaveLength(1);
    const upd = moves[0];
    expect(upd.query).toContain('WITH destination AS');
    expect(upd.query).toContain('na.budget_id =');
    expect(upd.query).toContain('na.id <>');
    expect(upd.query).toContain('SET account_id =');
    expect(upd.query).toContain('SET transfer_to_account_id =');
    expect(
      upd.query.match(/AND \(SELECT valid FROM destination\)/g),
    ).toHaveLength(2);
    // One access check per UPDATE, plus one in the destination itself (D-128
    // review), so a caller without edit access gets the same refusal for any
    // id instead of 400-for-missing and 0-for-existing.
    expect(upd.query.match(/budget_access ba/g)).toHaveLength(3);
    expect(upd.query).toContain('ba.budget_id = na.budget_id');
    expect(upd.values).toContain(PG_USER);
    expect(upd.values).toContain(ACC);
    expect(upd.values).toContain(ACC_OLD);
    expect(upd.values).toContain(BUDGET);
  });

  it('updateAccountReferences throws InvalidReplacementAccountError for a refused destination', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepoWith(captured, queue, (q) =>
      /WITH destination AS/.test(q)
        ? [{ destination_valid: false, id: null }]
        : undefined,
    );

    await expect(
      repo.updateAccountReferences(PG_USER, BUDGET, ACC_OLD, ACC),
    ).rejects.toBeInstanceOf(InvalidReplacementAccountError);
    expect(queue).toHaveLength(0);
  });

  it('updateAccountReferences returns 0 and publishes nothing for a valid destination with nothing to move', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepoWith(captured, queue, (q) =>
      /WITH destination AS/.test(q)
        ? [{ destination_valid: true, id: null }]
        : undefined,
    );

    const count = await repo.updateAccountReferences(
      PG_USER,
      BUDGET,
      ACC_OLD,
      ACC,
    );

    expect(count).toBe(0);
    expect(queue).toHaveLength(0);
  });

  it('findScheduleAmountsByFlowIds returns a map keyed by flow id (RLS join intact)', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured, []);

    expect((await repo.findScheduleAmountsByFlowIds(PG_USER, [])).size).toBe(0);

    const map = await repo.findScheduleAmountsByFlowIds(PG_USER, [FLOW]);
    expect(map.get(FLOW)).toBe(2500);
    const q = captured.find((c) =>
      /SELECT DISTINCT ON \(s\.flow_id\)/.test(c.query),
    );
    expect(q!.query).toContain('INNER JOIN budget_access ba');
  });
});

// ---------------------------------------------------------------------------
// Bulk/composite SSE wire (slice 5.2): the bulk 'flow' entityType, the
// composite flows/flowEvents keys, and the schedule-timing cascade's
// 'flow-event' composite - the paths the wire rename touched.
// ---------------------------------------------------------------------------

const SCH = '66666666-6666-4666-8666-666666666666';
const CHG = '77777777-7777-4777-8777-777777777777';

type SqlFn = (
  strings: TemplateStringsArray,
  ...values: unknown[]
) => Promise<unknown[]>;

/** stubSql with test-case-specific overrides checked FIRST. */
function stubSqlWith(
  captured: Captured[],
  pre: (q: string) => unknown[] | undefined,
) {
  const base = stubSql(captured) as unknown as SqlFn;
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    const hit = pre(q);
    if (hit !== undefined) {
      captured.push({ query: q, values });
      return Promise.resolve(hit);
    }
    return base(strings, ...values);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepoWith(
  captured: Captured[],
  queue: DataChangeEvent[],
  pre: (q: string) => unknown[] | undefined,
) {
  return createFlowRepository({
    transactionClient: stubSqlWith(captured, pre),
    correlationId: 'cid-own',
    firebaseUid: 'fb-uid',
    eventQueue: queue,
  });
}

type BulkEvt = DataChangeEvent & {
  changes?: Array<{ entityType: string; entityId: string }>;
};
type CompositeEvt = DataChangeEvent & {
  affectedEntities?: { flows?: string[]; flowEvents?: string[] };
};

describe('FlowRepository bulk/composite SSE wire (slice 5.2)', () => {
  it('reorderFlows publishes ONE bulk event with entityType flow', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const count = await repo.reorderFlows(PG_USER, BUDGET, [
      { id: FLOW, sort: 500 },
    ]);

    expect(count).toBe(1);
    const bulk = queue.find((e) => e.eventType === 'bulk') as BulkEvt;
    expect(bulk).toBeDefined();
    expect(bulk.changes!).toHaveLength(1);
    expect(bulk.changes![0].entityType).toBe('flow');
    expect(bulk.changes![0].entityId).toBe(FLOW);
  });

  it('updateAccountReferences publishes ONE bulk event with entityType flow', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    await repo.updateAccountReferences(PG_USER, BUDGET, ACC_OLD, ACC);

    const bulk = queue.find((e) => e.eventType === 'bulk') as BulkEvt;
    expect(bulk).toBeDefined();
    expect(bulk.changes!.every((c) => c.entityType === 'flow')).toBeTrue();
  });

  it('updateCategoryReferencesWithEvent publishes ONE bulk event with entityType flow', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepo(captured, queue);

    const { count } = await repo.updateCategoryReferencesWithEvent(
      PG_USER,
      BUDGET,
      CAT_OLD,
      CAT,
    );

    expect(count).toBe(1);
    const bulk = queue.find((e) => e.eventType === 'bulk') as BulkEvt;
    expect(bulk).toBeDefined();
    expect(bulk.changes![0].entityType).toBe('flow');
  });

  it('bulkDeleteByAccountId publishes a composite whose affectedEntities key is flows', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepoWith(captured, queue, (q) =>
      /DELETE FROM flows i/.test(q) ? [{ id: FLOW }] : undefined,
    );

    const count = await repo.bulkDeleteByAccountId(PG_USER, BUDGET, ACC);

    expect(count).toBe(1);
    const composite = queue.find(
      (e) => e.eventType === 'composite',
    ) as CompositeEvt;
    expect(composite).toBeDefined();
    expect(composite.affectedEntities!.flows).toEqual([FLOW]);
  });

  it('update with a schedule TIMING change cascades and publishes the deleted change records as a flow-event composite', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = makeRepoWith(captured, queue, (q) => {
      // The existing schedule is weekly-repeating; the update sends one-time.
      if (/SELECT s\.id, s\.is_repeating/.test(q)) {
        return [
          {
            id: SCH,
            is_repeating: true,
            is_weekly: true,
            interval_every: 1,
            one_time_date: null,
            start_date: NOW,
            end_date: null,
          },
        ];
      }
      if (/SELECT iec\.id FROM flow_event_changes iec/.test(q)) {
        return [{ id: CHG }];
      }
      return undefined;
    });

    await repo.update(PG_USER, FLOW, {
      sch: [
        {
          id: SCH,
          amt: 1000,
          rep: false,
          on: '2026-08-01',
        },
      ],
    } as never);

    const composite = queue.find(
      (e) => e.eventType === 'composite',
    ) as CompositeEvt;
    expect(composite).toBeDefined();
    // The cascade-deleted change records ride the composite under the
    // flowEvents key ('flow-event' entities since the 5.2 wire rename).
    expect(composite.affectedEntities!.flowEvents).toEqual([CHG]);
  });
});

/**
 * R015: an end date that cuts a schedule off clears only the positions after
 * the new end, prunes res/del server-side, and never runs the flow-wide
 * reset statements.
 */
describe('FlowRepository end-date truncation (R015)', () => {
  const CHG_LATE = '88888888-8888-4888-8888-888888888888';

  /** Monthly on the 28th from 2026-09-28, no end (the bug report). */
  function truncateRepo(captured: Captured[], queue: DataChangeEvent[]) {
    return makeRepoWith(captured, queue, (q) => {
      if (/SELECT s\.id, s\.is_repeating/.test(q)) {
        return [
          {
            id: SCH,
            is_repeating: true,
            is_weekly: false,
            interval_every: 1,
            one_time_date: null,
            // DATE columns come back at midnight UTC; the repo normalizes.
            start_date: new Date('2026-09-28T00:00:00.000Z'),
            end_date: null,
            starting_position: 1,
          },
        ];
      }
      if (/FROM schedule_monthly_dates smd/.test(q))
        return [{ schedule_id: SCH, day_of_month: 28 }];
      if (/DELETE FROM transactions t/.test(q))
        return [{ hash: 'h-late' }, { hash: null }];
      if (/DELETE FROM flow_event_changes iec/.test(q))
        return [{ id: CHG_LATE }];
      if (/UPDATE schedules SET/.test(q)) return [{ id: SCH }];
      return undefined;
    });
  }

  const addEnd = (extra: Record<string, unknown> = {}) => ({
    sch: [
      {
        id: SCH,
        amt: 1000,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [28],
        beg: '2026-09-28T12:00:00.000Z',
        hasEnd: true,
        end: '2027-05-28T12:00:00.000Z',
        startPos: 1,
        ...extra,
      },
    ],
  });

  const find = (captured: Captured[], re: RegExp) =>
    captured.filter((c) => re.test(c.query));

  it('deletes only positions after the last kept one, each with an embedded edit/owner check', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    await truncateRepo(captured, queue).update(
      PG_USER,
      FLOW,
      addEnd({ res: [1] }) as never,
    );

    for (const re of [
      /DELETE FROM transactions t/,
      /DELETE FROM flow_event_changes iec/,
      /DELETE FROM schedule_resolved_positions p/,
      /DELETE FROM schedule_deleted_positions p/,
    ]) {
      const [stmt] = find(captured, re);
      expect(stmt).toBeDefined();
      expect(stmt.query).toContain('position > ');
      expect(stmt.query).toContain("ba.permission IN ('edit', 'owner')");
      // Position 9 (2027-05-28) is the last kept occurrence.
      expect(stmt.values).toContain(9);
    }
    // Hashes: only the removed transactions' hashes, never the whole flow.
    const [hashes] = find(captured, /DELETE FROM transaction_hashes th/);
    expect(hashes.query).toContain('th.hash = ANY(');
    expect(hashes.values).toContainEqual(['h-late']);
    // Receipts: only unresolved ones after position 9.
    const [receipts] = find(captured, /UPDATE receipts r/);
    expect(receipts.query).toContain('r."position" > ');
    expect(receipts.values).toContain(9);
  });

  it('publishes exactly the removed change ids and skips the client res/del sync', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    // An old client clears res/del on any end-date edit.
    await truncateRepo(captured, queue).update(
      PG_USER,
      FLOW,
      addEnd({ res: [], del: [] }) as never,
    );

    const composite = queue.find(
      (e) => e.eventType === 'composite',
    ) as CompositeEvt;
    expect(composite.affectedEntities!.flowEvents).toEqual([CHG_LATE]);
    // The reset path's pre-select and flow-wide statements never ran.
    expect(find(captured, /SELECT iec\.id FROM flow_event_changes/)).toEqual(
      [],
    );
    // syncSchedulePositions would issue an unscoped position delete.
    expect(
      find(captured, /schedule_resolved_positions/).every((c) =>
        c.query.includes('position > '),
      ),
    ).toBe(true);
    expect(find(captured, /INSERT INTO schedule_resolved_positions/)).toEqual(
      [],
    );
  });

  it('skips the hash delete when no removed transaction carried a hash', async () => {
    const captured: Captured[] = [];
    const repo = makeRepoWith(captured, [], (q) => {
      if (/SELECT s\.id, s\.is_repeating/.test(q)) {
        return [
          {
            id: SCH,
            is_repeating: true,
            is_weekly: false,
            interval_every: 1,
            one_time_date: null,
            start_date: new Date('2026-09-28T00:00:00.000Z'),
            end_date: null,
            starting_position: 1,
          },
        ];
      }
      if (/FROM schedule_monthly_dates smd/.test(q))
        return [{ schedule_id: SCH, day_of_month: 28 }];
      return undefined;
    });
    await repo.update(PG_USER, FLOW, addEnd() as never);
    expect(find(captured, /DELETE FROM transaction_hashes/)).toEqual([]);
  });

  it('an unchanged-timing save still syncs the res/del the client sent', async () => {
    const captured: Captured[] = [];
    await truncateRepo(captured, []).update(PG_USER, FLOW, {
      sch: [{ ...addEnd().sch[0], hasEnd: false, end: undefined, res: [1, 2] }],
    } as never);
    // No cascade at all, and the client's arrays are written as sent.
    expect(find(captured, /DELETE FROM flow_event_changes/)).toEqual([]);
    const [insert] = find(captured, /INSERT INTO schedule_resolved_positions/);
    expect(insert.values).toContainEqual([1, 2]);
  });

  it('a start-position change with the new end is a full reset', async () => {
    const captured: Captured[] = [];
    await truncateRepo(captured, []).update(
      PG_USER,
      FLOW,
      addEnd({ startPos: 3 }) as never,
    );
    expect(
      find(captured, /SELECT iec\.id FROM flow_event_changes/),
    ).toHaveLength(1);
    expect(find(captured, /DELETE FROM transactions t/)[0].query).not.toContain(
      'position > ',
    );
  });
});

/**
 * Slice 6.1 read-path coverage: the find/list surface over the RENAMED
 * `flows` table (migration 107) and its batched relations, the create/update
 * guard branches, the delete receipt-detach hook, the schedule-position RLS
 * writes - all over a purpose-built dispatching sql stub.
 */
describe('FlowRepository read/guard paths (renamed flows schema)', () => {
  const SCH = '66666666-6666-4666-8666-666666666666';

  type Rows = {
    flows?: unknown[];
    schedules?: unknown[];
    hashes?: unknown[];
    lockRow?: unknown[];
    updateRow?: unknown[];
    insertRow?: unknown[];
    insertError?: { code: string } | null;
  };

  function readStub(captured: Captured[], rows: Rows) {
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      captured.push({ query: q, values });
      if (/INSERT INTO flows/.test(q)) {
        if (rows.insertError) return Promise.reject(rows.insertError);
        return Promise.resolve(rows.insertRow ?? [dbFlowRow()]);
      }
      if (/INSERT INTO schedules/.test(q))
        return Promise.resolve([{ id: SCH }]);
      if (/INSERT INTO schedule_resolved_positions/.test(q))
        return Promise.resolve([]);
      if (/INSERT INTO schedule_deleted_positions/.test(q))
        return Promise.resolve([]);
      if (/SELECT i\.budget_id, i\.version FROM flows i/.test(q))
        return Promise.resolve(
          rows.lockRow ?? [{ budget_id: BUDGET, version: 1 }],
        );
      if (/SELECT i\.budget_id FROM flows i/.test(q))
        return Promise.resolve([{ budget_id: BUDGET }]);
      if (/UPDATE flows i/.test(q)) {
        if (rows.insertError) return Promise.reject(rows.insertError);
        return Promise.resolve(rows.updateRow ?? [dbFlowRow()]);
      }
      if (/DELETE FROM flows i/.test(q)) return Promise.resolve([]);
      if (/SELECT s\.id FROM schedules s WHERE s\.flow_id/.test(q))
        return Promise.resolve(rows.schedules ? [{ id: SCH }] : []);
      if (/SELECT s\.id, s\.is_repeating/.test(q)) return Promise.resolve([]);
      if (/FROM schedule_monthly_dates|FROM schedule_weekdays/.test(q))
        return Promise.resolve([]);
      if (/SELECT \* FROM schedules WHERE flow_id = ANY/.test(q))
        return Promise.resolve(rows.schedules ?? []);
      if (/FROM schedules/.test(q))
        return Promise.resolve(rows.schedules ?? []);
      if (/FROM transaction_hashes/.test(q))
        return Promise.resolve(rows.hashes ?? []);
      if (/SELECT DISTINCT c\.\* FROM categories c/.test(q))
        return Promise.resolve([dbCategory()]);
      if (/FROM categories/.test(q)) return Promise.resolve([dbCategory()]);
      if (/SELECT DISTINCT a\.\* FROM accounts a/.test(q))
        return Promise.resolve([dbAccount()]);
      if (/FROM accounts/.test(q)) return Promise.resolve([dbAccount()]);
      if (/SELECT i\.\* FROM flows i/.test(q))
        return Promise.resolve(rows.flows ?? []);
      if (/FROM flows i/.test(q)) return Promise.resolve(rows.flows ?? []);
      return Promise.resolve([]);
    };
    return fn as unknown as postgres.TransactionSql;
  }

  function readRepo(
    captured: Captured[],
    rows: Rows,
    queue: DataChangeEvent[] = [],
  ) {
    return createFlowRepository({
      transactionClient: readStub(captured, rows),
      correlationId: 'cid-own',
      firebaseUid: 'fb-uid',
      eventQueue: queue,
    });
  }

  const scheduleRow = () => ({
    id: SCH,
    flow_id: FLOW,
    amount: 2500,
    is_repeating: true,
    is_weekly: false,
    interval_every: 1,
    one_time_date: null,
    start_date: NOW,
    end_date: null,
    has_end: false,
    created_at: NOW,
    updated_at: NOW,
  });

  it('findByBudgetId lists flows with grouped schedules and txHsh from the renamed columns', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, {
      flows: [dbFlowRow()],
      schedules: [scheduleRow()],
      hashes: [
        {
          flow_id: FLOW,
          id: 'th-1',
          hash: 'hashA',
          processed_date: NOW,
          created_at: NOW,
        },
      ],
    });

    const flows = await repo.findByBudgetId(PG_USER, BUDGET);
    expect(flows).toHaveLength(1);
    expect(flows[0]!.id).toBe(FLOW);
    expect(flows[0]!.sch).toHaveLength(1);
    expect(flows[0]!.sch[0].amt).toBe(2500);
    // the wire timestamp key is `t` (the shared type's `d` is a stale
    // annotation; the runtime contract - and mobile - read `t`)
    expect(flows[0]!.txHsh as unknown as { h: string; t: Date }[]).toEqual([
      { h: 'hashA', t: NOW },
    ]);
    const listQ = captured.find((c) =>
      /SELECT i\.\* FROM flows i/.test(c.query),
    )!;
    expect(listQ.query).toContain('budget_access');
    const hashQ = captured.find((c) =>
      /FROM transaction_hashes/.test(c.query),
    )!;
    expect(hashQ.query).toContain('WHERE flow_id = ANY(');
  });

  it('findByPublicBudget reads through public_budget_users and transforms', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, { flows: [dbFlowRow()] });
    const flows = await repo.findByPublicBudget(PG_USER, BUDGET);
    expect(flows).toHaveLength(1);
    const q = captured.find((c) => /FROM flows i/.test(c.query))!;
    expect(q.query).toContain('public_budget_users');
  });

  it('the account/category list variants return [] when no flows match', async () => {
    for (const call of [
      (r: FlowRepository) => r.findByAccountId(PG_USER, BUDGET, ACC),
      (r: FlowRepository) =>
        r.findByPublicBudgetAccountId(PG_USER, BUDGET, ACC),
      (r: FlowRepository) => r.findByCategoryId(PG_USER, BUDGET, CAT),
      (r: FlowRepository) =>
        r.findByPublicBudgetCategoryId(PG_USER, BUDGET, CAT),
    ]) {
      const captured: Captured[] = [];
      const repo = readRepo(captured, { flows: [] });
      expect(await call(repo as FlowRepository)).toEqual([]);
      // Each variant issued its flows read before short-circuiting.
      expect(captured.some((c) => /FROM flows i/.test(c.query))).toBe(true);
    }
  });

  it('findByAccountId transforms matching flows', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, { flows: [dbFlowRow()] });
    const flows = await repo.findByAccountId(PG_USER, BUDGET, ACC);
    expect(flows).toHaveLength(1);
    expect(flows[0]!.act).toBe(ACC);
  });

  it('the remaining list variants transform matching flows', async () => {
    for (const call of [
      (r: FlowRepository) =>
        r.findByPublicBudgetAccountId(PG_USER, BUDGET, ACC),
      (r: FlowRepository) => r.findByCategoryId(PG_USER, BUDGET, CAT),
      (r: FlowRepository) =>
        r.findByPublicBudgetCategoryId(PG_USER, BUDGET, CAT),
    ]) {
      const repo = readRepo([], { flows: [dbFlowRow()] });
      const flows = await call(repo as FlowRepository);
      expect(flows).toHaveLength(1);
      expect(flows[0]!.id).toBe(FLOW);
    }
  });

  it('update throws the access-denied error when the RLS lock matches no flow', async () => {
    const repo = readRepo([], { lockRow: [] });
    await expect(
      repo.update(PG_USER, FLOW, { nm: 'Rent' } as never),
    ).rejects.toThrow('Flow not found or access denied');
  });

  it('update with only NEW schedules deletes the old set and inserts the new one', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, { flows: [dbFlowRow()] });
    const flow = await repo.update(PG_USER, FLOW, {
      sch: [
        {
          amt: 1200,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [15],
          beg: '2026-02-01',
        },
      ],
    } as never);
    expect(flow).not.toBeNull();
    // no kept ids -> the delete-all branch, then the insert
    const delAll = captured.find(
      (c) =>
        /DELETE FROM schedules s/.test(c.query) &&
        /WHERE s\.flow_id =/.test(c.query),
    );
    expect(delAll).toBeDefined();
    expect(captured.some((c) => /INSERT INTO schedules/.test(c.query))).toBe(
      true,
    );
  });

  it('transformToFrontend fails fast on a broken account reference', async () => {
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      void values;
      if (/SELECT i\.\* FROM flows i/.test(q))
        return Promise.resolve([dbFlowRow()]);
      if (/FROM categories/.test(q)) return Promise.resolve([dbCategory()]);
      // accounts deliberately vanish -> integrity error
      return Promise.resolve([]);
    };
    const repo = createFlowRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });
    await expect(repo.findByBudgetId(PG_USER, BUDGET)).rejects.toThrow(
      /has invalid account_id/,
    );
  });

  it('transformToFrontend fails fast on a broken category reference', async () => {
    const captured: Captured[] = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      captured.push({ query: q, values });
      if (/SELECT i\.\* FROM flows i/.test(q))
        return Promise.resolve([dbFlowRow()]);
      if (/FROM accounts/.test(q)) return Promise.resolve([dbAccount()]);
      // categories deliberately vanish -> integrity error
      return Promise.resolve([]);
    };
    const repo = createFlowRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });
    await expect(repo.findByBudgetId(PG_USER, BUDGET)).rejects.toThrow(
      /has invalid category_id/,
    );
  });

  it('create throws the Flow limit error when the RLS-guarded INSERT matches no row', async () => {
    const repo = readRepo([], { insertRow: [] });
    await expect(
      repo.create(PG_USER, BUDGET, {
        nm: 'Over limit',
        act: ACC,
        cat: CAT,
      } as never),
    ).rejects.toThrow('Flow limit reached (250 per budget).');
  });

  it('create inserts provided schedules alongside the flow', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, {});
    const flow = await repo.create(PG_USER, BUDGET, {
      nm: 'Groceries',
      act: ACC,
      cat: CAT,
      sch: [
        {
          amt: 2500,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: '2026-01-01',
        },
      ],
    } as never);
    expect(flow).not.toBeNull();
    const schedInsert = captured.find((c) =>
      /INSERT INTO schedules/.test(c.query),
    );
    expect(schedInsert).toBeDefined();
  });

  it('update throws VersionConflictError with the current flow when versions mismatch', async () => {
    const repo = readRepo([], {
      flows: [dbFlowRow()],
      lockRow: [{ budget_id: BUDGET, version: 7 }],
    });
    await expect(
      repo.update(PG_USER, FLOW, { nm: 'Rent', ver: 3 } as never),
    ).rejects.toMatchObject({
      message:
        'This flow changed since you opened it. Please refresh and try again.',
      currentVersion: 7,
    });
  });

  it('update maps a unique violation onto the flow-named duplicate message', async () => {
    const repo = readRepo([], { insertError: { code: '23505' } });
    await expect(
      repo.update(PG_USER, FLOW, { nm: 'Rent' } as never),
    ).rejects.toThrow('A flow named "Rent" already exists in this budget');
  });

  it('update returns the current flow unchanged when no fields are provided', async () => {
    const repo = readRepo([], { flows: [dbFlowRow()] });
    const flow = await repo.update(PG_USER, FLOW, {} as never);
    expect(flow?.id).toBe(FLOW);
  });

  it('update with an unchanged schedule takes the preserve-customizations branch', async () => {
    const captured: Captured[] = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      captured.push({ query: q, values });
      if (/SELECT i\.budget_id, i\.version FROM flows i/.test(q))
        return Promise.resolve([{ budget_id: BUDGET, version: 1 }]);
      if (/SELECT s\.id, s\.is_repeating/.test(q))
        return Promise.resolve([
          {
            id: SCH,
            is_repeating: true,
            is_weekly: false,
            interval_every: 1,
            one_time_date: null,
            start_date: new Date('2026-01-01T12:00:00Z'),
            end_date: null,
          },
        ]);
      if (/FROM schedule_monthly_dates/.test(q))
        return Promise.resolve([{ schedule_id: SCH, day_of_month: 1 }]);
      if (/FROM schedule_weekdays/.test(q)) return Promise.resolve([]);
      if (/UPDATE schedules/.test(q)) return Promise.resolve([{ id: SCH }]);
      if (/DELETE FROM schedules/.test(q)) return Promise.resolve([]);
      if (
        /DELETE FROM schedule_monthly_dates|DELETE FROM schedule_weekdays/.test(
          q,
        )
      )
        return Promise.resolve([]);
      if (/INSERT INTO schedule_monthly_dates/.test(q))
        return Promise.resolve([]);
      if (/SELECT i\.\* FROM flows i/.test(q))
        return Promise.resolve([dbFlowRow()]);
      if (/FROM transaction_hashes/.test(q)) return Promise.resolve([]);
      if (/FROM categories/.test(q)) return Promise.resolve([dbCategory()]);
      if (/FROM accounts/.test(q)) return Promise.resolve([dbAccount()]);
      if (/FROM schedules/.test(q)) return Promise.resolve([]);
      return Promise.resolve([]);
    };
    const repo = createFlowRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
      eventQueue: [],
    });

    const flow = await repo.update(PG_USER, FLOW, {
      sch: [
        {
          id: SCH,
          amt: 9999, // amount-only change: NOT a timing change
          rep: true,
          weekly: false,
          evy: 1,
          dts: [1],
          beg: '2026-01-01',
        },
      ],
    } as never);

    expect(flow).not.toBeNull();
    // The cascade delete of flow_event_changes must NOT have been issued.
    expect(
      captured.some((c) => /DELETE FROM flow_event_changes/.test(c.query)),
    ).toBe(false);
    // The kept schedule was updated in place.
    expect(captured.some((c) => /UPDATE schedules/.test(c.query))).toBe(true);
  });

  it('delete detaches receipts for the flow schedules inside the same transaction', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, { schedules: [scheduleRow()] });
    await repo.delete(PG_USER, BUDGET, FLOW);
    expect(
      captured.some((c) =>
        /SELECT s\.id FROM schedules s WHERE s\.flow_id/.test(c.query),
      ),
    ).toBe(true);
    // receipt detach hook issued its update through the SAME stub client
    expect(captured.some((c) => /UPDATE receipts|receipt/.test(c.query))).toBe(
      true,
    );
  });

  it('addScheduleResolvedPosition / addScheduleDeletedPosition embed the flows RLS join', async () => {
    const captured: Captured[] = [];
    const repo = readRepo(captured, {});
    await repo.addScheduleResolvedPosition(PG_USER, BUDGET, SCH, 3);
    await repo.addScheduleDeletedPosition(PG_USER, BUDGET, SCH, 4);
    const inserts = captured.filter((c) =>
      /INSERT INTO schedule_(resolved|deleted)_positions/.test(c.query),
    );
    expect(inserts).toHaveLength(2);
    for (const ins of inserts) {
      expect(ins.query).toContain('INNER JOIN flows i ON i.id = s.flow_id');
      expect(ins.query).toContain("permission IN ('edit', 'owner')");
    }
  });
});
