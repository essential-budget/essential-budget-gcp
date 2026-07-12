/**
 * HistoryRepository read paths over the RENAMED schema (slice 6.1 /
 * migration 107): `history.flow_id` surfaces as the `flowId` wire key
 * (formerly `itmId`), the change join reads `flow_event_changes`, and
 * fn_search_history returns `flow_id` / `chg_flow_id` output columns.
 * Driven over a dispatching sql stub; full SQL semantics live in the
 * rls-history-repository integration suite.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';

process.env.DATABASE_URL ||= 'postgres://test:test@localhost:5432/test';
import { createHistoryRepository } from '../history.repository';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const SCH = '66666666-6666-4666-8666-666666666666';
const HIST = '99999999-9999-4999-8999-999999999999';
const CHANGE = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-06-15T12:00:00.000Z');

interface Captured {
  query: string;
  values: unknown[];
}

/** Row in the fn_search_history output shape (renamed columns). */
const searchRow = () => ({
  id: HIST,
  status: 'R',
  created_at: NOW,
  due_date: NOW,
  pay_on_date: null,
  name: 'Rent',
  description: null,
  amount: 120000,
  budgeted_amount: 110000,
  track_actuals: true,
  paid_date: null,
  budget_id: BUDGET,
  flow_id: FLOW,
  schedule_id: SCH,
  position: 2,
  account_id: null,
  account_name: 'Checking',
  category_id: 'cat-1',
  category_type: 'E',
  category_name: 'Housing',
  icon_name: null,
  palette_index: 1,
  is_income: false,
  is_subcategory: false,
  schedule_hash: 'sh',
  account_hash: null,
  category_hash: null,
  transaction_hash: null,
  change_id: CHANGE,
  chg_id: CHANGE,
  chg_budget_id: BUDGET,
  chg_flow_id: FLOW,
  chg_position: 2,
  chg_name: 'Rent override',
  chg_description: null,
  chg_amount: 118000,
  chg_pay_on_date: null,
  chg_paid_date: null,
  chg_sort_order: null,
});

/** Row in the plain loadHistory SELECT's aliased shape. */
const plainRow = () => ({
  id: HIST,
  sts: 'R',
  dt: NOW,
  bgtId: BUDGET,
  flowId: FLOW,
  schId: SCH,
  pos: 2,
  due: NOW,
  payOn: null,
  nm: 'Rent',
  des: null,
  amt: 120000,
  bgtAmt: 110000,
  trk: true,
  pd: null,
  actId: null,
  actNm: 'Checking',
  catId: 'cat-1',
  catTyp: 'E',
  catNm: 'Housing',
  icn: null,
  palIdx: 1,
  isInc: false,
  isSub: false,
  schHash: 'sh',
  actHash: null,
  catHash: null,
  txHsh: null,
  created_at: NOW,
  cre: NOW,
  change_id: null,
  chg_id: null,
  chg_budgetId: null,
  chg_flowId: null,
  chg_pos: null,
  chg_nm: null,
  chg_des: null,
  chg_amt: null,
  chg_payOn: null,
  chg_pdOn: null,
  chg_sort: null,
});

function stubSql(captured: Captured[], opts: { searchRows?: unknown[] }) {
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
    captured.push({ query: q, values });
    if (/SELECT 1 WHERE EXISTS/.test(q)) return Promise.resolve([{ 1: 1 }]);
    if (/FROM user_settings/.test(q))
      return Promise.resolve([{ timezone: 'UTC' }]);
    if (/fn_search_history/.test(q))
      return Promise.resolve(opts.searchRows ?? [searchRow()]);
    if (/t\.history_id/.test(q) && /FROM transactions t/.test(q))
      return Promise.resolve([
        {
          history_id: HIST,
          flow_id: FLOW,
          position: 2,
          amount: 118000,
          date: NOW,
          description: 'Landlord',
          source: 'manual',
        },
      ]);
    if (/FROM history h/.test(q) && /LEFT JOIN flow_event_changes c/.test(q))
      return Promise.resolve([plainRow()]);
    if (/FROM history h/.test(q)) return Promise.resolve([plainRow()]);
    return Promise.resolve([]);
  };
  return fn as unknown as postgres.TransactionSql;
}

function makeRepo(captured: Captured[], opts: { searchRows?: unknown[] } = {}) {
  return createHistoryRepository({
    transactionClient: stubSql(captured, opts),
  });
}

