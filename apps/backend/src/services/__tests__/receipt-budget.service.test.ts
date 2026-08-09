/**
 * Unit tests for the budget-structure fetch's row mapping: DB rows
 * (categories, flows LEFT JOIN schedules) -> the sync engine's
 * `ExistingStructure` input. The fetch takes `sql` as a parameter, so a
 * canned tagged-template fake exercises the REAL mapping code with realistic
 * rows (string numerics from the driver, null schedule columns from the LEFT
 * JOIN) and no module mocking. RLS itself is proven against real rows in
 * `integration-tests/receipt-sync-job.test.ts` (a stranger's status read
 * sees nothing).
 */

import { describe, test, expect } from 'bun:test';
import type postgres from 'postgres';

// db/config throws at import time without a DATABASE_URL; the canned `sql`
// below means no connection is ever opened.
process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
const { fetchBudgetStructure } = await import('../receipt-budget.service');

const USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

/** Tagged-template fake: routes each query to canned rows by its FROM table. */
function fakeSql(rowsByTable: Record<string, unknown[]>): postgres.Sql {
  const fake = (strings: TemplateStringsArray): Promise<unknown[]> => {
    const text = strings.join(' ');
    for (const [table, rows] of Object.entries(rowsByTable)) {
      if (text.includes(`FROM ${table}`)) return Promise.resolve(rows);
    }
    return Promise.resolve([]);
  };
  return fake as unknown as postgres.Sql;
}

describe('fetchBudgetStructure', () => {
  test('groups LEFT-JOINed schedule rows under their flows', async () => {
    const sql = fakeSql({
      categories: [
        { id: 'c1', name: 'Dairy & eggs', type: 'E' },
        { id: 'c2', name: 'Paycheck', type: 'I' },
      ],
      flows: [
        // Two schedules on one flow arrive as two rows.
        {
          flow_id: 'f1',
          flow_name: 'Dairy & eggs',
          category_id: 'c1',
          schedule_id: 's1',
          amount: '5000', // drivers may return numerics as strings
          is_repeating: true,
          is_weekly: false,
          interval_every: null,
          monthly_dates_count: '0', // COUNT(*) is a bigint -> string
        },
        {
          // A quarterly twice-a-month row: cadence columns must map through.
          flow_id: 'f1',
          flow_name: 'Dairy & eggs',
          category_id: 'c1',
          schedule_id: 's2',
          amount: 1500,
          is_repeating: true,
          is_weekly: true,
          interval_every: '3',
          monthly_dates_count: 2,
        },
        // A flow with no schedules: LEFT JOIN yields null schedule columns.
        {
          flow_id: 'f2',
          flow_name: 'Paycheck',
          category_id: 'c2',
          schedule_id: null,
          amount: null,
          is_repeating: null,
          is_weekly: null,
          interval_every: null,
          monthly_dates_count: null,
        },
      ],
    });
    const structure = await fetchBudgetStructure(USER, BUDGET, sql);
    expect(structure.categories).toEqual([
      { id: 'c1', nm: 'Dairy & eggs', typ: 'E' },
      { id: 'c2', nm: 'Paycheck', typ: 'I' },
    ]);
    expect(structure.flows).toEqual([
      {
        id: 'f1',
        nm: 'Dairy & eggs',
        catId: 'c1',
        schedules: [
          {
            id: 's1',
            amt: 5000,
            repeating: true,
            weekly: false,
            intervalEvery: null,
            monthlyDatesCount: 0,
          },
          {
            id: 's2',
            amt: 1500,
            repeating: true,
            weekly: true,
            intervalEvery: 3,
            monthlyDatesCount: 2,
          },
        ],
      },
      { id: 'f2', nm: 'Paycheck', catId: 'c2', schedules: [] },
    ]);
  });

  test('returns empty structure when the queries match nothing', async () => {
    const structure = await fetchBudgetStructure(USER, BUDGET, fakeSql({}));
    expect(structure).toEqual({ categories: [], flows: [] });
  });
});
