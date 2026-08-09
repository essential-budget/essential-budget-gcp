/**
 * Purchased AI credits (v2 pricing D8) - real-database integration suite.
 *
 * Proves the money-adjacent semantics the unit layer can only stub:
 *  - the Paddle webhook grant path writes ONE ledger row + ONE audit row,
 *    and double delivery of the same transaction is idempotent end to end;
 *  - the DRAW ORDER: monthly allowance spends first (no draw below the
 *    limit), the purchased balance covers only the overflow, concurrent
 *    over-limit spends never double-draw (advisory lock), and the balance
 *    floors at 0 with the gate closing exactly when both are exhausted;
 *  - ROLLOVER: a new allowance window resets monthly-attributed spend while
 *    the remaining purchased balance persists untouched;
 *  - refunds claw back only the remaining balance (clamped), are idempotent
 *    per transaction, and blocklist the refunder;
 *  - the ledger is per-user: one user's pack never leaks into another's
 *    balance or budget check.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { db, setUsernameForTestUser } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import postgres from 'postgres';

import { AIUsageRepository } from '../src/repositories/ai-usage.repository';
import { createAiCreditRepository } from '../src/repositories/ai-credit.repository';
import { createAiCreditsService } from '../src/services/ai-credits.service';
import {
  processTransactionCompleted,
  type PaddleTransaction,
} from '../src/services/transaction-processor';
import { MONTHLY_AI_BUDGET_CENTS } from '../src/lib/config/ai-pricing.config';

const AI_PRICE_ID = 'pri_ai_500_integration';
process.env.PADDLE_AI_CREDITS_PRICE_ID = AI_PRICE_ID;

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

const aiUsageRepo = new AIUsageRepository();
const aiCreditRepo = createAiCreditRepository();

/** Record a premium text usage costing `cents` (triggers the draw hook). */
async function spend(pgUserId: string, cents: number): Promise<void> {
  await aiUsageRepo.recordUsage({
    userId: pgUserId,
    endpoint: 'integration-ai-credits',
    model: 'gemini-test',
    promptTokens: 10,
    completionTokens: 10,
    totalTokens: 20,
    responseTimeMs: 5,
    promptCostCents: cents / 2,
    completionCostCents: cents / 2,
    totalCostCents: cents,
  });
}

function aiTransaction(id: string): PaddleTransaction {
  return {
    id,
    status: 'completed',
    currency_code: 'USD',
    items: [{ price: { id: AI_PRICE_ID } }],
    details: { totals: { total: '699' } },
  };
}

async function grant(user: TestUser, pgUserId: string, txnId: string) {
  return processTransactionCompleted({
    transaction: aiTransaction(txnId),
    pgUserId,
    firebaseUid: user.uid,
    userEmail: user.email,
    requestId: 'integration-test',
  });
}

