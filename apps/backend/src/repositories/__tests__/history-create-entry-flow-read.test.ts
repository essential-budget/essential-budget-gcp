/**
 * createHistoryEntry's post-insert refetch (Item -> Flow rename, slice 2.1):
 * after writing the history row it re-reads the COMPLETE budget parent for
 * the SSE payload, now through createFlowRepository (same RLS-checked read,
 * renamed factory). Drives the delete path end-to-end over a dispatching sql
 * stub and asserts the Flow read is issued with the RLS join intact.
 */

import { describe, it, expect, spyOn, afterAll } from 'bun:test';
import type postgres from 'postgres';
import {
  createHistoryRepository,
  HistoryRepository,
} from '../history.repository';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { DataChangeEvent } from '../../types/events';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '55555555-5555-4555-8555-555555555555';
const HIST = '88888888-8888-4888-8888-888888888888';

const NOW = new Date('2026-07-01T12:00:00.000Z');

interface Captured {
  query: string;
  values: unknown[];
}

function stubSql(captured: Captured[]) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/SELECT b\.currency FROM budgets b/.test(q))
      return Promise.resolve([{ currency: 'USD' }]);
    if (/budget_row/.test(q))
      return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
    if (/INSERT INTO history/.test(q)) return Promise.resolve([{ id: HIST }]);
    if (/as "flowId"/.test(q))
      return Promise.resolve([
        {
          id: HIST,
          sts: 'D',
          dt: NOW,
          created_at: NOW,
          flowId: FLOW,
          schId: SCHEDULE,
          pos: 2,
          due: NOW,
          payOn: null,
          nm: 'Groceries',
          des: null,
          amt: '2500',
          bgtAmt: null,
          trk: false,
          pd: null,
          actId: null,
          actNm: null,
          catId: null,
          catTyp: 'E',
          catNm: 'Food',
          schHash: 'sched-hash-1',
          palIdx: null,
          isInc: false,
          isSub: false,
          icn: null,
        },
      ]);
    // history idempotency probe, accounts/categories lookups, position
    // insert, transactions fetch, and the Flow refetch all return empty.
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

const scheduleHashSpy = spyOn(
  HistoryRepository.prototype as unknown as {
    generateScheduleHash: () => Promise<string>;
  },
  'generateScheduleHash',
).mockResolvedValue('sched-hash-1');

afterAll(() => {
  scheduleHashSpy.mockRestore();
});

describe('createHistoryEntry re-reads the budget parent through the Flow repository', () => {
  it('issues the RLS-joined flow refetch after the history insert (delete path)', async () => {
    const captured: Captured[] = [];
    const queue: DataChangeEvent[] = [];
    const repo = createHistoryRepository({
      transactionClient: stubSql(captured),
      firebaseUid: 'fb-uid',
      correlationId: 'cid-1',
      eventQueue: queue,
    });

    const historyId = await repo.createHistoryEntry(
      PG_USER,
      BUDGET,
      {
        schId: SCHEDULE,
        pos: 2,
        dueOn: NOW,
        amt: 2500,
        item: { id: FLOW, nm: 'Groceries' },
      },
      FlowEventStatus.Deleted,
    );

    expect(historyId).toBe(HIST);

    // The post-insert refetch of the budget parent ran through the Flow
    // repository: same items read, RLS join intact.
    const flowRead = captured.find((c) =>
      /SELECT i\.\* FROM flows i/.test(c.query),
    );
    expect(flowRead).toBeDefined();
    expect(flowRead!.query).toContain('INNER JOIN budget_access ba');
    expect(flowRead!.values).toContain(FLOW);

    // And it happened AFTER the history insert.
    const insertIdx = captured.findIndex((c) =>
      /INSERT INTO history/.test(c.query),
    );
    const flowReadIdx = captured.findIndex((c) =>
      /SELECT i\.\* FROM flows i/.test(c.query),
    );
    expect(insertIdx).toBeGreaterThanOrEqual(0);
    expect(flowReadIdx).toBeGreaterThan(insertIdx);
  });
});

