/**
 * Notification prefs upsert (PUT /api/notifications/prefs)
 *
 * Regression guard for the prod 500 where saving notification settings
 * failed with PostgresError 42804 (an untyped COALESCE parameter resolved to
 * `text` and was rejected by a typed column). The repository upsert used
 * COALESCE(${param}, ${param}) with two bare parameters and no type anchor,
 * so Postgres resolved the COALESCE to `text` and rejected assignment to the
 * integer/boolean columns at PARSE time -- meaning it threw on every call,
 * insert and on-conflict alike.
 *
 * Unit tests mock the SQL client, so they cannot catch a type-resolution
 * error that only Postgres raises. These tests run the REAL repository method
 * against the real schema: first call (INSERT), second call (ON CONFLICT
 * UPDATE -- the path the user hit), and a partial update (the typed-NULL
 * COALESCE fall-through). The user is created/torn down via direct SQL so the
 * test does not depend on the Firebase Auth emulator.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import postgres from 'postgres';
import { createNotificationPrefsRepository } from '../src/repositories/notification-prefs.repository';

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

const TEST_FIREBASE_UID = `test-prefs-update-${Date.now()}`;
const TEST_EMAIL = `test-prefs-update-${Date.now()}@example.com`;

describe('Notification prefs upsert', () => {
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
    await testDb`DELETE FROM notification_prefs WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  it('creates the row on first update (INSERT path)', async () => {
    const repo = createNotificationPrefsRepository();
    const prefs = await repo.update(pgUserId, {
      pushEnabled: true,
      types: { bill_due_digest: { inApp: true, push: true } },
      digestFrequency: 'weekly',
      digestWeekday: 3,
      includePastDue: true,
      deliveryHour: 8,
    });

    expect(prefs).toEqual({
      pushEnabled: true,
      types: { bill_due_digest: { inApp: true, push: true } },
      digestFrequency: 'weekly',
      digestWeekday: 3,
      includePastDue: true,
      deliveryHour: 8,
    });
  });

  it('updates an existing row without a type-mismatch error (ON CONFLICT path)', async () => {
    const repo = createNotificationPrefsRepository();
    // First call seeds the row, second call exercises ON CONFLICT DO UPDATE --
    // the exact path that 500'd in prod with SQLSTATE 42804.
    await repo.update(pgUserId, {
      pushEnabled: true,
      types: {},
      digestFrequency: 'daily',
      digestWeekday: 1,
      includePastDue: false,
      deliveryHour: 8,
    });
    const prefs = await repo.update(pgUserId, {
      pushEnabled: false,
      types: { budget_invite: { push: false } },
      digestFrequency: 'weekly',
      digestWeekday: 5,
      includePastDue: true,
      deliveryHour: 20,
    });

    expect(prefs).toEqual({
      pushEnabled: false,
      types: { budget_invite: { push: false } },
      digestFrequency: 'weekly',
      digestWeekday: 5,
      includePastDue: true,
      deliveryHour: 20,
    });
  });

  it('leaves absent fields unchanged on a partial update (typed-NULL fall-through)', async () => {
    const repo = createNotificationPrefsRepository();
    await repo.update(pgUserId, {
      pushEnabled: true,
      types: { bill_due_digest: { inApp: true } },
      digestFrequency: 'weekly',
      digestWeekday: 6,
      includePastDue: true,
      deliveryHour: 9,
    });

    // Only deliveryHour is sent; the others must keep their stored values.
    const prefs = await repo.update(pgUserId, { deliveryHour: 14 });

    expect(prefs).toEqual({
      pushEnabled: true,
      types: { bill_due_digest: { inApp: true } },
      digestFrequency: 'weekly',
      digestWeekday: 6,
      includePastDue: true,
      deliveryHour: 14,
    });
  });
});
