/**
 * Receipt report engine integration tests (reports rebuild).
 *
 * Repo-direct against my_eb_app_test: seeds real receipts + line items, then
 * asserts the RLS-scoped service builds the right reports. Covers the B-3
 * hard rule (needs-review / held / failed receipts never feed a report), the
 * NEW exclusions (refund/adjustment receipts and pending duplicates are not
 * purchases), basis-aware pricing end to end, currency scoping, RLS denial
 * for a stranger, and the recap plumbing.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-reports.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  buildOverviewReport,
  buildSpendingReport,
  buildPricesReport,
  buildPriceDetailReport,
  buildStoresReport,
  buildReceiptRecap,
} from '../src/services/receipt-reports.service';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
/** Deterministic "today" for window math: after every seeded date. */
const NOW = '2026-07-01';

let userId: string;
let strangerId: string;
let budgetId: string;

beforeAll(async () => {
  userId = randomUUID();
  strangerId = randomUUID();
  for (const id of [userId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${FIREBASE_UID(id)}, ${`reports-${id}@example.com`})
    `;
  }
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Reports Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`reports-${userId}@example.com`}, 'owner', NOW())
  `;
  // strangerId deliberately has NO budget_access row.

  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  const seedReceipt = async (
    data: Parameters<typeof repo.create>[2],
    lines: Parameters<typeof repo.insertLineItems>[3],
  ) => {
    const r = await repo.create(userId, budgetId, {
      createdBy: userId,
      ...data,
    });
    if (lines.length)
      await repo.insertLineItems(userId, budgetId, r!.id, lines);
    return r!;
  };

  // R1 Kroger Jan: 1 gal milk $3.00 + a dozen eggs $2.50, paid $6.00 total.
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-01-10',
      tot: 600,
      fp: `fp1-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 300,
      },
      {
        line: 2,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        qty: 12,
        unit: 'ct',
        tot: 250,
      },
    ],
  );
  // R2 Kroger Mar: TWO gallons for $6.80 = $3.40/gal (the old engine read
  // this as a $6.80 "price", doubling the series).
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-03-10',
      tot: 680,
      fp: `fp2-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK 2GAL',
        nm: 'Milk',
        prod: 'milk',
        qty: 2,
        unit: 'gal',
        tot: 680,
      },
    ],
  );
  // R3 Walmart Feb: milk $2.80/gal (best), eggs $2.40.
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-02-10',
      tot: 520,
      fp: `fp3-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 280,
      },
      {
        line: 2,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        qty: 12,
        unit: 'ct',
        tot: 240,
      },
    ],
  );
  // R4 Walmart Apr: milk $2.90/gal so Walmart has 2 purchases (a reliable
  // store for the Stores report floor).
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-04-10',
      tot: 290,
      fp: `fp4-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 290,
      },
    ],
  );

  // R5 needs-review at $9.00 -> B-3 excluded.
  await seedReceipt(
    {
      pst: 'C',
      review: true,
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-04-20',
      tot: 900,
      fp: `fp5-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 900,
      },
    ],
  );
  // R6 held + R7 failed: 10c/5c milk would be the "best price" if leaked.
  await seedReceipt(
    {
      pst: 'H',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-05-10',
      fp: `fp6-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 10,
      },
    ],
  );
  await seedReceipt(
    {
      pst: 'F',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-06-10',
      fp: `fp7-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 5,
      },
    ],
  );

  // R8: a $2.00/gal REFUND for R1 (adjusts_receipt_id set). The old engine
  // counted this as a purchase (and as the best price ever).
  const original = await sql<{ id: string }[]>`
    SELECT id FROM receipts WHERE budget_id = ${budgetId}::uuid
      AND fingerprint = ${`fp1-${RUN_ID}`}
  `;
  const refund = await seedReceipt(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-04-25',
      tot: 200,
      fp: `fp8-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK REFUND',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 200,
      },
    ],
  );
  await sql`
    UPDATE receipts SET adjusts_receipt_id = ${original[0].id}::uuid
    WHERE id = ${refund.id}::uuid
  `;

  // R9: a pending-triage duplicate of R3 at a nonsense price.
  const dup = await seedReceipt(
    {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2026-02-10',
      tot: 100,
      fp: `fp9-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 100,
      },
    ],
  );
  const r3 = await sql<{ id: string }[]>`
    SELECT id FROM receipts WHERE budget_id = ${budgetId}::uuid
      AND fingerprint = ${`fp3-${RUN_ID}`}
  `;
  await sql`
    UPDATE receipts SET duplicate_of_receipt_id = ${r3[0].id}::uuid
    WHERE id = ${dup.id}::uuid
  `;

  // R10: a EUR receipt; sums must scope to the dominant currency (USD).
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Aldi',
      merN: 'ALDI',
      dt: '2026-03-15',
      tot: 5000,
      cur: 'EUR',
      fp: `fp10-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 5000,
      },
    ],
  );
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}::uuid`;
  await sql`DELETE FROM users WHERE id IN (${userId}::uuid, ${strangerId}::uuid)`;
});

describe('spending report', () => {
  test('months carry paid totals; excluded receipts never count', async () => {
    const report = await buildSpendingReport(userId, budgetId, sql);
    expect(report.cur).toBe('USD');
    // Eligible USD receipts: R1 600 (Jan), R3 520 (Feb), R2 680 (Mar),
    // R4 290 (Apr). Review/held/failed/refund/duplicate/EUR all excluded.
    expect(report.months.map((m) => [m.month, m.totalCents])).toEqual([
      ['2026-01', 600],
      ['2026-02', 520],
      ['2026-03', 680],
      ['2026-04', 290],
    ]);
    const total = report.months.reduce((s, m) => s + m.totalCents, 0);
    expect(total).toBe(2090);
    // Departments allocate exactly the paid totals.
    const deptTotal = report.departments.reduce((s, d) => s + d.totalCents, 0);
    expect(deptTotal).toBe(2090);
    expect(report.departments[0].key).toBe('dairy-eggs');
  });
});

describe('prices report', () => {
  test('rates are per gallon regardless of package size; refund never the best', async () => {
    const report = await buildPricesReport(userId, budgetId, sql);
    const milk = report.products.find((p) => p.prod === 'milk')!;
    expect(milk.basis.displayUnit).toBe('gal');
    expect(milk.purchases).toBe(4); // R1, R2 (2-gal), R3, R4
    // Best = Walmart $2.80/gal on Feb 10; NOT the $2.00 refund, NOT the
    // $1.00 duplicate, NOT the 5c failed parse.
    expect(milk.best).toBeCloseTo(280, 0);
    expect(milk.bestStore).toBe('Walmart');
    // The 2-gal receipt reads as $3.40/gal, not $6.80.
    expect(milk.latest).toBeCloseTo(290, 0); // Apr 10 purchase
  });

  test('price detail returns chronological points and null for unknown products', async () => {
    const detail = await buildPriceDetailReport(
      userId,
      budgetId,
      'milk',
      null,
      sql,
    );
    expect(detail).not.toBeNull();
    expect(detail!.points.map((p) => p.date)).toEqual([
      '2026-01-10',
      '2026-02-10',
      '2026-03-10',
      '2026-04-10',
    ]);
    expect(detail!.points[2].rate).toBeCloseTo(340, 0);
    expect(detail!.community).toBeNull(); // not sharing
    // Product basis: the four eligible milk receipts (R1 to R4) and their
    // dates; the refund, duplicate, review, held, failed and EUR receipts
    // are not evidence.
    expect(detail!.window).toEqual({
      receipts: 4,
      firstDate: '2026-01-10',
      lastDate: '2026-04-10',
    });

    const none = await buildPriceDetailReport(
      userId,
      budgetId,
      'caviar',
      null,
      sql,
    );
    expect(none).toBeNull();
  });

  test("a product's basis window is its own receipts, smaller than the overview's (D-123)", async () => {
    // Eggs are on R1 (Kroger, Jan 10) and R3 (Walmart, Feb 10) only.
    const eggs = await buildPriceDetailReport(
      userId,
      budgetId,
      'eggs',
      null,
      sql,
    );
    expect(eggs).not.toBeNull();
    expect(eggs!.window).toEqual({
      receipts: 2,
      firstDate: '2026-01-10',
      lastDate: '2026-02-10',
    });
    expect(eggs!.points).toHaveLength(2);
    expect(eggs!.stores.map((s) => s.store).sort()).toEqual([
      'Kroger',
      'Walmart',
    ]);

    const overview = await buildOverviewReport(userId, budgetId, sql, NOW);
    const list = await buildPricesReport(userId, budgetId, sql);
    expect(list.window).toEqual(overview.window);
    expect(overview.window.receipts).toBe(4);
    expect(eggs!.window.receipts).toBeLessThan(overview.window.receipts);
  });
});

describe('stores report', () => {
  test('compares reliable stores on the same basis with community off', async () => {
    const report = await buildStoresReport(userId, budgetId, sql, NOW);
    expect(report.communityStatus).toBe('off');
    const milk = report.rows.find((r) => r.prod === 'milk')!;
    const walmart = milk.byStore.find((s) => s.store === 'Walmart')!;
    expect(walmart.purchases).toBe(2);
    expect(walmart.median).toBeCloseTo(285, 0);
    expect(milk.best!.source).toBe('Walmart');
    expect(milk.potentialCentsPerYear).toBeGreaterThan(0);
    expect(report.summary.state).toBe('ready');
  });
});

describe('overview report', () => {
  test('window and months reflect eligible receipts only', async () => {
    const overview = await buildOverviewReport(userId, budgetId, sql, NOW);
    expect(overview.window.receipts).toBe(4);
    expect(overview.months).toHaveLength(4);
    expect(overview.thisMonth.month).toBe('2026-07');
    expect(overview.thisMonth.receipts).toBe(0);
    expect(overview.thisMonth.deltaPct).toBeNull(); // no receipts this month
  });
});

describe('recap', () => {
  test('a year recap counts paid totals for the period', async () => {
    const recap = await buildReceiptRecap(
      userId,
      budgetId,
      'year',
      '2026',
      'free',
      sql,
    );
    expect(recap.state).toBe('ready');
    expect(recap.receiptsScanned).toBe(4);
    expect(recap.totalSpend).toBe(2090);
    expect(recap.topStore!.store).toBe('Kroger');
  });
});

describe('cross-report consistency', () => {
  // The same facts feed three code paths (Overview, Spending, the Recap).
  // A user comparing reports must NEVER see two different numbers for the
  // same period, so this pins them against each other AND against an
  // independent hand-summed expectation of the eligible seeds.
  const EXPECTED_MONTHS = new Map([
    ['2026-01', { cents: 600, receipts: 1 }],
    ['2026-02', { cents: 520, receipts: 1 }],
    ['2026-03', { cents: 680, receipts: 1 }],
    ['2026-04', { cents: 290, receipts: 1 }],
  ]);
  const YEAR_TOTAL = 600 + 520 + 680 + 290;

  test('Spending matches the hand-summed seeds and conserves every allocation', async () => {
    const spending = await buildSpendingReport(userId, budgetId, sql);
    expect(spending.months.map((m) => m.month).sort()).toEqual(
      [...EXPECTED_MONTHS.keys()].sort(),
    );
    for (const m of spending.months) {
      const expected = EXPECTED_MONTHS.get(m.month)!;
      expect(m.totalCents).toBe(expected.cents);
      expect(m.receipts).toBe(expected.receipts);
      // Department and store splits each sum EXACTLY to the paid total.
      expect(Object.values(m.byDepartment).reduce((s, v) => s + v, 0)).toBe(
        expected.cents,
      );
      expect(Object.values(m.byStore).reduce((s, v) => s + v, 0)).toBe(
        expected.cents,
      );
    }
    // The legend totals conserve the grand total too.
    expect(spending.departments.reduce((s, d) => s + d.totalCents, 0)).toBe(
      YEAR_TOTAL,
    );
    expect(spending.stores.reduce((s, d) => s + d.totalCents, 0)).toBe(
      YEAR_TOTAL,
    );
  });

  test('Overview agrees with Spending for the same months, to the cent', async () => {
    // A NOW inside April makes April the "this month" tile.
    const overview = await buildOverviewReport(
      userId,
      budgetId,
      sql,
      '2026-04-15',
    );
    const spending = await buildSpendingReport(userId, budgetId, sql);
    expect(overview.thisMonth.month).toBe('2026-04');
    expect(overview.thisMonth.totalCents).toBe(
      spending.months.find((m) => m.month === '2026-04')!.totalCents,
    );
    expect(overview.thisMonth.receipts).toBe(1);
    // Overview's 12-month bar series is the same numbers Spending draws.
    for (const m of overview.months) {
      expect(m.totalCents).toBe(
        spending.months.find((x) => x.month === m.month)?.totalCents ?? 0,
      );
    }
  });

  test('the Recap agrees with both, per month and for the year', async () => {
    const spending = await buildSpendingReport(userId, budgetId, sql);
    for (const [month, expected] of EXPECTED_MONTHS) {
      const recap = await buildReceiptRecap(
        userId,
        budgetId,
        'month',
        month,
        'free',
        sql,
      );
      expect(recap.totalSpend).toBe(expected.cents);
      expect(recap.receiptsScanned).toBe(expected.receipts);
      expect(recap.totalSpend).toBe(
        spending.months.find((m) => m.month === month)!.totalCents,
      );
    }
    const year = await buildReceiptRecap(
      userId,
      budgetId,
      'year',
      '2026',
      'free',
      sql,
    );
    expect(year.totalSpend).toBe(YEAR_TOTAL);
    expect(year.totalSpend).toBe(
      spending.months.reduce((s, m) => s + m.totalCents, 0),
    );
    expect(year.receiptsScanned).toBe(4);
  });
});

describe('RLS', () => {
  test('a stranger gets empty reports, never data', async () => {
    const spending = await buildSpendingReport(strangerId, budgetId, sql);
    expect(spending.months).toEqual([]);
    const overview = await buildOverviewReport(strangerId, budgetId, sql, NOW);
    expect(overview.window.receipts).toBe(0);
    const detail = await buildPriceDetailReport(
      strangerId,
      budgetId,
      'milk',
      null,
      sql,
    );
    expect(detail).toBeNull();
  });
});