describe('HistoryRepository.loadHistory (renamed schema)', () => {
  it('search branch reads fn_search_history flow_id/chg_flow_id and emits flowId + chg wire keys', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured).loadHistory(PG_USER, BUDGET, {
      searchText: 'rent',
    });

    expect(entries).toHaveLength(1);
    expect(entries[0].flowId).toBe(FLOW); // renamed wire key (was itmId)
    expect(entries[0]).not.toHaveProperty('itmId');
    // chg composition keeps its recorded-debt itemId wire key, valued from chg_flow_id
    expect(entries[0].chg).toMatchObject({ id: CHANGE, itemId: FLOW, pos: 2 });
    // the joined transactions ride on the chg
    expect(entries[0].chg.txs).toHaveLength(1);
    expect(entries[0].chg.txs[0].amount).toBe(118000);
    const fnQ = captured.find((c) => /fn_search_history/.test(c.query))!;
    expect(fnQ.query).toContain('fn_search_history');
    const txQ = captured.find((c) => /FROM transactions t/.test(c.query))!;
    expect(txQ.query).toContain('t.flow_id');
  });

  it('plain branch reads history.flow_id aliases and the flow_event_changes join', async () => {
    const captured: Captured[] = [];
    // The plain branch composes nested fragments through this.sqlClient (it
    // used the module-level `sql` before slice 6.1 - the one query in the
    // file that ignored an injected client); only the FINAL ORDER BY/LIMIT
    // compose is awaited, with the base query (carrying the flow_id aliases)
    // nested in its values. Reassemble for the assertion.
    const flatten = (q: string, values: unknown[]): string =>
      q +
      values
        .map((v) =>
          v && typeof v === 'object' && '__q' in (v as object)
            ? (v as { __q: string }).__q
            : '',
        )
        .join(' ');
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      const full = flatten(q, values);
      captured.push({ query: full, values });
      if (/SELECT 1 WHERE EXISTS/.test(q)) return Promise.resolve([{ 1: 1 }]);
      if (/FROM user_settings/.test(q))
        return Promise.resolve([{ timezone: 'UTC' }]);
      if (/ORDER BY h\.created_at DESC/.test(q))
        return Promise.resolve([plainRow()]);
      if (/FROM transactions t/.test(q)) return Promise.resolve([]);
      // intermediate fragment: return a marker object carrying the text so
      // outer composes can reassemble it (never awaited by the repo)
      return Object.assign(Promise.resolve([]), { __q: full }) as never;
    };
    const repo = createHistoryRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });
    const entries = await repo.loadHistory(PG_USER, BUDGET, {});
    expect(entries).toHaveLength(1);
    expect(entries[0].flowId).toBe(FLOW);
    const listQ = captured.find((c) =>
      /LEFT JOIN flow_event_changes c/.test(c.query),
    )!;
    expect(listQ.query).toContain('h.flow_id as "flowId"');
    expect(listQ.query).toContain('c.flow_id as "chg_flowId"');
  });

  it('search branch composes a minimal chg from transactions when no change record exists', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured, {
      searchRows: [
        { ...searchRow(), change_id: null, chg_id: null, chg_flow_id: null },
      ],
    }).loadHistory(PG_USER, BUDGET, { searchText: 'rent' });
    expect(entries).toHaveLength(1);
    // minimal chg: history id placeholder + the flow id + the joined txs
    expect(entries[0].chg).toMatchObject({
      id: HIST,
      itemId: FLOW,
      pos: 2,
    });
    expect(entries[0].chg.txs).toHaveLength(1);
  });

  it('plain branch applies status/date/pagination filters and composes chg + minimal chg', async () => {
    const captured: Captured[] = [];
    const rows = [
      // row with a change record
      {
        ...plainRow(),
        change_id: CHANGE,
        chg_id: CHANGE,
        chg_budgetId: BUDGET,
        chg_flowId: FLOW,
        chg_pos: 2,
        chg_nm: 'Rent override',
        chg_amt: 118000,
      },
      // row with transactions but NO change record -> minimal chg
      { ...plainRow(), id: 'hist-tx' },
    ];
    const flatten = (q: string, values: unknown[]): string =>
      q +
      values
        .map((v) =>
          v && typeof v === 'object' && '__q' in (v as object)
            ? (v as { __q: string }).__q
            : '',
        )
        .join(' ');
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      const full = flatten(q, values);
      captured.push({ query: full, values });
      if (/SELECT 1 WHERE EXISTS/.test(q)) return Promise.resolve([{ 1: 1 }]);
      if (/FROM user_settings/.test(q))
        return Promise.resolve([{ timezone: 'UTC' }]);
      if (/ORDER BY h\.created_at DESC/.test(q)) return Promise.resolve(rows);
      if (/FROM transactions t/.test(q))
        return Promise.resolve([
          {
            history_id: 'hist-tx',
            flow_id: FLOW,
            position: 2,
            amount: 5000,
            date: NOW,
            description: 'Landlord',
            source: 'manual',
          },
        ]);
      return Object.assign(Promise.resolve([]), { __q: full }) as never;
    };
    const repo = createHistoryRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });
    const entries = await repo.loadHistory(PG_USER, BUDGET, {
      status: [FlowEventStatus.Resolved, FlowEventStatus.Deleted],
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-12-31'),
      lastDoc: 'hist-0',
      limit: 10,
    });
    expect(entries).toHaveLength(2);
    // full chg composed from the chg_* aliases
    expect(entries[0].chg).toMatchObject({
      id: CHANGE,
      itemId: FLOW,
      nm: 'Rent override',
    });
    // minimal chg composed from the joined transactions
    expect(entries[1].chg).toMatchObject({ id: 'hist-tx', itemId: FLOW });
    expect(entries[1].chg.txs).toHaveLength(1);
    // the filter composes made it into the final awaited SQL
    const final = captured.find((c) =>
      /ORDER BY h\.created_at DESC/.test(c.query),
    )!;
    expect(final.query).toContain('AND h.status = ANY(');
    expect(final.query).toContain('AND h.created_at >=');
    expect(final.query).toContain('AND h.created_at <=');
    expect(final.query).toContain('AND h.id >');
  });

  it('deleteHistoryEntry restores the archived change through flow_event_changes', async () => {
    const captured: Captured[] = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      captured.push({ query: q, values });
      if (/SELECT h\.change_id FROM history h/.test(q))
        return Promise.resolve([{ change_id: CHANGE }]);
      return Promise.resolve([]);
    };
    const repo = createHistoryRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    });
    await repo.deleteHistoryEntry(PG_USER, HIST, BUDGET);
    const restore = captured.find((c) =>
      /UPDATE flow_event_changes c/.test(c.query),
    )!;
    expect(restore.query).toContain('SET in_history = false');
    expect(restore.query).toContain("permission IN ('edit', 'owner')");
    expect(restore.values).toContain(CHANGE);
  });

  it('search branch returns [] without a transactions query when nothing matches', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured, { searchRows: [] }).loadHistory(
      PG_USER,
      BUDGET,
      { searchText: 'nothing' },
    );
    expect(entries).toEqual([]);
    expect(captured.some((c) => /FROM transactions t/.test(c.query))).toBe(
      false,
    );
  });
});

