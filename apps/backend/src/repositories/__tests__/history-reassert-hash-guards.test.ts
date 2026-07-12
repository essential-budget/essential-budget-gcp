/**
 * Unit coverage for the undo hash-guard restore path
 * (`HistoryRepository.undoHistoryItem` deleted-event branch +
 * `reassertRestoredHashGuards`). The end-to-end behavior is proven against a
 * real DB by transaction-matching.test.ts and undo-reverseBalance-gate.test.ts
 * (integration); this drives the code over a dispatching `sql` stub so the
 * unit suite that diff-coverage reads exercises the query-building lines
 * (same pattern as transaction-bulk-insert.test.ts).
 *
 * The load-bearing assertion is the DATE SERIALIZATION: the postgres client
 * binds a JS `Date[]` inside `${...}::date[]` as a single scalar timestamptz,
 * which Postgres refuses to cast (SQLSTATE 42846) and the whole undo
 * transaction aborts. That regression shipped in PR #514 and broke every undo
 * of an event whose archived transactions carried hashes; the fix routes each
 * date through BaseRepository.toDateArrayParam, so the bound array must
 * contain 'YYYY-MM-DD' strings, never Date objects.
 */

import { describe, it, expect, spyOn, afterAll } from 'bun:test';
import type postgres from 'postgres';
import {
  HistoryRepository,
  createHistoryRepository,
} from '../history.repository';
import { FlowRepository } from '../flow.repository';
import { ReceiptRepository } from '../receipt.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const ITEM = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';
const HISTORY = '55555555-5555-4555-8555-555555555555';

let capturedHashInsertQuery = '';
let capturedHashInsertValues: unknown[] = [];
let restoredInHistoryCleared = false;

/** Dispatching stub: answers each of the undo flow's queries with the
 * minimal row set that drives the deleted-event restore path. */
function stubSql(archivedRows: unknown[]): postgres.TransactionSql {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/SELECT h\.\* FROM history h/.test(q)) {
      return Promise.resolve([
        {
          id: HISTORY,
          budget_id: BUDGET,
          flow_id: ITEM,
          schedule_id: SCHEDULE,
          position: 2,
          status: 'D', // ItemEventStatus.Deleted
          change_id: null,
          account_id: null,
          category_type: 'E',
          amount: '500',
          schedule_hash: 'sched-hash-1',
        },
      ]);
    }
    if (/SELECT i\.id FROM flows i/.test(q)) {
      return Promise.resolve([{ id: ITEM }]);
    }
    if (/SELECT s\.id FROM schedules s/.test(q)) {
      return Promise.resolve([{ id: SCHEDULE }]);
    }
    // Deleted-path conflict pre-check: the archived rows' hashes.
    if (/SELECT t\.hash\s+FROM transactions t/.test(q)) {
      return Promise.resolve(
        (archivedRows as Array<{ hash: string | null }>)
          .filter((r) => r.hash)
          .map((r) => ({ hash: r.hash })),
      );
    }
    if (/SELECT th\.flow_id, th\.hash/.test(q)) {
      return Promise.resolve([]); // no re-match conflicts
    }
    if (/SELECT t\.flow_id, t\.position, t\.amount/.test(q)) {
      return Promise.resolve(archivedRows);
    }
    if (/UPDATE transactions t\s+SET in_history = false/.test(q)) {
      restoredInHistoryCleared = true;
      return Promise.resolve([]);
    }
    if (/INSERT INTO transaction_hashes/.test(q)) {
      capturedHashInsertQuery = q;
      capturedHashInsertValues = values;
      return Promise.resolve([]);
    }
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function reset() {
  capturedHashInsertQuery = '';
  capturedHashInsertValues = [];
  restoredInHistoryCleared = false;
}

function repo(archivedRows: unknown[]) {
  return createHistoryRepository({ transactionClient: stubSql(archivedRows) });
}

function archivedRow(
  overrides: Partial<{ hash: string | null; date: Date | string }> = {},
) {
  return {
    flow_id: ITEM,
    position: 2,
    amount: 500,
    date: new Date('2026-03-08T00:00:00Z'),
    description: 'Kroger',
    source: 'plaid',
    hash: 'hash-restore-0001',
    ...overrides,
  };
}

