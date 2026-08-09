/**
 * Promotional Credit Grant Integration Tests
 *
 * Direct tests of `fn_grant_promotional_credits` (migration 124) against the
 * real Postgres test DB, plus the thin service wrapper that calls it.
 *
 * CONTRACT:
 *   - A successful grant writes exactly two rows, atomically: a credit_packs
 *     row with source = 'promotion', price_id = 'manual_grant', amount_paid = 0
 *     and a 90-day expiry; and a financial_audit_log row with event_type
 *     'credits_granted_promotion' pointing at that pack.
 *   - `previous_balance` counts only ACTIVE packs (not revoked, not expired,
 *     remaining > 0), matching creditPackRepository.findActiveByUserId.
 *   - Invalid input RAISES rather than silently writing nothing: unknown email,
 *     non-positive amount, blank reason, blank granted-by, and any grant that
 *     would push the user past the 10000 credit ceiling.
 *
 * Why this is an integration test and not a unit test: the whole point of
 * migration 124 is that the grant is enforced by the database, so an operator
 * calling it straight from Cloud SQL Studio gets the same guarantees as the
 * admin script. Mocking the database would test nothing that matters here.
 *
 * The user is created and torn down via direct SQL so the test does not depend
 * on the Firebase Auth emulator.
 */

import {
  describe,
  it,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  spyOn,
} from 'bun:test';
import postgres from 'postgres';
import { createCreditsService } from '../src/services/credits.service';
import { redisService } from '../src/services/redis';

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

const STAMP = Date.now();
const TEST_FIREBASE_UID = `test-promo-grant-${STAMP}`;
// Deliberately mixed case: the function must match it case-insensitively.
const TEST_EMAIL = `Test.Promo.Grant.${STAMP}@Example.com`;

interface GrantRow {
  user_id: string;
  email: string;
  credit_pack_id: string;
  credits_granted: number;
  previous_balance: number;
  new_balance: number;
  expires_at: Date;
}

