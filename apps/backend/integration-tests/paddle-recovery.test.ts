/**
 * Paddle billing recovery paths (defects D-059, D-060, D-068) against the
 * REAL database.
 *
 * The unit layer pins the policy; only a real database can prove the part
 * that costs money: that after each recovery path runs, the user is actually
 * no longer premium (or is premium again), as computed by the same
 * SubscriptionService every premium gate in the app calls.
 *
 * Covered here:
 *  1. D-059 - a `subscription.canceled` that never arrived: a locally-active
 *     Paddle subscription that Paddle reports as canceled converges through
 *     the hourly sweep, and premium is gone afterwards.
 *  2. D-059 - the sweep is DOWNGRADE-ONLY: a locally-canceled row that Paddle
 *     still lists as active is left alone, so an entitlement revoked on
 *     purpose is never handed back an hour later.
 *  3. D-059 - the rotation cursor advances over real rows and wraps at the
 *     end, against the real app_settings table.
 *  4. D-068 - an approved chargeback webhook, signed the way Paddle signs it
 *     and posted at the real route, revokes premium.
 *  5. D-068 - an approved chargeback WARNING changes nothing (no money lost
 *     yet), and an unapproved chargeback changes nothing.
 *  6. The sweep's writes are GUARDED: a user who resubscribed while the sweep
 *     was working keeps premium, because the decision was made about the
 *     subscription they replaced. This is the one that costs the most to get
 *     wrong - the cancellation chain revokes credits and tears down Plaid,
 *     and nothing puts either back.
 *  7. The persisted effect of a `past_due` convergence, and the repository
 *     contract it rests on (an omitted field is a no-op on an existing row),
 *     which only a real PostgreSQL `ON CONFLICT` can answer.
 *  8. D-068, the mirror of (2) on the OTHER leg: leg 1 replays transactions,
 *     and creating a chargeback adjustment modifies the transaction it
 *     adjusts, so the very next hourly run sees the charged-back payment in
 *     its window. Replaying it must not hand premium back - while the next
 *     period's genuine payment still must.
 *  9. D-068, a redelivered chargeback that names a subscription the customer
 *     has since replaced changes nothing on the plan they are paying for now.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { db, setUsernameForTestUser } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
// Type-only: erased at runtime, so it cannot disturb the dynamic-import order
// the rest of this file depends on.
import type { PaddleTransaction } from '../src/services/transaction-processor';
import postgres from 'postgres';

process.env.PADDLE_WEBHOOK_SECRET =
  process.env.PADDLE_WEBHOOK_SECRET || 'test-webhook-secret';

const { createSubscriptionRepository, SUBSCRIPTION_CURSOR_START } =
  await import('../src/repositories/subscription.repository');
const { createSubscriptionService } = await import(
  '../src/lib/services/subscription.service'
);
const {
  runPaddleReconciliation,
  createDefaultDependencies,
  SUBSCRIPTION_CURSOR_SETTING,
  MAX_SUBSCRIPTIONS_PER_RUN,
} = await import('../src/jobs/paddle-reconciliation.job');
const lifecycle = await import(
  '../src/services/subscription-lifecycle.service'
);
const { processTransactionCompleted } = await import(
  '../src/services/transaction-processor'
);
const { default: subscriptionRoutes } = await import(
  '../src/routes/subscription'
);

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

/** What Paddle claims each subscription id currently is, for this test run. */
const paddleStatuses = new Map<
  string,
  { status: string; currentPeriodEnd: Date | null } | null
>();

/**
 * Run the real job with the real repository and the real convergence chain;
 * only the Paddle API read is faked, because that is the one thing a test
 * cannot own.
 */
async function runSweep(
  overrides: Partial<Parameters<typeof runPaddleReconciliation>[0]> = {},
) {
  const deps = createDefaultDependencies();
  return runPaddleReconciliation({
    ...deps,
    // The transaction leg is not under test here and must not call Paddle.
    fetchTransactionsSince: async () => ({ transactions: [], hasMore: false }),
    reconcileSubscription: (params) =>
      lifecycle.reconcileSubscriptionWithPaddle(params, {
        ...lifecycle.defaultSubscriptionLifecycleDeps,
        getSubscriptionFromPaddle: async (subscriptionId: string) => {
          const remote = paddleStatuses.get(subscriptionId) ?? null;
          return remote
            ? {
                id: subscriptionId,
                status: remote.status,
                customerId: 'ctm_test',
                currentPeriodStart: null,
                currentPeriodEnd: remote.currentPeriodEnd,
                scheduledChange: null,
                canceledAt: null,
              }
            : null;
        },
      }),
    generateJobId: () => 'integration-recovery',
    ...overrides,
  });
}

