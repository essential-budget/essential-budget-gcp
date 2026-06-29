/**
 * Bill due digest idempotency
 *
 * The digest cron runs hourly and Cloud Scheduler retries on failure, so
 * createBillDueDigestNotification must be race-safe: at most ONE unread
 * digest per user per local day, enforced by the partial unique index
 * idx_notifications_unread_digest_unique (migration 068) + ON CONFLICT DO
 * NOTHING. The method returns false on suppression, which the caller uses
 * to skip SSE/push fan-out, so a duplicate can never double-alert.
 *
 * These tests also exercise the REAL insert path against the
 * notifications_type_check constraint: per the 2026-05-07 incident, a type
 * missing from the constraint fails silently in production paths that
 * swallow errors, and only a test like this makes it loud.
 *
 * The user is created and torn down via direct SQL so the test does not
 * depend on the Firebase Auth emulator.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import postgres from 'postgres';
import { createNotificationRepository } from '../src/repositories/notification.repository';
import type { BillDueDigestData } from '@my-eb-app/shared/schemas';

let sql: ReturnType<typeof postgres> | null = null;

function getTestDb(): ReturnType<typeof postgres> {
  if (!sql) {
    const databaseUrl =
      process.env.DATABASE_URL || 'postgresql://localhost:5432/my_eb_app_dev';
    sql = postgres(databaseUrl, {
      max: 5,
      idle_timeout: 10,
      connect_timeout: 10,
    });
  }
  return sql;
}

const TEST_FIREBASE_UID = `test-digest-idem-${Date.now()}`;
const TEST_EMAIL = `test-digest-idem-${Date.now()}@example.com`;

function makeDigestData(digestDate: string): BillDueDigestData {
  return {
    digestDate,
    leadDays: 3,
    totalAmount: 120_000,
    bills: [
      {
        budgetId: '00000000-0000-4000-a000-000000000020',
        budgetName: 'Home',
        itemId: '00000000-0000-4000-a000-000000000021',
        itemName: 'Rent',
        amount: 120_000,
        dueDate: digestDate,
      },
    ],
  };
}

describe('Bill due digest idempotency', () => {
  let pgUserId: string;

  beforeAll(async () => {
    const testDb = getTestDb();
    const rows = await testDb<{ id: string }[]>`
      INSERT INTO users (firebase_uid, email)
      VALUES (${TEST_FIREBASE_UID}, ${TEST_EMAIL})
      RETURNING id
    `;
    pgUserId = rows[0].id;
  });

  afterAll(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM notifications WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  beforeEach(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM notifications WHERE user_id = ${pgUserId}::uuid`;
  });

  async function countDigests(digestDate: string): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ count: number }[]>`
      SELECT COUNT(*)::int AS count
      FROM notifications
      WHERE user_id = ${pgUserId}::uuid
        AND type = 'bill_due_digest'
        AND data->>'digestDate' = ${digestDate}
    `;
    return rows[0].count;
  }

  it('creates one digest row on first call (constraint allows the type)', async () => {
    const repo = createNotificationRepository();
    const created = await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );

    expect(created).toBe(true);
    expect(await countDigests('2026-06-09')).toBe(1);
  });

  it('suppresses a second insert for the same digestDate and reports false', async () => {
    const repo = createNotificationRepository();
    const first = await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );
    const second = await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );

    expect(first).toBe(true);
    expect(second).toBe(false);
    expect(await countDigests('2026-06-09')).toBe(1);
  });

  it('allows a digest for a different day while yesterday remains unread', async () => {
    const repo = createNotificationRepository();
    await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );
    const created = await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-10'),
    );

    expect(created).toBe(true);
    expect(await countDigests('2026-06-09')).toBe(1);
    expect(await countDigests('2026-06-10')).toBe(1);
  });

  it('allows a new digest for the same day once the previous one was read', async () => {
    const repo = createNotificationRepository();
    await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );

    const testDb = getTestDb();
    await testDb`
      UPDATE notifications SET read_at = NOW()
      WHERE user_id = ${pgUserId}::uuid AND type = 'bill_due_digest'
    `;

    const created = await repo.createBillDueDigestNotification(
      pgUserId,
      makeDigestData('2026-06-09'),
    );

    // The partial index only covers unread rows; the job's pre-check (any
    // digest with today's digestDate, read or unread) prevents this path
    // in practice. The repository-level behavior is pinned here.
    expect(created).toBe(true);
    expect(await countDigests('2026-06-09')).toBe(2);
  });

  it('rejects data without a digestDate (idempotency key required)', async () => {
    const repo = createNotificationRepository();
    await expect(
      repo.createBillDueDigestNotification(pgUserId, {
        digestDate: '',
      } as BillDueDigestData & { digestDate: string }),
    ).rejects.toThrow(/digestDate/);
  });
});