// The schedule-hash gate and the post-restore fan-out (item refetch, receipt
// unstamp) are separately owned surfaces; pin them so this test stays on the
// restore path itself.
const scheduleHashSpy = spyOn(
  HistoryRepository.prototype as unknown as {
    generateScheduleHash: () => Promise<string>;
  },
  'generateScheduleHash',
).mockResolvedValue('sched-hash-1');
const findByIdSpy = spyOn(
  FlowRepository.prototype,
  'findById',
).mockResolvedValue(null);
const unstampSpy = spyOn(
  ReceiptRepository.prototype,
  'unstampHistoryId',
).mockResolvedValue([]);

afterAll(() => {
  scheduleHashSpy.mockRestore();
  findByIdSpy.mockRestore();
  unstampSpy.mockRestore();
});

describe('undoHistoryItem schedule-hash gate', () => {
  it('rejects the undo with the status-worded error when the schedule hash changed', async () => {
    reset();
    scheduleHashSpy.mockResolvedValueOnce('a-different-hash');
    await expect(
      repo([archivedRow()]).undoHistoryItem(PG_USER, BUDGET, HISTORY),
    ).rejects.toThrow(
      "Cannot undo: The schedule's timing has been modified since this event was deleted.",
    );
    // The gate fires before any restore work.
    expect(restoredInHistoryCleared).toBe(false);
  });
});

describe('undoHistoryItem restores archived transactions and re-asserts hash guards', () => {
  it('binds hash-guard dates as YYYY-MM-DD strings, never Date objects (42846 regression, PR #514)', async () => {
    reset();
    const rows = [
      archivedRow({ date: new Date('2026-03-08T00:00:00Z') }),
      archivedRow({ hash: 'hash-restore-0002', date: '2026-03-15' }),
    ];
    const result = await repo(rows).undoHistoryItem(
      PG_USER,
      BUDGET,
      HISTORY,
      false,
    );

    expect(result).toEqual({
      success: true,
      flowId: ITEM,
      position: 2,
      changeRestored: false,
    });
    expect(restoredInHistoryCleared).toBe(true);

    expect(capturedHashInsertQuery).toContain('INSERT INTO transaction_hashes');
    // Three unnest arrays (item_ids, hashes, dates) + the RLS params.
    const arrays = capturedHashInsertValues.filter((v) => Array.isArray(v));
    expect(arrays).toHaveLength(3);
    const [itemIds, hashes, dates] = arrays as unknown[][];
    expect(itemIds).toEqual([ITEM, ITEM]);
    expect(hashes).toEqual(['hash-restore-0001', 'hash-restore-0002']);
    // The regression assertion: strings out, no matter what came in.
    expect(dates).toEqual(['2026-03-08', '2026-03-15']);
    for (const d of dates) expect(typeof d).toBe('string');
  });

  it('embeds the budget_access RLS check with the caller identifiers', async () => {
    reset();
    await repo([archivedRow()]).undoHistoryItem(
      PG_USER,
      BUDGET,
      HISTORY,
      false,
    );
    expect(capturedHashInsertQuery).toContain('budget_access');
    expect(capturedHashInsertQuery).toContain(
      "permission IN ('edit', 'owner')",
    );
    expect(capturedHashInsertValues).toContain(PG_USER);
    expect(capturedHashInsertValues).toContain(BUDGET);
  });
});

describe('HistoryRepository.reassertRestoredHashGuards', () => {
  it('skips the INSERT entirely when no restored row carries a hash', async () => {
    reset();
    await repo([]).reassertRestoredHashGuards(PG_USER, BUDGET, [
      archivedRow({ hash: null }),
    ]);
    expect(capturedHashInsertQuery).toBe('');
    expect(capturedHashInsertValues).toEqual([]);
  });

  it('filters hashless rows out of the bound arrays', async () => {
    reset();
    await repo([]).reassertRestoredHashGuards(PG_USER, BUDGET, [
      archivedRow(),
      archivedRow({ hash: null }),
    ]);
    const arrays = capturedHashInsertValues.filter((v) => Array.isArray(v));
    const [itemIds, hashes] = arrays as unknown[][];
    expect(itemIds).toEqual([ITEM]);
    expect(hashes).toEqual(['hash-restore-0001']);
  });
});
