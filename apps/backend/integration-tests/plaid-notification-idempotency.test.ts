/**
 * Plaid notification idempotency
 *
 * The webhook handler creates user-facing notifications when Plaid posts an
 * item-status change. Plaid can deliver the same webhook more than once
 * (their delivery semantics are at-least-once and the LOGIN_REPAIRED webhook
 * in particular has been observed to fire multiple times for the same
 * recovery). Without an idempotency guard the user would see duplicate
 * "Bank Reconnection Needed" / "Bank Connection Restored" rows in their
 * notifications hub.
 *
 * The repository methods short-circuit when there is already an unread
 * notification of the same type for the same item. These tests pin that
 * behaviour for every Plaid notification creator.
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

const TEST_FIREBASE_UID = `test-plaid-notif-idem-${Date.now()}`;
const TEST_EMAIL = `test-plaid-notif-idem-${Date.now()}@example.com`;
const ITEM_ID = '00000000-0000-4000-a000-000000000010';
const OTHER_ITEM_ID = '00000000-0000-4000-a000-000000000011';

describe('Plaid notification idempotency', () => {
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

  async function countByType(type: string, itemId = ITEM_ID): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ count: number }[]>`
      SELECT COUNT(*)::int AS count
      FROM notifications
      WHERE user_id = ${pgUserId}::uuid
        AND type = ${type}
        AND data->>'itemId' = ${itemId}
    `;
    return rows[0]?.count ?? 0;
  }

  describe('createPlaidConnectionRestoredNotification', () => {
    it('creates one notification on first call', async () => {
      const repo = createNotificationRepository();
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );

      expect(await countByType('plaid_connection_restored')).toBe(1);
    });

    it('does NOT create a duplicate when an unread notification already exists for the same item', async () => {
      // Plaid retries LOGIN_REPAIRED webhooks; without this guard the user
      // gets multiple "Bank Connection Restored" rows for one recovery.
      const repo = createNotificationRepository();
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );

      expect(await countByType('plaid_connection_restored')).toBe(1);
    });

    it('does create a new notification when the existing one has been read', async () => {
      // After the user reads the row, the next recovery cycle (a separate
      // disconnect + recover) should produce a fresh notification.
      const testDb = getTestDb();
      const repo = createNotificationRepository();
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );
      await testDb`
        UPDATE notifications
        SET read_at = NOW()
        WHERE user_id = ${pgUserId}::uuid
          AND type = 'plaid_connection_restored'
      `;

      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );

      expect(await countByType('plaid_connection_restored')).toBe(2);
    });

    it('still creates a notification for a different item even if another item has an unread one', async () => {
      const repo = createNotificationRepository();
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
      );
      await repo.createPlaidConnectionRestoredNotification(
        pgUserId,
        OTHER_ITEM_ID,
        'Wells Fargo',
      );

      expect(await countByType('plaid_connection_restored', ITEM_ID)).toBe(1);
      expect(
        await countByType('plaid_connection_restored', OTHER_ITEM_ID),
      ).toBe(1);
    });
  });

  describe('createPlaidReauthNotification (parity check)', () => {
    it('does NOT create a duplicate reauth notification for the same item', async () => {
      // Pinning the existing behaviour so a regression on the reauth path
      // would surface here, not just in the connection-restored path.
      const repo = createNotificationRepository();
      await repo.createPlaidReauthNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
        'login_required',
      );
      await repo.createPlaidReauthNotification(
        pgUserId,
        ITEM_ID,
        'Chase',
        'login_required',
      );

      expect(await countByType('plaid_reauth_required')).toBe(1);
    });
  });

  describe('Race-safe idempotency via partial unique index (migration 060)', () => {
    // The previous check-then-insert pattern had a TOCTOU race where two
    // concurrent webhook deliveries could each observe no existing unread
    // row and both INSERT, producing duplicate inbox rows. Migration 060
    // adds a partial unique index keyed on
    //   (user_id, type, data->>'itemId') WHERE read_at IS NULL
    // and the repository now uses INSERT ... ON CONFLICT DO NOTHING so
    // the database itself enforces single-row uniqueness atomically.

    it('drops a duplicate when two creators run concurrently for the same (user, type, item)', async () => {
      const repo = createNotificationRepository();
      // Promise.all approximates concurrent webhook delivery: both
      // INSERTs are queued before either resolves, so they race the
      // partial unique index. With the index in place, exactly one row
      // lands; without it (the pre-fix behavior), both rows would land.
      await Promise.all([
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
        ),
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
        ),
      ]);

      expect(await countByType('plaid_connection_restored')).toBe(1);
    });

    it('drops a duplicate when reauth + reauth race concurrently', async () => {
      const repo = createNotificationRepository();
      await Promise.all([
        repo.createPlaidReauthNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
          'login_required',
        ),
        repo.createPlaidReauthNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
          'login_required',
        ),
        repo.createPlaidReauthNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
          'login_required',
        ),
      ]);

      expect(await countByType('plaid_reauth_required')).toBe(1);
    });

    it('still allows different items to land independently under load', async () => {
      // The index is keyed on itemId, so concurrent inserts for distinct
      // items must not interfere with each other.
      const repo = createNotificationRepository();
      await Promise.all([
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
        ),
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          OTHER_ITEM_ID,
          'Wells Fargo',
        ),
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          ITEM_ID,
          'Chase',
        ),
        repo.createPlaidConnectionRestoredNotification(
          pgUserId,
          OTHER_ITEM_ID,
          'Wells Fargo',
        ),
      ]);

      expect(await countByType('plaid_connection_restored', ITEM_ID)).toBe(1);
      expect(
        await countByType('plaid_connection_restored', OTHER_ITEM_ID),
      ).toBe(1);
    });
  });

  describe('Migration 060 dedup CTE (production-safe deploy)', () => {
    // Migration 060 ships a partial unique index. If production already
    // contains duplicate unread Plaid notifications (the bug the index is
    // meant to prevent going forward), CREATE UNIQUE INDEX would abort and
    // block the deploy. The migration runs a deduplication CTE first that
    // collapses duplicates by marking older copies read+actioned, leaving
    // exactly one canonical unread row per (user_id, type, itemId).
    //
    // This test simulates the pre-migration production state and runs the
    // same CTE the migration uses, then asserts the unique-index invariant
    // holds afterwards.

    it('collapses pre-existing unread duplicates so the partial unique index can apply', async () => {
      // The test DB has migration 060 already applied, so the unique index
      // is enforced and we cannot insert duplicate unread rows directly.
      // To test the migration's dedup behaviour we drop the index, seed the
      // duplicates that the index would have prevented, run the dedup CTE
      // verbatim from the migration, then recreate the index. The recreate
      // step is itself the integration assertion: if the dedup CTE didn't
      // collapse the duplicates, CREATE UNIQUE INDEX would fail.
      const testDb = getTestDb();

      try {
        await testDb`DROP INDEX IF EXISTS idx_notifications_unread_item_unique`;

        // Seed three duplicate unread notifications for the same item with
        // distinct created_at timestamps. The migration keeps the most-recent
        // (rn = 1) and marks the older two read+actioned.
        await testDb`
          INSERT INTO notifications (user_id, type, data, created_at)
          VALUES
            (${pgUserId}::uuid, 'plaid_connection_restored',
             ${testDb.json({ itemId: ITEM_ID, institutionName: 'Chase' } as never)},
             NOW() - INTERVAL '3 hours'),
            (${pgUserId}::uuid, 'plaid_connection_restored',
             ${testDb.json({ itemId: ITEM_ID, institutionName: 'Chase' } as never)},
             NOW() - INTERVAL '2 hours'),
            (${pgUserId}::uuid, 'plaid_connection_restored',
             ${testDb.json({ itemId: ITEM_ID, institutionName: 'Chase' } as never)},
             NOW() - INTERVAL '1 hour')
        `;

        // Pre-condition: three unread duplicates exist.
        const [{ count: beforeCount }] = await testDb<Array<{ count: number }>>`
          SELECT COUNT(*)::int as count
          FROM notifications
          WHERE user_id = ${pgUserId}::uuid
            AND type = 'plaid_connection_restored'
            AND data->>'itemId' = ${ITEM_ID}
            AND read_at IS NULL
        `;
        expect(beforeCount).toBe(3);

        // Run the migration's dedup CTE (copied verbatim from migration 060).
        await testDb`
          WITH ranked AS (
            SELECT
              id,
              ROW_NUMBER() OVER (
                PARTITION BY user_id, type, (data->>'itemId')
                ORDER BY created_at DESC, id DESC
              ) AS rn
            FROM notifications
            WHERE read_at IS NULL
              AND data ? 'itemId'
          )
          UPDATE notifications n
          SET
            read_at = NOW(),
            actioned_at = COALESCE(n.actioned_at, NOW())
          FROM ranked
          WHERE n.id = ranked.id
            AND ranked.rn > 1
        `;

        // Post-condition: exactly one unread row remains for the (user, type,
        // itemId) tuple.
        const [{ count: afterCount }] = await testDb<Array<{ count: number }>>`
          SELECT COUNT(*)::int as count
          FROM notifications
          WHERE user_id = ${pgUserId}::uuid
            AND type = 'plaid_connection_restored'
            AND data->>'itemId' = ${ITEM_ID}
            AND read_at IS NULL
        `;
        expect(afterCount).toBe(1);

        // The kept row is the most recent one (created_at DESC, rn = 1).
        const [{ created_at: keptCreatedAt }] = await testDb<
          Array<{ created_at: Date }>
        >`
          SELECT created_at
          FROM notifications
          WHERE user_id = ${pgUserId}::uuid
            AND type = 'plaid_connection_restored'
            AND data->>'itemId' = ${ITEM_ID}
            AND read_at IS NULL
        `;
        // Most-recent row was inserted with NOW() - INTERVAL '1 hour'; the two
        // older rows are both > 1 hour ago. We just assert the kept row is
        // newer than 90 minutes ago (loose to avoid clock skew).
        const ninetyMinutesAgo = new Date(Date.now() - 90 * 60 * 1000);
        expect(new Date(keptCreatedAt).getTime()).toBeGreaterThan(
          ninetyMinutesAgo.getTime(),
        );

        // Bonus: the older rows are now read+actioned, not deleted.
        const [{ count: totalRows }] = await testDb<Array<{ count: number }>>`
          SELECT COUNT(*)::int as count
          FROM notifications
          WHERE user_id = ${pgUserId}::uuid
            AND type = 'plaid_connection_restored'
            AND data->>'itemId' = ${ITEM_ID}
        `;
        expect(totalRows).toBe(3);

        // The integration assertion: with duplicates collapsed, the unique
        // index can be created. This mirrors the migration's second step
        // (CREATE UNIQUE INDEX IF NOT EXISTS) and would fail if the CTE
        // missed any duplicate.
        await testDb`
          CREATE UNIQUE INDEX idx_notifications_unread_item_unique
            ON notifications (user_id, type, (data->>'itemId'))
            WHERE read_at IS NULL
        `;
      } finally {
        // Always restore the schema state the migration leaves the DB in,
        // even if the test body threw mid-flight. We delete the test user's
        // notifications first because a thrown assertion before the dedup CTE
        // ran would leave duplicates behind, and CREATE UNIQUE INDEX on
        // duplicate rows would fail and mask the original error. The
        // beforeEach for each test also runs this delete; doing it here is
        // belt-and-suspenders so subsequent tests in OTHER files (which the
        // beforeEach does not cover) see a healthy schema.
        await testDb`DELETE FROM notifications WHERE user_id = ${pgUserId}::uuid`;
        await testDb`
          CREATE UNIQUE INDEX IF NOT EXISTS idx_notifications_unread_item_unique
            ON notifications (user_id, type, (data->>'itemId'))
            WHERE read_at IS NULL
        `;
      }
    });

    it('leaves notifications without an itemId untouched', async () => {
      // Notifications that don't carry itemId (budget_invite, etc.) must
      // not be affected by the dedup CTE — its WHERE includes
      // `data ? 'itemId'`. Multiple unread budget_invite notifications can
      // legitimately coexist and should remain.
      const testDb = getTestDb();
      await testDb`
        INSERT INTO notifications (user_id, type, data, created_at)
        VALUES
          (${pgUserId}::uuid, 'budget_invite',
           ${testDb.json({ inviteId: '00000000-0000-4000-a000-000000000aaa', budgetId: '00000000-0000-4000-a000-000000000aab' } as never)},
           NOW() - INTERVAL '2 hours'),
          (${pgUserId}::uuid, 'budget_invite',
           ${testDb.json({ inviteId: '00000000-0000-4000-a000-000000000bbb', budgetId: '00000000-0000-4000-a000-000000000bbc' } as never)},
           NOW() - INTERVAL '1 hour')
      `;

      await testDb`
        WITH ranked AS (
          SELECT
            id,
            ROW_NUMBER() OVER (
              PARTITION BY user_id, type, (data->>'itemId')
              ORDER BY created_at DESC, id DESC
            ) AS rn
          FROM notifications
          WHERE read_at IS NULL
            AND data ? 'itemId'
        )
        UPDATE notifications n
        SET
          read_at = NOW(),
          actioned_at = COALESCE(n.actioned_at, NOW())
        FROM ranked
        WHERE n.id = ranked.id
          AND ranked.rn > 1
      `;

      const [{ count }] = await testDb<Array<{ count: number }>>`
        SELECT COUNT(*)::int as count
        FROM notifications
        WHERE user_id = ${pgUserId}::uuid
          AND type = 'budget_invite'
          AND read_at IS NULL
      `;
      expect(count).toBe(2);
    });
  });

  describe('itemId precondition (LOW 4)', () => {
    it('throws when a caller passes an empty itemId (defense against the NULL-on-NULL dedup gap)', async () => {
      // The partial unique index keys on `(data->>'itemId')`, and Postgres
      // treats two NULLs as distinct -- so passing an empty (or absent)
      // itemId would let duplicate "reconnect" notifications slip past
      // the dedup guard. The runtime assert in
      // createPlaidNotificationIdempotent surfaces that as a clear error
      // at the call site instead of allowing a silent duplicate.
      const repo = createNotificationRepository();

      await expect(
        repo.createPlaidReauthNotification(
          pgUserId,
          '', // empty itemId
          'Test Bank',
          'login_required',
          undefined,
        ),
      ).rejects.toThrow(/data\.itemId/);
    });
  });
});