describe('fn_grant_promotional_credits', () => {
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
    await testDb`DELETE FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
  });

  beforeEach(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
  });

  /** Call the function with sensible defaults, overridable per test. */
  async function grant(
    credits: number,
    opts: { email?: string; reason?: string; grantedBy?: string } = {},
  ): Promise<GrantRow> {
    const testDb = getTestDb();
    const rows = await testDb<GrantRow[]>`
      SELECT * FROM fn_grant_promotional_credits(
        ${opts.email ?? TEST_EMAIL.toLowerCase()},
        ${credits},
        ${opts.reason ?? 'integration test'},
        ${opts.grantedBy ?? 'test-operator'}
      )
    `;
    return rows[0];
  }

  /**
   * Seed a pack directly. `state` controls whether it counts toward the active
   * balance the function checks its ceiling against.
   */
  async function seedPack(
    remaining: number,
    state: 'active' | 'revoked' | 'expired' = 'active',
  ): Promise<string> {
    const testDb = getTestDb();
    const transactionId = `txn_promo_test_${STAMP}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const rows = await testDb<{ id: string }[]>`
      INSERT INTO credit_packs (
        user_id, credits_purchased, credits_remaining,
        price_id, amount_paid, currency, transaction_id, source,
        user_email, expires_at, revoked_at, revoke_reason
      ) VALUES (
        ${pgUserId}::uuid, ${Math.max(remaining, 1)}, ${remaining},
        'pri_test', 0, 'USD', ${transactionId}, 'purchase',
        ${TEST_EMAIL},
        ${state === 'expired' ? testDb`NOW() - INTERVAL '1 day'` : testDb`NOW() + INTERVAL '90 days'`},
        ${state === 'revoked' ? testDb`NOW()` : null},
        ${state === 'revoked' ? 'refund' : null}
      )
      RETURNING id
    `;
    return rows[0].id;
  }

  async function activeBalance(): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ total: number }[]>`
      SELECT COALESCE(SUM(credits_remaining), 0)::int AS total
      FROM credit_packs
      WHERE user_id = ${pgUserId}::uuid
        AND revoked_at IS NULL
        AND expires_at > NOW()
        AND credits_remaining > 0
    `;
    return rows[0].total;
  }

  async function packCount(): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ count: number }[]>`
      SELECT COUNT(*)::int AS count FROM credit_packs WHERE user_id = ${pgUserId}::uuid
    `;
    return rows[0].count;
  }

  describe('successful grant', () => {
    it('creates a promotion pack with the manual-grant pricing fields', async () => {
      const result = await grant(1000);

      expect(result.user_id).toBe(pgUserId);
      expect(result.credits_granted).toBe(1000);
      expect(result.previous_balance).toBe(0);
      expect(result.new_balance).toBe(1000);

      const testDb = getTestDb();
      const [pack] = await testDb<
        Array<{
          source: string;
          price_id: string;
          amount_paid: string;
          currency: string;
          credits_purchased: number;
          credits_remaining: number;
          user_email: string;
          transaction_id: string;
          expires_in_days: number;
        }>
      >`
        SELECT source, price_id, amount_paid, currency,
               credits_purchased, credits_remaining, user_email, transaction_id,
               (expires_at::date - NOW()::date) AS expires_in_days
        FROM credit_packs WHERE id = ${result.credit_pack_id}::uuid
      `;

      expect(pack.source).toBe('promotion');
      expect(pack.price_id).toBe('manual_grant');
      expect(Number(pack.amount_paid)).toBe(0);
      expect(pack.currency).toBe('USD');
      expect(pack.credits_purchased).toBe(1000);
      expect(pack.credits_remaining).toBe(1000);
      // The stored email is the row's own casing, not the caller's input.
      expect(pack.user_email).toBe(TEST_EMAIL);
      expect(pack.transaction_id).toStartWith(`promo_${pgUserId}_`);
      // CREDIT_CONSTANTS.EXPIRATION_DAYS
      expect(pack.expires_in_days).toBe(90);
    });

    it('writes a matching audit row with event_data as a jsonb object', async () => {
      const result = await grant(250, {
        reason: 'Support ticket #123',
        grantedBy: 'ops@example.com',
      });

      const testDb = getTestDb();
      const [audit] = await testDb<
        Array<{
          event_type: string;
          amount: string;
          currency: string;
          credit_pack_id: string;
          user_email: string;
          ed_type: string;
          event_data: { credits: number; reason: string; grantedBy: string };
        }>
      >`
        SELECT event_type, amount, currency, credit_pack_id, user_email,
               jsonb_typeof(event_data) AS ed_type, event_data
        FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid
      `;

      expect(audit.event_type).toBe('credits_granted_promotion');
      // $0 recorded explicitly: NULL means "amount not captured", and we know
      // with certainty that no money moved.
      expect(Number(audit.amount)).toBe(0);
      expect(audit.currency).toBe('USD');
      expect(audit.credit_pack_id).toBe(result.credit_pack_id);
      expect(audit.user_email).toBe(TEST_EMAIL);
      // Guards the D-041/D-042 double-encoding footgun: a stringified payload
      // would store jsonb of type 'string' and break every query over it.
      expect(audit.ed_type).toBe('object');
      expect(audit.event_data).toEqual({
        credits: 250,
        reason: 'Support ticket #123',
        grantedBy: 'ops@example.com',
      });
    });

    it('matches the user email case-insensitively', async () => {
      const result = await grant(5, { email: TEST_EMAIL.toUpperCase() });
      expect(result.user_id).toBe(pgUserId);
      expect(result.new_balance).toBe(5);
    });

    it('stacks on an existing balance and reports before/after', async () => {
      await seedPack(300);

      const result = await grant(700);

      expect(result.previous_balance).toBe(300);
      expect(result.new_balance).toBe(1000);
      expect(await activeBalance()).toBe(1000);
    });

    it('mints a distinct pack per call, including within one transaction', async () => {
      // transaction_id is UNIQUE, and every call mints a new pack, so the id
      // must be unique per CALL. It used to be clock-derived at millisecond
      // resolution, which collided whenever two grants landed inside the same
      // millisecond - the normal case for consecutive calls, and a flaky red
      // gate for every unrelated slice (D-057, fixed in migration 129 by a
      // gen_random_uuid() suffix).
      const testDb = getTestDb();
      const rows = await testDb<Array<{ credit_pack_id: string }>>`
        WITH a AS (
          SELECT credit_pack_id FROM fn_grant_promotional_credits(${TEST_EMAIL}, 5, 'first', 'op')
        ), b AS (
          SELECT credit_pack_id FROM fn_grant_promotional_credits(${TEST_EMAIL}, 7, 'second', 'op')
        )
        SELECT credit_pack_id FROM a UNION ALL SELECT credit_pack_id FROM b
      `;

      expect(rows).toHaveLength(2);
      expect(rows[0].credit_pack_id).not.toBe(rows[1].credit_pack_id);
      expect(await packCount()).toBe(2);

      // The pack ids are UUID primary keys and would differ regardless. The id
      // that actually collided is transaction_id, so assert THAT - read back in
      // a separate statement, because rows written by a data-modifying CTE are
      // invisible to the same statement's snapshot.
      const ids = await testDb<Array<{ transaction_id: string }>>`
        SELECT transaction_id FROM credit_packs
        WHERE id = ANY(${rows.map((r) => r.credit_pack_id)}::uuid[])
      `;
      expect(new Set(ids.map((r) => r.transaction_id)).size).toBe(2);
    });

    it('gives back-to-back grants unique transaction ids, however fast they run', async () => {
      // The regression itself: 10 grants in one statement, i.e. as close
      // together as PostgreSQL can run them. Under the clock-derived id this
      // aborts on credit_packs_transaction_id_key.
      const testDb = getTestDb();
      for (let i = 0; i < 10; i++) {
        await testDb`SELECT fn_grant_promotional_credits(${TEST_EMAIL}, 1, 'burst', 'op')`;
      }

      const ids = await testDb<Array<{ transaction_id: string }>>`
        SELECT transaction_id FROM credit_packs
        WHERE user_id = ${pgUserId}::uuid AND source = 'promotion'
      `;
      expect(ids).toHaveLength(10);
      expect(new Set(ids.map((r) => r.transaction_id)).size).toBe(10);
      // The prefix is part of the contract (admin docs and the assertion above).
      for (const row of ids) {
        expect(row.transaction_id).toStartWith(`promo_${pgUserId}_`);
      }
    });
  });

  describe('balance excludes inactive packs', () => {
    it('ignores revoked packs', async () => {
      await seedPack(9000, 'revoked');
      const result = await grant(1000);
      expect(result.previous_balance).toBe(0);
    });

    it('ignores expired packs', async () => {
      await seedPack(9000, 'expired');
      const result = await grant(1000);
      expect(result.previous_balance).toBe(0);
    });

    it('ignores fully-consumed packs', async () => {
      await seedPack(0);
      const result = await grant(1000);
      expect(result.previous_balance).toBe(0);
    });
  });

  describe('rejects invalid input without writing', () => {
    it('raises when the email matches no user', async () => {
      await expect(
        grant(10, { email: `no-such-user-${STAMP}@example.com` }),
      ).rejects.toThrow(/User not found with email/);
      expect(await packCount()).toBe(0);
    });

    it('raises on a zero amount', async () => {
      await expect(grant(0)).rejects.toThrow(
        /Credit amount must be a positive integer/,
      );
      expect(await packCount()).toBe(0);
    });

    it('raises on a negative amount', async () => {
      await expect(grant(-5)).rejects.toThrow(
        /Credit amount must be a positive integer/,
      );
      expect(await packCount()).toBe(0);
    });

    it('raises on a blank reason', async () => {
      await expect(grant(10, { reason: '   ' })).rejects.toThrow(
        /A reason is required/,
      );
      expect(await packCount()).toBe(0);
    });

    it('raises on a blank granted-by', async () => {
      await expect(grant(10, { grantedBy: '' })).rejects.toThrow(
        /A granted-by identifier is required/,
      );
      expect(await packCount()).toBe(0);
    });
  });

  describe('balance ceiling', () => {
    it('raises when the grant alone exceeds the ceiling', async () => {
      await expect(grant(10001)).rejects.toThrow(
        /exceed the maximum balance of 10000/,
      );
      expect(await packCount()).toBe(0);
    });

    it('raises when the existing balance plus the grant exceeds the ceiling', async () => {
      await seedPack(9999);

      await expect(grant(2)).rejects.toThrow(/User currently holds 9999/);
      // Only the seeded pack survives: the grant wrote nothing.
      expect(await packCount()).toBe(1);
      expect(await activeBalance()).toBe(9999);
    });

    it('allows a grant that lands exactly on the ceiling', async () => {
      await seedPack(9000);

      const result = await grant(1000);

      expect(result.new_balance).toBe(10000);
      expect(await activeBalance()).toBe(10000);
    });
  });

  describe('creditsService.grantPromotionalCredits', () => {
    it('writes through the function and publishes an SSE balance event', async () => {
      const publishSpy = spyOn(redisService, 'publish').mockImplementation(
        () => Promise.resolve() as Promise<never>,
      );

      try {
        await createCreditsService().grantPromotionalCredits({
          userEmail: TEST_EMAIL,
          firebaseUid: TEST_FIREBASE_UID,
          credits: 42,
          reason: 'service wrapper test',
          grantedBy: 'test-operator',
        });

        expect(await activeBalance()).toBe(42);
        expect(publishSpy).toHaveBeenCalledTimes(1);
        const [channel] = publishSpy.mock.calls[0];
        expect(channel).toBe('data-changes');
      } finally {
        publishSpy.mockRestore();
      }
    });

    it('defaults grantedBy to "unknown" when the caller omits it', async () => {
      const publishSpy = spyOn(redisService, 'publish').mockImplementation(
        () => Promise.resolve() as Promise<never>,
      );

      try {
        await createCreditsService().grantPromotionalCredits({
          userEmail: TEST_EMAIL,
          firebaseUid: TEST_FIREBASE_UID,
          credits: 3,
          reason: 'no operator supplied',
        });

        const testDb = getTestDb();
        const [audit] = await testDb<
          Array<{ event_data: { grantedBy: string } }>
        >`
          SELECT event_data FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid
        `;
        expect(audit.event_data.grantedBy).toBe('unknown');
      } finally {
        publishSpy.mockRestore();
      }
    });

    it('propagates the function error and writes nothing', async () => {
      const publishSpy = spyOn(redisService, 'publish').mockImplementation(
        () => Promise.resolve() as Promise<never>,
      );

      try {
        await expect(
          createCreditsService().grantPromotionalCredits({
            userEmail: TEST_EMAIL,
            firebaseUid: TEST_FIREBASE_UID,
            credits: 0,
            reason: 'invalid',
            grantedBy: 'test-operator',
          }),
        ).rejects.toThrow(/Credit amount must be a positive integer/);

        expect(await packCount()).toBe(0);
        // No grant committed, so nothing to announce.
        expect(publishSpy).not.toHaveBeenCalled();
      } finally {
        publishSpy.mockRestore();
      }
    });
  });
});
