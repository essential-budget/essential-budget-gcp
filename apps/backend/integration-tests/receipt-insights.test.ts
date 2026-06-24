/**
 * Receipt insight engine integration tests (receipt Plan 2, Phase 2.0a).
 *
 * Repo-direct against my_eb_app_test: seeds real receipts + line items, then
 * asserts the RLS-scoped service builds the right dashboard. Covers the B-3
 * hard rule (needs-review / held / failed receipts never feed an insight),
 * premium gating, the product-detail page, and RLS denial for a stranger.
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-insights.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  buildReceiptInsights,
  buildReceiptProductDetail,
} from '../src/services/receipt-insights.service';

const RUN_ID = randomUUID().slice(0, 8);
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let userId: string;
let strangerId: string;
let budgetId: string;
let budgetId2: string; // isolated budget for the corrected/effPrice/currency cases

beforeAll(async () => {
  userId = randomUUID();
  strangerId = randomUUID();
  for (const id of [userId, strangerId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${FIREBASE_UID(id)}, ${`insights-${id}@example.com`})
    `;
  }
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Insights Test', 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`insights-${userId}@example.com`}, 'owner', NOW())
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

  // R1 Kroger Jan: milk 300, eggs 250
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-01-10',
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
  // R2 Kroger Mar: milk 340
  await seedReceipt(
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-03-10',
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
  // R3 Walmart Feb: milk 280 (the best price), eggs 240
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
  // R4 needs-review Apr: milk 900 -> MUST be excluded (B-3)
  await seedReceipt(
    {
      pst: 'C',
      review: true,
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-04-10',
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
  // R5 held May + R6 failed Jun: line items present but the row never completed,
  // so the parse_status filter must drop both. The 5c failed milk would become
  // the "best" and "latest" price if it leaked in.
  await seedReceipt(
    {
      pst: 'H',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-05-10',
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
  await seedReceipt(
    {
      pst: 'F',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2026-06-10',
      fp: `fp6-${RUN_ID}`,
    },
    [{ line: 1, raw: 'MILK', nm: 'Milk', prod: 'milk', unitPrice: 5, tot: 5 }],
  );

  // Second, isolated budget (EUR) for the corrected/effPrice/currency cases.
  budgetId2 = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES (${budgetId2}, 'Insights EUR', 'EUR')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId2}, ${userId}, ${`insights-${userId}@example.com`}, 'owner', NOW())
  `;
  const seed2 = async (
    data: Parameters<typeof repo.create>[2],
    lines: Parameters<typeof repo.insertLineItems>[3],
  ) => {
    const r = await repo.create(userId, budgetId2, {
      createdBy: userId,
      ...data,
    });
    if (lines.length)
      await repo.insertLineItems(userId, budgetId2, r!.id, lines);
    return r!;
  };
  // user_corrected milk MUST still count for personal insights (only shared
  // community rollups exclude corrected data).
  await seed2(
    {
      pst: 'C',
      corrected: true,
      mer: 'Aldi',
      merN: 'ALDI',
      dt: '2026-01-10',
      tot: 500,
      cur: 'EUR',
      fp: `e1-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 500,
        tot: 500,
      },
    ],
  );
  await seed2(
    {
      pst: 'C',
      mer: 'Aldi',
      merN: 'ALDI',
      dt: '2026-02-10',
      tot: 300,
      cur: 'EUR',
      fp: `e2-${RUN_ID}`,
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
    ],
  );
  // A line with quantity but no unit price exercises the total/qty fallback
  // (effective unit price = 200 / 2 = 100).
  await seed2(
    {
      pst: 'C',
      mer: 'Aldi',
      merN: 'ALDI',
      dt: '2026-01-10',
      tot: 200,
      cur: 'EUR',
      fp: `e3-${RUN_ID}`,
    },
    [{ line: 1, raw: 'RICE 2KG', nm: 'Rice', prod: 'rice', qty: 2, tot: 200 }],
  );
  // A receipt with no merchant (allowed: the 'C' constraint needs only date,
  // total, fingerprint) exercises the "Unknown store" display fallback.
  await seed2(
    { pst: 'C', dt: '2026-03-10', tot: 150, cur: 'EUR', fp: `e4-${RUN_ID}` },
    [
      {
        line: 1,
        raw: 'SALT',
        nm: 'Salt',
        prod: 'saltx',
        unitPrice: 150,
        tot: 150,
      },
    ],
  );
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${budgetId2})`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${strangerId})`;
});

describe('buildReceiptInsights (premium)', () => {
  test('hero is ready and the premium cards are populated', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'premium');
    expect(d.tier).toBe('premium');
    expect(d.hasReceipts).toBe(true);
    expect(d.inflation.state).toBe('ready');
    expect(d.priceWatch).not.toBeNull();
    expect(d.topProducts).not.toBeNull();
  });

  test('needs-review, held, and failed receipts never feed Price Watch', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'premium');
    const milk = d.priceWatch!.find((p) => p.prod === 'milk')!;
    expect(milk.count).toBe(3); // R4/R5/R6 excluded
    expect(milk.best).toBe(280); // not the 5c failed row
    expect(milk.bestStore).toBe('Walmart');
    expect(milk.current).toBe(340); // latest eligible month is March, not Jun
    expect(milk.pct).toBe(13.3); // 300 -> 340
  });

  test('store showdown compares the common basket head-to-head', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'premium');
    const s = d.storeShowdown!;
    expect(s.state).toBe('ready');
    expect(s.comparedCount).toBe(2); // milk + eggs at both stores
    expect(s.cheapest).toBe('Walmart');
    expect(s.mostShopped).toBe('Kroger');
    expect(s.savedPerBasket).toBe(50); // 570 - 520
  });

  test('savings sums below-median purchases only', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'premium');
    expect(d.savings!.total).toBe(25); // milk 20 + eggs 5
    expect(d.savings!.count).toBe(2);
  });

  test('top products rank by spend', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'premium');
    expect(d.topProducts![0].prod).toBe('milk'); // 920 > 490
    expect(d.topProducts![0].total).toBe(920);
  });
});

// Plan 2 decision 10: personal analytics are FREE - a free viewer gets the
// full card set, identical to premium; only the reported tier differs.
describe('buildReceiptInsights (free) - analytics are free', () => {
  test('hero is real and every card is populated for free', async () => {
    const d = await buildReceiptInsights(userId, budgetId, 'free');
    expect(d.tier).toBe('free');
    expect(d.inflation.state).toBe('ready');
    expect(d.priceWatch).not.toBeNull();
    expect(d.shrinkflation).not.toBeNull();
    expect(d.storeShowdown).not.toBeNull();
    expect(d.savings).not.toBeNull();
    expect(d.topProducts).not.toBeNull();
  });

  test('free and premium dashboards match except for the reported tier', async () => {
    const free = await buildReceiptInsights(userId, budgetId, 'free');
    const premium = await buildReceiptInsights(userId, budgetId, 'premium');
    expect({ ...premium, tier: 'free' }).toEqual(free);
  });

  test('the product detail endpoint serves free viewers (was premium-gated)', async () => {
    const detail = await buildReceiptProductDetail(userId, budgetId, 'milk');
    expect(detail).not.toBeNull();
  });
});

describe('product detail', () => {
  test('aggregates one product across stores, excluding ineligible rows', async () => {
    const detail = await buildReceiptProductDetail(userId, budgetId, 'milk');
    expect(detail).not.toBeNull();
    expect(detail!.count).toBe(3);
    expect(detail!.latest).toBe(340);
    expect(detail!.best).toBe(280);
    expect(detail!.bestStore).toBe('Walmart');
    expect(detail!.points).toHaveLength(3);
    expect(detail!.stores.map((s) => s.store).sort()).toEqual([
      'Kroger',
      'Walmart',
    ]);
  });

  test('unknown product yields null', async () => {
    const detail = await buildReceiptProductDetail(
      userId,
      budgetId,
      'no-such-product',
    );
    expect(detail).toBeNull();
  });
});

describe('RLS denial', () => {
  test('a stranger with no budget_access sees nothing', async () => {
    const d = await buildReceiptInsights(strangerId, budgetId, 'premium');
    expect(d.hasReceipts).toBe(false);
    expect(d.inflation.state).toBe('empty');
    expect(d.priceWatch).toEqual([]); // premium, but no eligible facts
  });

  test('a stranger cannot read product detail', async () => {
    const detail = await buildReceiptProductDetail(
      strangerId,
      budgetId,
      'milk',
    );
    expect(detail).toBeNull();
  });
});

describe('corrected data, price fallback, and currency', () => {
  test('user-corrected receipts still count for personal insights', async () => {
    const d = await buildReceiptInsights(userId, budgetId2, 'premium');
    const milk = d.priceWatch!.find((p) => p.prod === 'milk')!;
    expect(milk.count).toBe(2); // the corrected receipt is included
  });

  test('effective unit price falls back to total / quantity', async () => {
    const detail = await buildReceiptProductDetail(userId, budgetId2, 'rice');
    expect(detail).not.toBeNull();
    expect(detail!.latest).toBe(100); // 200 / 2
  });

  test('the dashboard reports the budget currency', async () => {
    const d = await buildReceiptInsights(userId, budgetId2, 'premium');
    expect(d.cur).toBe('EUR');
  });

  test('a receipt with no merchant shows as "Unknown store"', async () => {
    const detail = await buildReceiptProductDetail(userId, budgetId2, 'saltx');
    expect(detail!.stores[0].store).toBe('Unknown store');
  });
});

describe('row cap (MAX_FACT_ROWS)', () => {
  test('keeps the newest facts, newest first, when the limit is hit', async () => {
    // budgetId has 3 eligible milk purchases (Jan/Feb/Mar). Capping the fetch
    // at 2 keeps the two newest (Mar 340, Feb 280); the oldest (Jan) is dropped.
    const capped = await buildReceiptProductDetail(
      userId,
      budgetId,
      'milk',
      undefined,
      2,
    );
    expect(capped!.count).toBe(2);
    expect(capped!.latest).toBe(340); // March, the newest
    expect(capped!.points.map((p) => p.date)).toEqual([
      '2026-02-10',
      '2026-03-10',
    ]);

    // Without the cap, all three are present.
    const full = await buildReceiptProductDetail(userId, budgetId, 'milk');
    expect(full!.count).toBe(3);
  });
});