/**
 * Run the REAL transaction leg (leg 1) over a fixed list of transactions:
 * the real user lookup, the real `processTransactionCompleted`, the real
 * repository. Only Paddle's transaction listing is faked, which is exactly
 * what the hourly job hands the leg.
 */
async function runTransactionLeg(transactions: PaddleTransaction[]) {
  const deps = createDefaultDependencies();
  return runPaddleReconciliation({
    ...deps,
    fetchTransactionsSince: async () => ({ transactions, hasMore: false }),
    // Leg 2 is not under test here and must not call Paddle.
    listSubscriptionsForRecheck: async () => [],
    generateJobId: () => 'integration-replay',
  });
}

/** Sign a webhook body exactly the way Paddle does (ts:body HMAC-SHA256). */
function signedWebhook(event: Record<string, unknown>): Request {
  const body = JSON.stringify(event);
  const ts = Math.floor(Date.now() / 1000).toString();
  const h1 = createHmac('sha256', process.env.PADDLE_WEBHOOK_SECRET!)
    .update(`${ts}:${body}`)
    .digest('hex');
  return new Request('http://localhost/webhook', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'Paddle-Signature': `ts=${ts};h1=${h1}`,
    },
    body,
  });
}

async function isPremium(pgUserId: string): Promise<boolean> {
  const { isPremium } =
    await createSubscriptionService().getSubscriptionStatus(pgUserId);
  return isPremium;
}

/**
 * Put the user on an active Paddle-sourced premium subscription, as a row that
 * has been on that subscription since its last payment a month ago
 * (`subscription_evidence_at`): the state every real subscriber is in between
 * billing periods, and the state the identity guard is measured against.
 */
async function makeActivePaddleSubscriber(
  pgUserId: string,
  paddleSubscriptionId: string,
  customerId: string,
  establishedAgo = '30 days',
): Promise<void> {
  await getTestDb()`
    INSERT INTO subscriptions (
      user_id, customer_id, subscription_id, status, tier, source,
      current_period_end, premium_lapsed_at, canceled_at,
      subscription_evidence_at
    ) VALUES (
      ${pgUserId}::uuid, ${customerId}, ${paddleSubscriptionId},
      'active', 'premium', 'paddle', NOW() + INTERVAL '20 days', NULL, NULL,
      NOW() - ${establishedAgo}::interval
    )
    ON CONFLICT (user_id) DO UPDATE SET
      customer_id = EXCLUDED.customer_id,
      subscription_id = EXCLUDED.subscription_id,
      status = 'active', tier = 'premium', source = 'paddle',
      current_period_end = EXCLUDED.current_period_end,
      premium_lapsed_at = NULL,
      canceled_at = NULL,
      subscription_evidence_at = EXCLUDED.subscription_evidence_at
  `;
}