/**
 * Slice 6.1 branch coverage over the renamed schema: the transfer guard
 * (Resolved transfer with no destination logs + throws the flow-worded
 * error) and the Deleted-with-transactions archival path (UPDATE
 * transactions ... WHERE t.flow_id, row-scoped hash DELETE via flows join),
 * plus the private generateScheduleHash flows-join reads.
 */
describe('createHistoryEntry transfer guard + archival (renamed flow_id schema)', () => {
  function richStub(
    captured: Captured[],
    opts: { categoryType?: string; txRows?: unknown[] },
  ) {
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      captured.push({ query: q, values });
      if (/SELECT b\.currency FROM budgets b/.test(q))
        return Promise.resolve([{ currency: 'USD' }]);
      if (/budget_row/.test(q))
        return Promise.resolve([{ access_type: 1, firebase_uid: 'fb-uid' }]);
      if (/SELECT a\.id, a\.name FROM accounts a/.test(q))
        return Promise.resolve([{ id: 'acct-1', name: 'Checking' }]);
      if (/SELECT c\.id, c\.name, c\.type/.test(q))
        return Promise.resolve([
          {
            id: 'cat-1',
            name: 'Transfers',
            type: opts.categoryType ?? 'E',
            icon_name: null,
            parent_id: null,
            sort_order: 1,
          },
        ]);
      if (/SELECT t\.id, t\.flow_id/.test(q))
        return Promise.resolve(opts.txRows ?? []);
      if (/INSERT INTO history/.test(q)) return Promise.resolve([{ id: HIST }]);
      return Promise.resolve([]);
    };
    return fn as unknown as postgres.TransactionSql;
  }

  it('rejects a Resolved transfer without a destination with the flow-worded error', async () => {
    const captured: Captured[] = [];
    const repo = createHistoryRepository({
      transactionClient: richStub(captured, { categoryType: 'T' }),
    });
    await expect(
      repo.createHistoryEntry(
        PG_USER,
        BUDGET,
        {
          schId: SCHEDULE,
          pos: 2,
          dueOn: NOW,
          amt: 2500,
          item: { id: FLOW, nm: 'Move money', act: 'acct-1', cat: 'cat-1' },
        },
        FlowEventStatus.Resolved,
      ),
    ).rejects.toThrow(/Transfer flows require a valid destination account/);
  });

  it('archives the event transactions by flow_id and row-scopes the hash delete on the Deleted path', async () => {
    const captured: Captured[] = [];
    const repo = createHistoryRepository({
      transactionClient: richStub(captured, {
        txRows: [
          {
            id: 'tx-1',
            flow_id: FLOW,
            schedule_id: SCHEDULE,
            position: 2,
            amount: 2500,
            date: NOW,
            description: 'Walmart',
            source: 'manual',
            hash: 'hashZ',
          },
        ],
      }),
    });

    const historyId = await repo.createHistoryEntry(
      PG_USER,
      BUDGET,
      {
        schId: SCHEDULE,
        pos: 2,
        dueOn: NOW,
        amt: 2500,
        item: { id: FLOW, nm: 'Groceries', act: 'acct-1', cat: 'cat-1' },
      },
      FlowEventStatus.Deleted,
    );
    expect(historyId).toBe(HIST);

    const archive = captured.find((c) =>
      /UPDATE transactions t/.test(c.query),
    )!;
    expect(archive.query).toContain('SET in_history = true');
    expect(archive.query).toContain('WHERE t.flow_id =');
    expect(archive.query).toContain('SELECT 1 FROM flows i');

    const hashDelete = captured.find((c) =>
      /DELETE FROM transaction_hashes th/.test(c.query),
    )!;
    expect(hashDelete.query).toContain('USING flows i');
    expect(hashDelete.query).toContain('th.hash = ANY(');
  });
});