describe('HistoryRepository parent-scoped and range reads (renamed schema)', () => {
  it('findByFlowId filters on history.flow_id and emits flowId', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured).findByFlowId(
      PG_USER,
      FLOW,
      BUDGET,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].flowId).toBe(FLOW);
    const q = captured.find((c) => /FROM history h/.test(c.query))!;
    expect(q.query).toContain('WHERE h.flow_id =');
    expect(q.query).toContain('budget_access');
  });

  it('getResolvedForDateRange selects h.flow_id as "flowId" with the public-access RLS', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured).getResolvedForDateRange(
      PG_USER,
      BUDGET,
      new Date('2026-06-01'),
      new Date('2026-07-01'),
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].flowId).toBe(FLOW);
    const q = captured.find((c) => /FROM history h/.test(c.query))!;
    expect(q.query).toContain('h.flow_id as "flowId"');
    expect(q.query).toContain('public_budget_users');
  });

  it('getResolvedForYear selects h.flow_id as "flowId"', async () => {
    const captured: Captured[] = [];
    const entries = await makeRepo(captured).getResolvedForYear(
      PG_USER,
      BUDGET,
      2026,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0].flowId).toBe(FLOW);
    const q = captured.find((c) => /FROM history h/.test(c.query))!;
    expect(q.query).toContain('h.flow_id as "flowId"');
  });

  it('findById reads through the flow_event_changes join and emits flowId', async () => {
    const captured: Captured[] = [];
    const entry = await makeRepo(captured).findById(PG_USER, BUDGET, HIST);
    expect(entry).not.toBeNull();
    expect(entry!.flowId).toBe(FLOW);
    const q = captured.find((c) =>
      /LEFT JOIN flow_event_changes c/.test(c.query),
    )!;
    expect(q.query).toContain('h.flow_id as "flowId"');
  });

  it('getHistoryCount and getHistoryDateRange issue budget-scoped reads', async () => {
    const captured: Captured[] = [];
    const repo = makeRepo(captured);
    await repo.getHistoryCount(PG_USER, BUDGET);
    await repo.getHistoryDateRange(PG_USER, BUDGET);
    const qs = captured.filter((c) => /FROM history h/.test(c.query));
    expect(qs.length).toBeGreaterThanOrEqual(2);
    for (const q of qs) expect(q.query).toContain('budget_access');
  });
});

describe('generateScheduleHash reads timing through the flows RLS joins', () => {
  it('hashes the schedule timing pulled via JOIN flows', async () => {
    const captured: Captured[] = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = Array.isArray(strings) ? strings.join(' ') : String(strings);
      captured.push({ query: q, values });
      if (/SELECT\s+s\.is_repeating/.test(q))
        return Promise.resolve([
          {
            is_repeating: true,
            is_weekly: false,
            interval_every: 1,
            one_time_date: null,
            start_date: NOW,
            end_date: null,
            has_end: false,
          },
        ]);
      if (/SELECT smd\.day_of_month/.test(q))
        return Promise.resolve([{ day_of_month: 1 }]);
      if (/SELECT sw\.day_of_week/.test(q)) return Promise.resolve([]);
      return Promise.resolve([]);
    };
    const repo = createHistoryRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
    }) as unknown as {
      generateScheduleHash: (s: string, b: string) => Promise<string>;
    };

    const hash = await repo.generateScheduleHash(SCH, BUDGET);
    expect(hash).not.toBe('');
    const joins = captured.filter((c) =>
      /JOIN flows i ON s\.flow_id = i\.id/.test(c.query),
    );
    expect(joins.length).toBeGreaterThanOrEqual(3);
  });
});
