/**
 * Credit Consumption Integration Tests
 *
 * Direct tests of `creditPackRepository.consumeCredits` and
 * `creditsService.consumeCredits` against the real Postgres test DB.
 *
 * CONTRACT: All-or-nothing.
 *   - If `totalAvailable >= amount`, consume exactly `amount` (FIFO across
 *     packs) and report success.
 *   - If `totalAvailable < amount`, consume nothing and report failure
 *     (`consumed = 0`, `packIds = []`). No row is mutated.
 *
 * Why all-or-nothing matters: a higher-quality icon generation costs more
 * credits than a lower-quality one. The route refunds the requested amount
 * on a technical failure. If partial consumption were allowed, a balance
 * of 1 against a 3-credit request would consume 1, then a technical failure
 * would refund 3 -- a 2-credit mint. The repository must be the chokepoint
 * that prevents this.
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
  spyOn,
} from 'bun:test';
import postgres from 'postgres';
import { createCreditPackRepository } from '../src/repositories/credit-pack.repository';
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

const TEST_FIREBASE_UID = `test-credit-consumption-${Date.now()}`;
const TEST_EMAIL = `test-credit-consumption-${Date.now()}@example.com`;

describe('creditPackRepository.consumeCredits (all-or-nothing)', () => {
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
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${TEST_FIREBASE_UID}`;
  });

  beforeEach(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
  });

  /**
   * Insert a single credit pack for the test user with the given remaining
   * balance, returning the pack id. Pack is dated `daysAgo` days ago so we
   * can control FIFO ordering across multiple packs in a single test.
   *
   * `credits_purchased` is constrained to be > 0 by the schema, so we
   * always seed a positive purchase value. To represent a fully-consumed
   * pack pass `remaining = 0` and the helper will use a `credits_purchased`
   * of 1 (the smallest legal value).
   */
  async function seedPack(remaining: number, daysAgo = 0): Promise<string> {
    const testDb = getTestDb();
    const transactionId = `txn_test_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    const purchased = Math.max(remaining, 1);
    const rows = await testDb<{ id: string }[]>`
      INSERT INTO credit_packs (
        user_id, credits_purchased, credits_remaining,
        price_id, amount_paid, currency, transaction_id, source,
        user_email, expires_at, purchased_at
      ) VALUES (
        ${pgUserId}::uuid, ${purchased}, ${remaining},
        'pri_test', 0, 'USD', ${transactionId}, 'purchase',
        ${TEST_EMAIL},
        NOW() + INTERVAL '90 days',
        NOW() - (${daysAgo}::int * INTERVAL '1 day')
      )
      RETURNING id
    `;
    return rows[0].id;
  }

  async function getRemaining(packId: string): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ credits_remaining: number }[]>`
      SELECT credits_remaining FROM credit_packs WHERE id = ${packId}::uuid
    `;
    return rows[0]?.credits_remaining ?? -1;
  }

  it('consumes the requested amount when balance is sufficient', async () => {
    const packId = await seedPack(10);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 3);

    expect(result.consumed).toBe(3);
    expect(result.packIds).toEqual([packId]);
    expect(await getRemaining(packId)).toBe(7);
  });

  it('drains the pack to zero when amount equals balance', async () => {
    const packId = await seedPack(2);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 2);

    expect(result.consumed).toBe(2);
    expect(result.packIds).toEqual([packId]);
    expect(await getRemaining(packId)).toBe(0);
  });

  it('rejects (consumed = 0, no mutation) when amount exceeds balance', async () => {
    // The contract: a 1-credit balance + a 3-credit Standard request must
    // NOT consume the single available credit. It must refuse outright so
    // the route can return INSUFFICIENT_CREDITS without later refunding the
    // larger requested amount.
    const packId = await seedPack(1);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 3);

    expect(result.consumed).toBe(0);
    expect(result.packIds).toEqual([]);
    // Pack must be untouched.
    expect(await getRemaining(packId)).toBe(1);
  });

  it('fails (consumed = 0) when balance is exactly zero', async () => {
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 1);

    expect(result.consumed).toBe(0);
    expect(result.packIds).toEqual([]);
  });

  it('fails when only zero-balance packs exist', async () => {
    const packId = await seedPack(0);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 1);

    expect(result.consumed).toBe(0);
    expect(result.packIds).toEqual([]);
    expect(await getRemaining(packId)).toBe(0);
  });

  it('drains across multiple packs in FIFO order when total is sufficient', async () => {
    // Two packs: oldest has 2 credits, newest has 4 (total 6). Asking for 5
    // fully drains the old pack and pulls 3 from the new one.
    const oldPackId = await seedPack(2, 30);
    const newPackId = await seedPack(4, 1);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 5);

    expect(result.consumed).toBe(5);
    expect(result.packIds).toContain(oldPackId);
    expect(result.packIds).toContain(newPackId);
    expect(await getRemaining(oldPackId)).toBe(0);
    expect(await getRemaining(newPackId)).toBe(1);
  });

  it('rejects (no mutation) when total across packs is less than amount', async () => {
    // Two packs totalling 3. Asking for 10 must not drain either pack: the
    // route would refund 10 on technical failure and inflate the balance.
    const oldPackId = await seedPack(1, 30);
    const newPackId = await seedPack(2, 1);
    const repo = createCreditPackRepository();

    const result = await repo.consumeCredits(pgUserId, 10);

    expect(result.consumed).toBe(0);
    expect(result.packIds).toEqual([]);
    expect(await getRemaining(oldPackId)).toBe(1);
    expect(await getRemaining(newPackId)).toBe(2);
  });
});

/**
 * Service-level scenarios for the four route-equivalent quality cases:
 *   - balance < requested (high quality, balance=1) -> failure, no mutation
 *   - balance == requested (high quality, balance=3) -> success, balance=0
 *   - balance > requested (low quality, balance=1, request=1) -> success
 *   - refund after success -> creates a refund pack, balance restored
 *
 * These pin the end-to-end contract (no credit-minting on technical failure).
 */
describe('creditsService.consumeCredits + refundCredits (all-or-nothing)', () => {
  let pgUserId: string;
  const testFirebaseUid = `test-credits-svc-${Date.now()}`;
  const testEmail = `test-credits-svc-${Date.now()}@example.com`;

  beforeAll(async () => {
    // Suppress real Redis publishes -- service emits SSE events that we don't
    // exercise here.
    spyOn(redisService, 'publish').mockImplementation(() => Promise.resolve());

    const testDb = getTestDb();
    const rows = await testDb<{ id: string }[]>`
      INSERT INTO users (firebase_uid, email)
      VALUES (${testFirebaseUid}, ${testEmail})
      RETURNING id
    `;
    pgUserId = rows[0].id;
  });

  afterAll(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM users WHERE firebase_uid = ${testFirebaseUid}`;
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  beforeEach(async () => {
    const testDb = getTestDb();
    await testDb`DELETE FROM financial_audit_log WHERE user_id = ${pgUserId}::uuid`;
    await testDb`DELETE FROM credit_packs WHERE user_id = ${pgUserId}::uuid`;
  });

  async function seedBalance(remaining: number): Promise<void> {
    const testDb = getTestDb();
    const transactionId = `txn_svc_${Date.now()}_${Math.random()
      .toString(36)
      .slice(2, 8)}`;
    await testDb`
      INSERT INTO credit_packs (
        user_id, credits_purchased, credits_remaining,
        price_id, amount_paid, currency, transaction_id, source,
        user_email, expires_at, purchased_at
      ) VALUES (
        ${pgUserId}::uuid, ${Math.max(remaining, 1)}, ${remaining},
        'pri_test', 0, 'USD', ${transactionId}, 'purchase',
        ${testEmail},
        NOW() + INTERVAL '90 days',
        NOW()
      )
    `;
  }

  async function getBalance(): Promise<number> {
    const testDb = getTestDb();
    const rows = await testDb<{ total: number }[]>`
      SELECT COALESCE(SUM(credits_remaining), 0)::int AS total
      FROM credit_packs
      WHERE user_id = ${pgUserId}::uuid
        AND revoked_at IS NULL
        AND expires_at > NOW()
        AND credits_remaining > 0
    `;
    return rows[0]?.total ?? 0;
  }

  it('balance=1, request high (3 credits) -> failure, balance still 1', async () => {
    await seedBalance(1);
    const service = createCreditsService();

    const result = await service.consumeCredits({
      pgUserId,
      firebaseUid: testFirebaseUid,
      userEmail: testEmail,
      amount: 3,
      reason: 'icon_generation',
    });

    expect(result.success).toBe(false);
    expect(result.error).toBe('Insufficient credits');
    expect(result.remaining).toBe(1);
    expect(await getBalance()).toBe(1);
  });

  it('balance=3, request high (3 credits) -> success, balance is 0', async () => {
    await seedBalance(3);
    const service = createCreditsService();

    const result = await service.consumeCredits({
      pgUserId,
      firebaseUid: testFirebaseUid,
      userEmail: testEmail,
      amount: 3,
      reason: 'icon_generation',
    });

    expect(result.success).toBe(true);
    expect(result.remaining).toBe(0);
    expect(await getBalance()).toBe(0);
  });

  it('balance=1, request low (1 credit) -> success, balance is 0', async () => {
    await seedBalance(1);
    const service = createCreditsService();

    const result = await service.consumeCredits({
      pgUserId,
      firebaseUid: testFirebaseUid,
      userEmail: testEmail,
      amount: 1,
      reason: 'icon_generation',
    });

    expect(result.success).toBe(true);
    expect(result.remaining).toBe(0);
    expect(await getBalance()).toBe(0);
  });

  it('balance=3, consume 3 then refund 3 on technical failure -> balance back to 3 (no minting)', async () => {
    await seedBalance(3);
    const service = createCreditsService();

    // Consume the full balance for a high-quality request.
    const consume = await service.consumeCredits({
      pgUserId,
      firebaseUid: testFirebaseUid,
      userEmail: testEmail,
      amount: 3,
      reason: 'icon_generation',
    });
    expect(consume.success).toBe(true);
    expect(await getBalance()).toBe(0);

    // Simulate technical failure during generation: route refunds the
    // requested amount.
    await service.refundCredits(
      pgUserId,
      testFirebaseUid,
      3,
      'Technical failure: simulated',
    );

    // Balance is restored to 3, no more, no less.
    expect(await getBalance()).toBe(3);
  });
});
