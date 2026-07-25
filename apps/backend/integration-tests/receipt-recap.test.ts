/**
 * Receipt recap engine integration tests (receipt Plan 2, Phase 2.0c).
 *
 * Repo-direct against my_eb_app_test: seeds real receipts + line items, then
 * asserts the RLS-scoped service builds the right Year/Month recap. Covers the
 * B-3 hard rule (needs-review / held / failed receipts never feed a recap),
 * the period scoping, premium-vs-free gating, and RLS denial for a stranger.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-recap.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { buildReceiptRecap } from '../src/services/receipt-reports.service';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let userId: string;
let strangerId: string;
let budgetId: string;

beforeAll(async () => {
  userId = randomUUID();
  strangerId = randomUUID();
  for (const id of [userId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${FIREBASE_UID(id)}, ${`recap-${id}@example.com`})
    `;
  }
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Recap Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`recap-${userId}@example.com`}, 'owner', NOW())
  `;
  // strangerId deliberately has NO budget_access row.

  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  const seed = async (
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

  // Pre-period (2024) milk for the mover baseline. TWO purchases: the
  // rebuilt movers require >= 2 conforming purchases in BOTH windows.
  for (const [i, dt] of ['2024-11-10', '2024-12-10'].entries()) {
    await seed(
      {
        pst: 'C',
        mer: 'Kroger',
        merN: 'KROGER',
        dt,
        tot: 260,
        fp: `fp0${i}-${RUN_ID}`,
      },
      [
        {
          line: 1,
          raw: 'MILK',
          nm: 'Milk',
          prod: 'milk',
          unitPrice: 260,
          tot: 260,
        },
      ],
    );
  }
  // R1 Kroger Jan 2025: milk 300, eggs 250
  await seed(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-01-10',
      tot: 550,
      fp: `fp1-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 300,
        tot: 300,
      },
      {
        line: 2,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        unitPrice: 250,
        tot: 250,
      },
    ],
  );
  // R2 Kroger Mar 2025: milk 340
  await seed(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-03-10',
      tot: 340,
      fp: `fp2-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 340,
        tot: 340,
      },
    ],
  );
  // R3 Walmart Jun 2025: milk 280, eggs 240
  await seed(
    {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2025-06-10',
      tot: 520,
      fp: `fp3-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 280,
        tot: 280,
      },
      {
        line: 2,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        unitPrice: 240,
        tot: 240,
      },
    ],
  );
  // R4 needs-review, R5 held, R6 failed - all in 2025, all MUST be excluded.
  await seed(
    {
      pst: 'C',
      review: true,
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-04-10',
      tot: 900,
      fp: `fp4-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 900,
        tot: 900,
      },
    ],
  );
  await seed(
    {
      pst: 'H',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-05-10',
      fp: `fp5-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 10,
        tot: 10,
      },
    ],
  );
  await seed(
    {
      pst: 'F',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-06-20',
      fp: `fp6-${RUN_ID}`,
    },
    [{ line: 1, raw: 'MILK', nm: 'Milk', prod: 'milk', unitPrice: 5, tot: 5 }],
  );
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${strangerId})`;
});

describe('buildReceiptRecap - year (premium)', () => {
  test('counts only eligible receipts; needs-review/held/failed are excluded', async () => {
    const r = await buildReceiptRecap(
      userId,
      budgetId,
      'year',
      '2025',
      'premium',
    );
    expect(r.state).toBe('ready');
    expect(r.receiptsScanned).toBe(3); // R1, R2, R3 (R4/R5/R6 excluded)
    // milk spend = 300 + 340 + 280 = 920 (not the 900/10/5 ineligible rows)
    const milk = r.topProducts!.find((p) => p.prod === 'milk')!;
    expect(milk.total).toBe(920);
    expect(milk.count).toBe(3);
  });

  test('rich stats are populated', async () => {
    const r = await buildReceiptRecap(
      userId,
      budgetId,
      'year',
      '2025',
      'premium',
    );
    expect(r.topStore).not.toBeNull();
    // milk moved from the 2024 baseline (260) into 2025 (median 300):
    // both windows have >= 2 conforming (package-basis) purchases.
    expect(r.movers!.some((m) => m.prod === 'milk')).toBe(true);
    // Only ONE product qualifies for the trend, below the product floor, so
    // the year price trend is suppressed rather than shipped from one item.
    expect(r.priceTrendPct).toBeNull();
  });
});

// Plan 2 decision 10: recaps are FREE (the shareable viral artifact); a free
// recap carries the full rich payload, identical to premium bar the tier.
describe('buildReceiptRecap - free gets the full recap', () => {
  test('free recap reports tier free but keeps every rich stat', async () => {
    const r = await buildReceiptRecap(userId, budgetId, 'year', '2025', 'free');
    expect(r.tier).toBe('free');
    expect(r.receiptsScanned).toBe(3);
    expect(r.topProducts).not.toBeNull();
    expect(r.movers).not.toBeNull();
    expect(r.delights).not.toBeNull();
  });
});

describe('buildReceiptRecap - month scoping', () => {
  test('a single eligible receipt in the month degrades to sparse', async () => {
    // June 2025: only R3 is eligible (R6 failed is excluded), so 1 < min -> sparse.
    const r = await buildReceiptRecap(
      userId,
      budgetId,
      'month',
      '2025-06',
      'premium',
    );
    expect(r.receiptsScanned).toBe(1);
    expect(r.state).toBe('sparse');
    expect(r.priceTrendPct).toBeNull(); // month recap
  });

  test('a month with no eligible receipts is empty', async () => {
    const r = await buildReceiptRecap(
      userId,
      budgetId,
      'month',
      '2025-02',
      'premium',
    );
    expect(r.state).toBe('empty');
    expect(r.receiptsScanned).toBe(0);
  });
});

describe('buildReceiptRecap - RLS denial', () => {
  test('a stranger with no budget_access sees an empty recap', async () => {
    const r = await buildReceiptRecap(
      strangerId,
      budgetId,
      'year',
      '2025',
      'premium',
    );
    expect(r.state).toBe('empty');
    expect(r.receiptsScanned).toBe(0);
    expect(r.topProducts).toBeNull(); // premium tier, but no eligible facts
  });
});