describe('Paddle billing recovery (D-059, D-068)', () => {
  let lapsed: TestUser;
  let lapsedPgId: string;
  let chargebacker: TestUser;
  let chargebackerPgId: string;
  let protectedUser: TestUser;
  let protectedPgId: string;
  let resubscriber: TestUser;
  let resubscriberPgId: string;
  let redelivered: TestUser;
  let redeliveredPgId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    lapsed = await createTestUser({ displayName: 'Lost Cancellation' });
    chargebacker = await createTestUser({ displayName: 'Chargeback' });
    protectedUser = await createTestUser({ displayName: 'Revoked Already' });
    resubscriber = await createTestUser({ displayName: 'Resubscribed' });
    redelivered = await createTestUser({ displayName: 'Redelivered' });
    // The authenticated username call creates the PostgreSQL user rows.
    await setUsernameForTestUser(lapsed);
    await setUsernameForTestUser(chargebacker);
    await setUsernameForTestUser(protectedUser);
    await setUsernameForTestUser(resubscriber);
    await setUsernameForTestUser(redelivered);
    lapsedPgId = (await db.getPostgresUserId(lapsed.uid)) || '';
    chargebackerPgId = (await db.getPostgresUserId(chargebacker.uid)) || '';
    protectedPgId = (await db.getPostgresUserId(protectedUser.uid)) || '';
    resubscriberPgId = (await db.getPostgresUserId(resubscriber.uid)) || '';
    redeliveredPgId = (await db.getPostgresUserId(redelivered.uid)) || '';
    expect(lapsedPgId).not.toBe('');
    expect(chargebackerPgId).not.toBe('');
    expect(protectedPgId).not.toBe('');
    expect(resubscriberPgId).not.toBe('');
    expect(redeliveredPgId).not.toBe('');
  });

  afterAll(async () => {
    const testDb = getTestDb();
    for (const id of [
      lapsedPgId,
      chargebackerPgId,
      protectedPgId,
      resubscriberPgId,
      redeliveredPgId,
    ]) {
      if (!id) continue;
      await testDb`DELETE FROM subscriptions WHERE user_id = ${id}::uuid`;
    }
    await testDb`
      DELETE FROM app_settings
      WHERE key IN (${SUBSCRIPTION_CURSOR_SETTING}, 'paddle_last_synced_at')
    `;
    await cleanupTestUsers([
      lapsed,
      chargebacker,
      protectedUser,
      resubscriber,
      redelivered,
    ]);
    await db.close();
    if (sql) {
      await sql.end();
      sql = null;
    }
  });

  it('repairs a subscription.canceled that never arrived, and premium really goes away (D-059)', async () => {
    await makeActivePaddleSubscriber(lapsedPgId, 'sub_lost_cancel', 'ctm_lost');
    expect(await isPremium(lapsedPgId)).toBe(true);

    // Paddle canceled it; the webhook never landed.
    paddleStatuses.set('sub_lost_cancel', {
      status: 'canceled',
      currentPeriodEnd: null,
    });

    const result = await runSweep();

    expect(result.subscriptionsChecked).toBeGreaterThan(0);
    expect(result.subscriptionsConverged).toBeGreaterThan(0);
    expect(result.subscriptionsFailed).toBe(0);

    const [row] = await getTestDb()<
      Array<{ status: string; tier: string; premium_lapsed_at: Date | null }>
    >`
      SELECT status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${lapsedPgId}::uuid
    `;
    expect(row.status).toBe('canceled');
    expect(row.tier).toBe('free');
    // premium_lapsed_at is the clock the nightly Plaid reaper runs on: without
    // it, the bank connections this user is no longer paying for bill forever.
    expect(row.premium_lapsed_at).not.toBeNull();
    expect(await isPremium(lapsedPgId)).toBe(false);
  });

  it('does not cancel a customer who resubscribed while the sweep was working', async () => {
    // The sweep reads a page of up to a hundred rows and then spends one
    // Paddle round-trip per row, so a webhook can land between a row's
    // snapshot and its write. Here the user cancels sub_A and resubscribes on
    // sub_B (Paddle Billing mints a new id; a canceled subscription cannot be
    // reactivated) while the sweep is mid-page. If the write were not guarded
    // it would cancel a paying customer, revoke their credits and delete
    // every Plaid connection - and nothing puts those back.
    await makeActivePaddleSubscriber(
      resubscriberPgId,
      'sub_A',
      'ctm_resubscribe',
    );

    // The snapshot the sweep would genuinely be holding, from the real query.
    const snapshot = (
      await createSubscriptionRepository().listSubscriptionsForRecheck({
        afterId: SUBSCRIPTION_CURSOR_START,
        limit: MAX_SUBSCRIPTIONS_PER_RUN,
      })
    ).find((row) => row.pgUserId === resubscriberPgId);
    expect(snapshot?.paddleSubscriptionId).toBe('sub_A');
    expect(snapshot?.status).toBe('active');

    // Meanwhile the money lands for the NEW subscription, through the real
    // purchase handler (leg 1 of this same job replays exactly this call).
    // The payment is newer than the evidence behind sub_A, which is what
    // entitles it to move the row's identity forward.
    await processTransactionCompleted({
      transaction: {
        id: 'txn_resubscribe',
        status: 'completed',
        subscription_id: 'sub_B',
        customer_id: 'ctm_resubscribe',
        billed_at: new Date().toISOString(),
      },
      pgUserId: resubscriberPgId,
      firebaseUid: resubscriber.uid,
      userEmail: resubscriber.email,
      requestId: 'integration-resubscribe',
    });

    // The money path keeps the subscription id current, so the column can no
    // longer point at a subscription the user has already replaced.
    const [afterPayment] = await getTestDb()<
      Array<{ subscription_id: string; status: string; tier: string }>
    >`
      SELECT subscription_id, status, tier
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(afterPayment.subscription_id).toBe('sub_B');
    expect(afterPayment.status).toBe('active');

    // Paddle answers honestly about both: the old one really is canceled.
    paddleStatuses.set('sub_A', { status: 'canceled', currentPeriodEnd: null });
    paddleStatuses.set('sub_B', {
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 20 * 24 * 3600 * 1000),
    });

    const result = await runSweep({
      listSubscriptionsForRecheck: async () => [snapshot!],
    });

    expect(result.subscriptionsChecked).toBe(1);
    // Decided about sub_A, so it applies to no row: nothing converged.
    expect(result.subscriptionsConverged).toBe(0);
    expect(result.subscriptionsFailed).toBe(0);

    const [row] = await getTestDb()<
      Array<{
        subscription_id: string;
        status: string;
        tier: string;
        premium_lapsed_at: Date | null;
      }>
    >`
      SELECT subscription_id, status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(row.subscription_id).toBe('sub_B');
    expect(row.status).toBe('active');
    expect(row.tier).toBe('premium');
    expect(row.premium_lapsed_at).toBeNull();
    expect(await isPremium(resubscriberPgId)).toBe(true);

    // And the sweep is not merely deferring the damage: the next run sees the
    // current row, re-reads sub_B, and finds nothing to do.
    const second = await runSweep();
    expect(second.subscriptionsFailed).toBe(0);
    expect(await isPremium(resubscriberPgId)).toBe(true);
  });

  it('records a past_due exactly as the lost webhook would have: {past_due, free}', async () => {
    await makeActivePaddleSubscriber(
      resubscriberPgId,
      'sub_dunning',
      'ctm_dunning',
    );
    paddleStatuses.set('sub_dunning', {
      status: 'past_due',
      currentPeriodEnd: null,
    });

    await runSweep();

    const [row] = await getTestDb()<
      Array<{ status: string; tier: string; premium_lapsed_at: Date | null }>
    >`
      SELECT status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(row.status).toBe('past_due');
    // The tier really is written down to 'free', the same state
    // `subscription.updated` and `transaction.payment_failed` write. The
    // documentation says so because this assertion says so.
    expect(row.tier).toBe('free');
    expect(row.premium_lapsed_at).not.toBeNull();
    expect(await isPremium(resubscriberPgId)).toBe(false);
  });

  it('treats an omitted field as a no-op on an existing row (the upsert contract)', async () => {
    // Every column in the upsert promises "omitted means keep what is there".
    // `status` and `tier` used to break that promise silently, because their
    // INSERT value is a 'free' default that EXCLUDED then coalesces to. Only
    // a real ON CONFLICT can prove the promise now holds.
    await makeActivePaddleSubscriber(
      resubscriberPgId,
      'sub_partial',
      'ctm_partial',
    );
    const repo = createSubscriptionRepository();

    await repo.upsert({ user_id: resubscriberPgId, status: 'paused' });

    const [kept] = await getTestDb()<Array<{ status: string; tier: string }>>`
      SELECT status, tier FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(kept.status).toBe('paused');
    expect(kept.tier).toBe('premium');

    await repo.upsert({ user_id: resubscriberPgId, tier: 'free' });

    const [alsoKept] = await getTestDb()<
      Array<{ status: string; tier: string }>
    >`
      SELECT status, tier FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(alsoKept.status).toBe('paused');
    expect(alsoKept.tier).toBe('free');
  });

  it('leaves an already-revoked row alone even though Paddle still says active (D-068 protection)', async () => {
    await makeActivePaddleSubscriber(
      protectedPgId,
      'sub_revoked_locally',
      'ctm_revoked',
    );
    // Local state says the entitlement was taken away (what a chargeback does).
    await getTestDb()`
      UPDATE subscriptions SET status = 'canceled', tier = 'free'
      WHERE user_id = ${protectedPgId}::uuid
    `;
    paddleStatuses.set('sub_revoked_locally', {
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 20 * 24 * 3600 * 1000),
    });

    await runSweep();

    const [row] = await getTestDb()<Array<{ status: string; tier: string }>>`
      SELECT status, tier FROM subscriptions WHERE user_id = ${protectedPgId}::uuid
    `;
    expect(row.status).toBe('canceled');
    expect(row.tier).toBe('free');
    expect(await isPremium(protectedPgId)).toBe(false);
  });

  it('rotates its cursor over real rows and wraps at the end of the sweep', async () => {
    const settings = getTestDb();
    await settings`
      DELETE FROM app_settings WHERE key = ${SUBSCRIPTION_CURSOR_SETTING}
    `;

    // A short page (there are far fewer than MAX rows in a test database)
    // means the rotation reached the end, so the cursor resets to the start.
    await runSweep();
    const [afterShortPage] = await settings<Array<{ value: string }>>`
      SELECT value FROM app_settings WHERE key = ${SUBSCRIPTION_CURSOR_SETTING}
    `;
    expect(afterShortPage.value).toBe(SUBSCRIPTION_CURSOR_START);

    // And the page the sweep asked for is genuinely bounded.
    const repo = createSubscriptionRepository();
    const page = await repo.listSubscriptionsForRecheck({
      afterId: SUBSCRIPTION_CURSOR_START,
      limit: MAX_SUBSCRIPTIONS_PER_RUN,
    });
    expect(page.length).toBeLessThanOrEqual(MAX_SUBSCRIPTIONS_PER_RUN);
    // Every row it hands back is re-readable from Paddle and still live.
    for (const row of page) {
      expect(row.paddleSubscriptionId).toBeTruthy();
      expect(['active', 'trialing', 'past_due', 'paused']).toContain(
        row.status ?? '',
      );
    }
  });

  it('finds the local subscription behind a Paddle adjustment by either id', async () => {
    await makeActivePaddleSubscriber(
      chargebackerPgId,
      'sub_chargeback',
      'ctm_chargeback',
    );
    const repo = createSubscriptionRepository();

    const bySubscription = await repo.findByPaddleIds({
      subscriptionId: 'sub_chargeback',
    });
    expect(bySubscription?.pgUserId).toBe(chargebackerPgId);
    expect(bySubscription?.firebaseUid).toBe(chargebacker.uid);

    const byCustomer = await repo.findByPaddleIds({
      customerId: 'ctm_chargeback',
    });
    expect(byCustomer?.pgUserId).toBe(chargebackerPgId);

    expect(
      await repo.findByPaddleIds({ subscriptionId: 'sub_does_not_exist' }),
    ).toBeNull();
  });

  it('an approved chargeback webhook revokes premium (D-068)', async () => {
    await makeActivePaddleSubscriber(
      chargebackerPgId,
      'sub_chargeback',
      'ctm_chargeback',
    );
    expect(await isPremium(chargebackerPgId)).toBe(true);

    const res = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'adjustment.updated',
        event_id: 'evt_cb',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'adj_cb',
          transaction_id: 'txn_cb',
          subscription_id: 'sub_chargeback',
          customer_id: 'ctm_chargeback',
          action: 'chargeback',
          status: 'approved',
        },
      }),
    );

    expect(res.status).toBe(200);
    const [row] = await getTestDb()<Array<{ status: string; tier: string }>>`
      SELECT status, tier FROM subscriptions WHERE user_id = ${chargebackerPgId}::uuid
    `;
    expect(row.status).toBe('canceled');
    expect(row.tier).toBe('free');
    expect(await isPremium(chargebackerPgId)).toBe(false);
  });

  it('the hourly transaction replay never hands back what the chargeback took (D-068)', async () => {
    // The mirror of the sweep's downgrade-only protection, on the other leg.
    // Leg 1 replays every transaction Paddle has touched since the watermark,
    // and creating an adjustment MODIFIES the transaction it adjusts, so the
    // charged-back payment is in the very next run's window. Replaying it used
    // to upsert {active, premium} unconditionally: premium back, the Plaid
    // reaper's clock reset, and the revocation permanently undone.
    await makeActivePaddleSubscriber(
      chargebackerPgId,
      'sub_replay',
      'ctm_replay',
    );
    const paidTransaction = {
      id: 'txn_replay',
      status: 'completed',
      subscription_id: 'sub_replay',
      customer_id: 'ctm_replay',
      billed_at: new Date(Date.now() - 60 * 60 * 1000).toISOString(),
      custom_data: { firebase_uid: chargebacker.uid },
    };

    // The same replay against a live subscription is a normal grant.
    const beforeDispute = await runTransactionLeg([paidTransaction]);
    expect(beforeDispute.processed).toBe(1);
    expect(beforeDispute.failed).toBe(0);
    expect(await isPremium(chargebackerPgId)).toBe(true);

    // The customer disputes the charge and Paddle approves it.
    const res = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'adjustment.updated',
        event_id: 'evt_cb_replay',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'adj_cb_replay',
          transaction_id: 'txn_replay',
          subscription_id: 'sub_replay',
          customer_id: 'ctm_replay',
          action: 'chargeback',
          status: 'approved',
        },
      }),
    );
    expect(res.status).toBe(200);
    expect(await isPremium(chargebackerPgId)).toBe(false);

    // ... and the next hourly run replays the transaction the dispute touched.
    const afterDispute = await runTransactionLeg([paidTransaction]);
    expect(afterDispute.failed).toBe(0);
    expect(afterDispute.processed).toBe(0);
    expect(afterDispute.skipped).toBe(1);

    const [row] = await getTestDb()<
      Array<{ status: string; tier: string; premium_lapsed_at: Date | null }>
    >`
      SELECT status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${chargebackerPgId}::uuid
    `;
    expect(row.status).toBe('canceled');
    expect(row.tier).toBe('free');
    // Still stamped: the nightly Plaid reaper's clock must not be reset by a
    // replay, or the bank connections bill on indefinitely.
    expect(row.premium_lapsed_at).not.toBeNull();
    expect(await isPremium(chargebackerPgId)).toBe(false);
  });

  it('but the next period’s genuine payment does restore premium', async () => {
    // The guard is about the AGE of the money, not a blanket block. Paddle
    // does not cancel a subscription over a chargeback, so it bills again next
    // period - and that customer has paid. Locking them out of what they are
    // paying for would be the same defect pointed the other way.
    await makeActivePaddleSubscriber(
      chargebackerPgId,
      'sub_after_dispute',
      'ctm_after_dispute',
    );
    await lifecycle.applySubscriptionCanceled({
      pgUserId: chargebackerPgId,
      firebaseUid: chargebacker.uid,
      userEmail: chargebacker.email,
      requestId: 'integration-after-dispute',
    });
    // Put the revocation two hours in the past, so "before" and "after" are
    // unambiguous without depending on how fast the test runs.
    await getTestDb()`
      UPDATE subscriptions
      SET canceled_at = NOW() - INTERVAL '2 hours',
          premium_lapsed_at = NOW() - INTERVAL '2 hours'
      WHERE user_id = ${chargebackerPgId}::uuid
    `;
    expect(await isPremium(chargebackerPgId)).toBe(false);

    const staleReplay = await runTransactionLeg([
      {
        id: 'txn_disputed',
        status: 'completed',
        subscription_id: 'sub_after_dispute',
        customer_id: 'ctm_after_dispute',
        billed_at: new Date(Date.now() - 3 * 60 * 60 * 1000).toISOString(),
        custom_data: { firebase_uid: chargebacker.uid },
      },
    ]);
    expect(staleReplay.skipped).toBe(1);
    expect(await isPremium(chargebackerPgId)).toBe(false);

    const newMoney = await runTransactionLeg([
      {
        id: 'txn_next_period',
        status: 'completed',
        subscription_id: 'sub_after_dispute',
        customer_id: 'ctm_after_dispute',
        billed_at: new Date(Date.now() - 5 * 60 * 1000).toISOString(),
        custom_data: { firebase_uid: chargebacker.uid },
      },
    ]);
    expect(newMoney.processed).toBe(1);

    const [row] = await getTestDb()<
      Array<{ status: string; tier: string; premium_lapsed_at: Date | null }>
    >`
      SELECT status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${chargebackerPgId}::uuid
    `;
    expect(row.status).toBe('active');
    expect(row.tier).toBe('premium');
    expect(row.premium_lapsed_at).toBeNull();
    expect(await isPremium(chargebackerPgId)).toBe(true);
  });

  it('a replayed payment for a replaced subscription never re-points the row at it', async () => {
    // The identity guard, end to end on the real database, because getting it
    // wrong costs a paying customer their account.
    //
    // The row is live on sub_new (the customer churned and resubscribed, so
    // Paddle minted a new id). An old transaction for sub_old re-enters the
    // hourly window - creating a chargeback adjustment modifies the
    // transaction it adjusts, and the authenticated reconcile endpoint hands
    // the same processor any transaction the user names. Replaying it used to
    // overwrite subscription_id with the DEAD id, because the row was not
    // canceled and the ids differed. Leg 2 would then re-read sub_old, hear
    // `canceled` from Paddle, and run the cancellation chain under a guard
    // that matched the row it had just corrupted: owner demotions, share
    // revocations, credit revocation and every Plaid connection removed, in
    // the same hourly run, for a customer who is paying.
    await makeActivePaddleSubscriber(
      resubscriberPgId,
      'sub_new_identity',
      'ctm_identity',
    );

    const replay = await runTransactionLeg([
      {
        id: 'txn_old_identity',
        status: 'completed',
        subscription_id: 'sub_old_identity',
        customer_id: 'ctm_identity',
        // Billed a year ago: older than the evidence behind sub_new.
        billed_at: new Date(Date.now() - 365 * 24 * 3600 * 1000).toISOString(),
        custom_data: { firebase_uid: resubscriber.uid },
      },
    ]);
    expect(replay.failed).toBe(0);
    expect(replay.processed).toBe(0);
    expect(replay.skipped).toBe(1);

    const [afterReplay] = await getTestDb()<
      Array<{ subscription_id: string; status: string; tier: string }>
    >`
      SELECT subscription_id, status, tier
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(afterReplay.subscription_id).toBe('sub_new_identity');
    expect(afterReplay.status).toBe('active');
    expect(afterReplay.tier).toBe('premium');
    expect(await isPremium(resubscriberPgId)).toBe(true);

    // ...and leg 2, in the same run, has nothing to cancel: it re-reads the
    // subscription the customer is actually on, and Paddle says it is live.
    paddleStatuses.set('sub_old_identity', {
      status: 'canceled',
      currentPeriodEnd: null,
    });
    paddleStatuses.set('sub_new_identity', {
      status: 'active',
      currentPeriodEnd: new Date(Date.now() + 20 * 24 * 3600 * 1000),
    });

    const sweep = await runSweep();
    expect(sweep.subscriptionsFailed).toBe(0);

    const [afterSweep] = await getTestDb()<
      Array<{
        subscription_id: string;
        status: string;
        tier: string;
        premium_lapsed_at: Date | null;
      }>
    >`
      SELECT subscription_id, status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(afterSweep.subscription_id).toBe('sub_new_identity');
    expect(afterSweep.status).toBe('active');
    expect(afterSweep.tier).toBe('premium');
    expect(afterSweep.premium_lapsed_at).toBeNull();
    expect(await isPremium(resubscriberPgId)).toBe(true);
  });

  it('a replayed payment does not flip a lapsed subscription back to premium', async () => {
    // The same rule pointed at the entitlement rather than the identity: a
    // `past_due` row is one Paddle dunning retry away from either outcome, and
    // an old payment for that same subscription is not evidence that the
    // retry succeeded. Before the guard, the hourly replay wrote
    // {active, premium} and cleared the Plaid reaper's clock until the
    // rotation happened to re-read the row.
    await makeActivePaddleSubscriber(
      resubscriberPgId,
      'sub_dunning_replay',
      'ctm_dunning_replay',
    );
    await getTestDb()`
      UPDATE subscriptions
      SET status = 'past_due', tier = 'free',
          premium_lapsed_at = NOW() - INTERVAL '2 hours'
      WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(await isPremium(resubscriberPgId)).toBe(false);

    const staleReplay = await runTransactionLeg([
      {
        id: 'txn_before_lapse',
        status: 'completed',
        subscription_id: 'sub_dunning_replay',
        customer_id: 'ctm_dunning_replay',
        billed_at: new Date(Date.now() - 4 * 60 * 60 * 1000).toISOString(),
        custom_data: { firebase_uid: resubscriber.uid },
      },
    ]);
    expect(staleReplay.skipped).toBe(1);

    const [stillLapsed] = await getTestDb()<
      Array<{ status: string; tier: string; premium_lapsed_at: Date | null }>
    >`
      SELECT status, tier, premium_lapsed_at
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(stillLapsed.status).toBe('past_due');
    expect(stillLapsed.tier).toBe('free');
    expect(stillLapsed.premium_lapsed_at).not.toBeNull();
    expect(await isPremium(resubscriberPgId)).toBe(false);

    // The dunning retry that actually succeeds is newer than the lapse, and
    // that money does restore premium: the guard is about age, not a block.
    const recovered = await runTransactionLeg([
      {
        id: 'txn_dunning_recovered',
        status: 'completed',
        subscription_id: 'sub_dunning_replay',
        customer_id: 'ctm_dunning_replay',
        billed_at: new Date(Date.now() - 60 * 1000).toISOString(),
        custom_data: { firebase_uid: resubscriber.uid },
      },
    ]);
    expect(recovered.processed).toBe(1);
    expect(await isPremium(resubscriberPgId)).toBe(true);
  });

  it('a redelivered chargeback for a replaced subscription leaves the new one paying', async () => {
    // Paddle delivers at least once and retries a handler that threw, so an
    // approved chargeback for the OLD subscription can arrive after the
    // customer resubscribed on a new one. The row is then found by customer
    // id, and running the chain would demote owners, revoke credits and
    // delete every Plaid connection on the plan they are paying for now.
    await makeActivePaddleSubscriber(
      redeliveredPgId,
      'sub_new_plan',
      'ctm_redeliver',
    );
    expect(await isPremium(redeliveredPgId)).toBe(true);

    const res = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'adjustment.updated',
        event_id: 'evt_cb_retry',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'adj_cb_retry',
          transaction_id: 'txn_old_plan',
          subscription_id: 'sub_old_plan',
          customer_id: 'ctm_redeliver',
          action: 'chargeback',
          status: 'approved',
        },
      }),
    );

    expect(res.status).toBe(200);
    const [row] = await getTestDb()<Array<{ status: string; tier: string }>>`
      SELECT status, tier FROM subscriptions WHERE user_id = ${redeliveredPgId}::uuid
    `;
    expect(row.status).toBe('active');
    expect(row.tier).toBe('premium');
    expect(await isPremium(redeliveredPgId)).toBe(true);
  });

  it('a chargeback WARNING and an unapproved chargeback both leave premium intact', async () => {
    for (const data of [
      {
        action: 'chargeback_warning',
        status: 'approved',
      },
      {
        action: 'chargeback',
        status: 'pending_approval',
      },
    ]) {
      await makeActivePaddleSubscriber(
        chargebackerPgId,
        'sub_chargeback',
        'ctm_chargeback',
      );
      expect(await isPremium(chargebackerPgId)).toBe(true);

      const res = await subscriptionRoutes.request(
        signedWebhook({
          event_type: 'adjustment.created',
          event_id: `evt_${data.action}_${data.status}`,
          occurred_at: new Date().toISOString(),
          data: {
            id: 'adj_x',
            transaction_id: 'txn_x',
            subscription_id: 'sub_chargeback',
            customer_id: 'ctm_chargeback',
            ...data,
          },
        }),
      );

      expect(res.status).toBe(200);
      expect(await isPremium(chargebackerPgId)).toBe(true);
    }
  });
});