describe('Purchased AI credits (D8)', () => {
  let buyer: TestUser;
  let buyerPgId: string;
  let stranger: TestUser;
  let strangerPgId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    buyer = await createTestUser({ displayName: 'AI Credits Buyer' });
    stranger = await createTestUser({ displayName: 'AI Credits Stranger' });
    // The authenticated username call creates the PostgreSQL user rows
    // (ensurePostgresUser), exactly as production does on first login.
    await setUsernameForTestUser(buyer);
    await setUsernameForTestUser(stranger);
    buyerPgId = (await db.getPostgresUserId(buyer.uid)) || '';
    strangerPgId = (await db.getPostgresUserId(stranger.uid)) || '';
    expect(buyerPgId).not.toBe('');
    expect(strangerPgId).not.toBe('');
  });

  afterAll(async () => {
    const testDb = getTestDb();
    for (const id of [buyerPgId, strangerPgId]) {
      if (!id) continue;
      await testDb`DELETE FROM ai_credit_ledger WHERE user_id = ${id}::uuid`;
      await testDb`DELETE FROM ai_usage WHERE user_id = ${id}::uuid`;
      await testDb`DELETE FROM financial_audit_log WHERE user_id = ${id}::uuid`;
      await testDb`DELETE FROM purchase_blocklist WHERE user_id = ${id}::uuid`;
    }
    await cleanupTestUsers([buyer, stranger]);
    await db.close();
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  it('the webhook grant path writes one ledger grant + one audit row; double delivery is idempotent', async () => {
    const first = await grant(buyer, buyerPgId, 'txn_ai_int_1');
    expect(first.type).toBe('ai_credits');
    expect(first.credits).toBe(500);
    expect(await aiCreditRepo.getBalanceCents(buyerPgId)).toBe(500);

    // Second delivery of the SAME transaction: no second grant, no second
    // audit row, balance unchanged.
    const second = await grant(buyer, buyerPgId, 'txn_ai_int_1');
    expect(second.type).toBe('ai_credits');
    expect(await aiCreditRepo.getBalanceCents(buyerPgId)).toBe(500);

    const testDb = getTestDb();
    const grants = await testDb`
      SELECT delta_cents::TEXT FROM ai_credit_ledger
      WHERE user_id = ${buyerPgId}::uuid AND entry_type = 'purchase'
    `;
    expect(grants).toHaveLength(1);
    expect(parseFloat(grants[0].delta_cents)).toBe(500);

    const audits = await testDb`
      SELECT 1 FROM financial_audit_log
      WHERE user_id = ${buyerPgId}::uuid AND event_type = 'ai_credits_purchased'
    `;
    expect(audits).toHaveLength(1);
  });

  it('monthly credits spend FIRST: no draw while the allowance covers the spend', async () => {
    await spend(buyerPgId, 400);
    const budget = await aiUsageRepo.checkMonthlyBudget(
      buyerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    expect(budget.usedCents).toBe(400);
    expect(budget.purchasedBalanceCents).toBe(500);
    expect(budget.purchasedDrawnWindowCents).toBe(0);
    // Remaining = monthly headroom (100) + purchased balance (500).
    expect(budget.remainingCents).toBe(600);
    expect(budget.allowed).toBe(true);
  });

  it('overflow beyond the allowance draws from the purchased balance, exactly and only the overflow', async () => {
    // 400 spent so far; 150 more overflows the 500 allowance by 50.
    await spend(buyerPgId, 150);
    const budget = await aiUsageRepo.checkMonthlyBudget(
      buyerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    expect(budget.purchasedDrawnWindowCents).toBe(50);
    expect(budget.purchasedBalanceCents).toBe(450);
    // Monthly-attributed spend is capped at what the allowance funded.
    expect(budget.usedCents).toBe(500);
    expect(budget.remainingCents).toBe(450);
    expect(budget.allowed).toBe(true);
  });

  it('concurrent over-limit spends never double-draw (advisory-locked catch-up)', async () => {
    await Promise.all([spend(buyerPgId, 30), spend(buyerPgId, 20)]);
    const budget = await aiUsageRepo.checkMonthlyBudget(
      buyerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    // Window spend 600 -> overflow 100, drawn must be exactly 100 (50 + 50),
    // never 100 + a stale re-draw of the earlier overflow.
    expect(budget.purchasedDrawnWindowCents).toBe(100);
    expect(budget.purchasedBalanceCents).toBe(400);
    expect(budget.usedCents).toBe(500);
  });

  it('the gate closes exactly when monthly AND purchased credits are both gone', async () => {
    // Burn well past the remaining balance: draw caps at the 400 left.
    await spend(buyerPgId, 500);
    const budget = await aiUsageRepo.checkMonthlyBudget(
      buyerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    expect(budget.purchasedBalanceCents).toBe(0);
    expect(budget.purchasedDrawnWindowCents).toBe(500);
    // 1100 window spend - 500 drawn = 600 attributed to a 500 allowance.
    expect(budget.usedCents).toBe(600);
    expect(budget.remainingCents).toBe(0);
    expect(budget.allowed).toBe(false);
  });

  it('ROLLOVER: a new window resets monthly-attributed spend; the remaining balance persists', async () => {
    // Give the stranger a pack and burn into it this window.
    await grant(stranger, strangerPgId, 'txn_ai_int_2');
    await spend(strangerPgId, 600); // draws 100, leaves 400
    const now = await aiUsageRepo.checkMonthlyBudget(
      strangerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    expect(now.purchasedBalanceCents).toBe(400);

    // Simulate the next allowance window: everything above happened BEFORE
    // this window start, so window sums reset while the ledger balance rides.
    const testDb = getTestDb();
    const nextWindowStart = new Date(Date.now() + 60 * 60 * 1000);
    const [row] = await testDb`
      SELECT * FROM fn_check_monthly_ai_budget(
        ${strangerPgId}::uuid, ${MONTHLY_AI_BUDGET_CENTS}, ${nextWindowStart}
      )
    `;
    expect(parseFloat(row.used_cents)).toBe(0);
    expect(parseFloat(row.purchased_drawn_window_cents)).toBe(0);
    expect(parseFloat(row.purchased_balance_cents)).toBe(400);
    expect(parseFloat(row.remaining_cents)).toBe(500 + 400);
    expect(row.allowed).toBe(true);
  });

  it('a refund claws back only the REMAINING balance (clamped), is idempotent, and blocklists', async () => {
    const service = createAiCreditsService();
    // The stranger bought 500 but 100 were already drawn: only 400 remain.
    await service.processRefund('txn_ai_int_2');
    expect(await aiCreditRepo.getBalanceCents(strangerPgId)).toBe(0);

    const testDb = getTestDb();
    const revokes = await testDb`
      SELECT delta_cents::TEXT FROM ai_credit_ledger
      WHERE user_id = ${strangerPgId}::uuid AND entry_type = 'revoke'
    `;
    expect(revokes).toHaveLength(1);
    expect(parseFloat(revokes[0].delta_cents)).toBe(-400);

    // Idempotent: a second delivery adds nothing.
    await service.processRefund('txn_ai_int_2');
    const revokesAfter = await testDb`
      SELECT 1 FROM ai_credit_ledger
      WHERE user_id = ${strangerPgId}::uuid AND entry_type = 'revoke'
    `;
    expect(revokesAfter).toHaveLength(1);

    // The refunder is blocked from future purchases (icon-credits pattern).
    const blocked = await testDb`
      SELECT 1 FROM purchase_blocklist WHERE user_id = ${strangerPgId}::uuid
    `;
    expect(blocked).toHaveLength(1);
    const audits = await testDb`
      SELECT 1 FROM financial_audit_log
      WHERE user_id = ${strangerPgId}::uuid
        AND event_type = 'ai_credits_revoked_refund'
    `;
    expect(audits).toHaveLength(1);

    // And a blocklisted account can no longer buy the pack.
    await expect(
      createAiCreditsService().processPurchase({
        pgUserId: strangerPgId,
        firebaseUid: stranger.uid,
        userEmail: stranger.email,
        priceId: AI_PRICE_ID,
        transactionId: 'txn_ai_int_3',
        credits: 500,
        amount: 6.99,
        currency: 'USD',
      }),
    ).rejects.toThrow('not eligible');
  });

  it("the ledger is strictly per-user: one user's pack never funds another", async () => {
    // The buyer exhausted everything above; the stranger's earlier grant must
    // never have appeared in the buyer's numbers (and vice versa).
    const buyerBudget = await aiUsageRepo.checkMonthlyBudget(
      buyerPgId,
      MONTHLY_AI_BUDGET_CENTS,
    );
    expect(buyerBudget.purchasedBalanceCents).toBe(0);
    expect(buyerBudget.allowed).toBe(false);

    // Reconciliation-style ownership lookup also refuses cross-user reads.
    expect(
      await aiCreditRepo.findPurchaseByTransactionIdForUser(
        'txn_ai_int_2',
        buyerPgId,
      ),
    ).toBeNull();
  });
});
