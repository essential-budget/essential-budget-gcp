/**
 * Receipt push integration tests (receipt Plan 2, 2.0c, decision 5).
 *
 * Repo-direct against my_eb_app_test. Covers the lowest-price-seen detection
 * (a new low creates a notification; a non-low does not; the ~2/month cadence
 * cap), and the Year in Receipts announcement job (announces users with eligible
 * receipts in the just-ended year, idempotent on re-run, opt-out and
 * no-receipts users skipped).
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-push.test.ts
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createNotificationRepository } from '../src/repositories/notification.repository';
import { detectAndNotifyReceiptLow } from '../src/services/receipt-price-watch.service';
import { runReceiptRecapAnnounceJob } from '../src/jobs/receipt-recap-announce.job';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8); // short: fingerprint is varchar(32)

let userId: string;
let optOutUserId: string;
let noReceiptUserId: string;
let budgetId: string;
let optOutBudgetId: string;

async function seedReceipt(
  repo: ReturnType<typeof createReceiptRepository>,
  uid: string,
  bId: string,
  data: Parameters<typeof repo.create>[2],
  lines: Parameters<typeof repo.insertLineItems>[3],
): Promise<string> {
  const r = await repo.create(uid, bId, { createdBy: uid, ...data });
  if (lines.length) await repo.insertLineItems(uid, bId, r!.id, lines);
  return r!.id;
}

async function clearNotifications(uid: string) {
  await sql`DELETE FROM notifications WHERE user_id = ${uid}`;
}

async function notificationsOf(uid: string, type: string) {
  return sql<Array<{ data: Record<string, unknown> }>>`
    SELECT data FROM notifications WHERE user_id = ${uid} AND type = ${type}
  `;
}

beforeAll(async () => {
  userId = randomUUID();
  optOutUserId = randomUUID();
  noReceiptUserId = randomUUID();
  for (const id of [userId, optOutUserId, noReceiptUserId]) {
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${id}, ${FIREBASE_UID(id)}, ${`push-${id}@example.com`})
    `;
  }

  budgetId = randomUUID();
  optOutBudgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Push Test', 'USD')`;
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${optOutBudgetId}, 'Opt Out', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`push-${userId}@example.com`}, 'owner', NOW())
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${optOutBudgetId}, ${optOutUserId}, ${`push-${optOutUserId}@example.com`}, 'owner', NOW())
  `;

  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  // Prior milk @ 300 (2024) establishes the historical minimum.
  await seedReceipt(
    repo,
    userId,
    budgetId,
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2024-06-10',
      tot: 300,
      fp: `p1-${RUN_ID}`,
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
  // 2025 receipts (milk above 280) so the announce job has an eligible year and
  // the new-low test's 280 still beats the 300 minimum.
  await seedReceipt(
    repo,
    userId,
    budgetId,
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-03-10',
      tot: 320,
      fp: `p2-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 320,
        tot: 320,
      },
    ],
  );
  await seedReceipt(
    repo,
    userId,
    budgetId,
    {
      pst: 'C',
      mer: 'Walmart',
      merN: 'WALMART',
      dt: '2025-07-10',
      tot: 250,
      fp: `p3-${RUN_ID}`,
    },
    [
      {
        line: 1,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        unitPrice: 250,
        tot: 250,
      },
    ],
  );

  // Opt-out user: a 2025 receipt but both channels muted for the announcement.
  const optRepo = createReceiptRepository({
    firebaseUid: FIREBASE_UID(optOutUserId),
  });
  await seedReceipt(
    optRepo,
    optOutUserId,
    optOutBudgetId,
    {
      pst: 'C',
      mer: 'Kroger',
      merN: 'KROGER',
      dt: '2025-05-10',
      tot: 300,
      fp: `po-${RUN_ID}`,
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
  await sql`
    INSERT INTO notification_prefs (user_id, push_enabled, types)
    VALUES (${optOutUserId}, false, ${sql.json({ receipt_recap_annual: { inApp: false, push: false } })})
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${optOutBudgetId})`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${optOutUserId}, ${noReceiptUserId})`;
});

describe('lowest-price detection', () => {
  test('a new low creates a price-low notification for the scanner', async () => {
    await clearNotifications(userId);
    const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
    const id = await seedReceipt(
      repo,
      userId,
      budgetId,
      {
        pst: 'C',
        mer: 'Aldi',
        merN: 'ALDI',
        dt: '2026-06-01',
        tot: 280,
        fp: `lo-${randomUUID().slice(0, 8)}`,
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
      ],
    );
    const res = await detectAndNotifyReceiptLow(
      userId,
      budgetId,
      id,
      FIREBASE_UID(userId),
    );
    expect(res.notified).toBe(true);
    const rows = await notificationsOf(userId, 'receipt_price_low');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.product).toBe('milk');
    expect(rows[0].data.priceCents).toBe(280);
  });

  test('a price at or above the prior minimum does not notify', async () => {
    await clearNotifications(userId);
    const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
    const id = await seedReceipt(
      repo,
      userId,
      budgetId,
      {
        pst: 'C',
        mer: 'Aldi',
        merN: 'ALDI',
        dt: '2026-06-02',
        tot: 350,
        fp: `hi-${randomUUID().slice(0, 8)}`,
      },
      [
        {
          line: 1,
          raw: 'MILK',
          nm: 'Milk',
          prod: 'milk',
          unitPrice: 350,
          tot: 350,
        },
      ],
    );
    const res = await detectAndNotifyReceiptLow(
      userId,
      budgetId,
      id,
      FIREBASE_UID(userId),
    );
    expect(res.notified).toBe(false);
    expect(await notificationsOf(userId, 'receipt_price_low')).toHaveLength(0);
  });

  test('the ~2/month cadence cap suppresses the third receipt push', async () => {
    await clearNotifications(userId);
    const repo = createNotificationRepository();
    const data = {
      budgetId,
      product: 'milk',
      productName: 'Milk',
      priceCents: 199,
      currency: 'USD',
    };
    expect(await repo.createReceiptPriceLowNotification(userId, data)).toBe(
      true,
    );
    expect(await repo.createReceiptPriceLowNotification(userId, data)).toBe(
      true,
    );
    // Third in the same month is capped.
    expect(await repo.createReceiptPriceLowNotification(userId, data)).toBe(
      false,
    );
    expect(await notificationsOf(userId, 'receipt_price_low')).toHaveLength(2);
  });
});

describe('Year in Receipts announcement job', () => {
  const deps = (now: Date) => ({
    sql,
    createAnnouncement: (
      pgUserId: string,
      data: { budgetId: string; year: string } & Record<string, unknown>,
      firebaseUid?: string,
    ) =>
      createNotificationRepository().createReceiptRecapAnnualNotification(
        pgUserId,
        data,
        firebaseUid,
      ),
    getFirebaseUid: (pgUserId: string) =>
      Promise.resolve(FIREBASE_UID(pgUserId)),
    now: () => now,
  });

  test('announces a user with eligible receipts in the just-ended year, idempotently', async () => {
    await clearNotifications(userId);
    // now in Jan 2026 -> announces 2025.
    const res = await runReceiptRecapAnnounceJob(
      deps(new Date('2026-01-15T12:00:00Z')),
    );
    expect(res.year).toBe('2025');
    const rows = await notificationsOf(userId, 'receipt_recap_annual');
    expect(rows).toHaveLength(1);
    expect(rows[0].data.year).toBe('2025');
    expect(rows[0].data.budgetId).toBe(budgetId);

    // Re-run: the per-year pre-check makes it a no-op for this user.
    await runReceiptRecapAnnounceJob(deps(new Date('2026-01-16T12:00:00Z')));
    expect(await notificationsOf(userId, 'receipt_recap_annual')).toHaveLength(
      1,
    );
  });

  test('skips a user who opted out of both channels', async () => {
    await clearNotifications(optOutUserId);
    await runReceiptRecapAnnounceJob(deps(new Date('2026-01-15T12:00:00Z')));
    expect(
      await notificationsOf(optOutUserId, 'receipt_recap_annual'),
    ).toHaveLength(0);
  });

  test('skips a user with no eligible receipts that year', async () => {
    await clearNotifications(noReceiptUserId);
    await runReceiptRecapAnnounceJob(deps(new Date('2026-01-15T12:00:00Z')));
    expect(
      await notificationsOf(noReceiptUserId, 'receipt_recap_annual'),
    ).toHaveLength(0);
  });
});
