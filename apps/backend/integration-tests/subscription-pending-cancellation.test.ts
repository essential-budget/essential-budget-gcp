/**
 * The pending-cancellation flag end to end (defect D-061), against the REAL
 * database and the REAL webhook route.
 *
 * `subscription.updated` has always computed `cancelAtPeriodEnd`, the API has
 * always serialized it, and the subscription page has always had a "Will
 * cancel on ..." row gated on it - but there was no column, so the repository
 * dropped the key, every response said `false`, and the row could not render
 * for anyone. A unit test cannot catch that class of defect: the value was
 * computed correctly at every step and simply never reached PostgreSQL.
 *
 * So each test here drives a signed Paddle webhook at the real route and then
 * asks the same `GET /api/subscription/status` the client reads. The rules
 * that CLEAR the flag live in the upsert's `ON CONFLICT` clause, and only a
 * real `ON CONFLICT` can prove them:
 *
 *   1. a scheduled cancellation is persisted and reaches the client;
 *   2. removing the scheduled change clears it (Paddle sends
 *      `subscription.updated` for the removal too);
 *   3. a write that does not mention it leaves it alone - the hourly sweep's
 *      `past_due` convergence must not quietly un-schedule a cancellation;
 *   4. moving the row onto a DIFFERENT Paddle subscription clears it, so a
 *      resubscriber is never told their fresh subscription is ending;
 *   5. the terminal `canceled` status clears it: nothing is scheduled once it
 *      has happened.
 *
 * And then the case the webhook alone cannot cover. Cancellation happens in
 * Paddle's hosted portal, so `subscription.updated` is this flag's only live
 * writer, and it is exactly the webhook class D-059/D-060 exist because it
 * gets dropped. The last two tests run the REAL hourly sweep over a real row
 * whose webhook never arrived, in both directions, and read the result back
 * over HTTP.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createHmac } from 'node:crypto';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, db, setUsernameForTestUser } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';
import postgres from 'postgres';

process.env.PADDLE_WEBHOOK_SECRET =
  process.env.PADDLE_WEBHOOK_SECRET || 'test-webhook-secret';

const { createSubscriptionRepository } = await import(
  '../src/repositories/subscription.repository'
);
const { default: subscriptionRoutes } = await import(
  '../src/routes/subscription'
);
const { runPaddleReconciliation, createDefaultDependencies } = await import(
  '../src/jobs/paddle-reconciliation.job'
);
const lifecycle = await import(
  '../src/services/subscription-lifecycle.service'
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

/**
 * `subscriptions.customer_id` is UNIQUE, so each user in this suite needs its
 * own Paddle customer - exactly as real accounts do.
 */
const CUSTOMER = {
  subscriber: 'ctm_pending_cancel_subscriber',
  resubscriber: 'ctm_pending_cancel_resubscriber',
  ender: 'ctm_pending_cancel_ender',
} as const;

/**
 * A `subscription.updated` exactly as Paddle shapes it (verified 2026-08-09,
 * https://developer.paddle.com/webhooks/subscriptions/subscription-updated):
 * `scheduled_change` is `{action, effective_at}` while a change is pending and
 * `null` once it is removed, and the subscription stays `active` throughout.
 */
async function postSubscriptionUpdated(params: {
  firebaseUid: string;
  subscriptionId: string;
  customerId: string;
  scheduledCancel: boolean;
  status?: string;
}): Promise<Response> {
  const periodEnd = new Date(Date.now() + 20 * 86_400_000).toISOString();
  return subscriptionRoutes.request(
    signedWebhook({
      event_type: 'subscription.updated',
      event_id: `evt_upd_${params.subscriptionId}_${params.scheduledCancel}`,
      occurred_at: new Date().toISOString(),
      data: {
        id: params.subscriptionId,
        status: params.status ?? 'active',
        customer_id: params.customerId,
        custom_data: { firebase_uid: params.firebaseUid },
        current_billing_period: {
          starts_at: new Date(Date.now() - 10 * 86_400_000).toISOString(),
          ends_at: periodEnd,
        },
        scheduled_change: params.scheduledCancel
          ? { action: 'cancel', effective_at: periodEnd }
          : null,
      },
    }),
  );
}

/** The stored value, read straight from the column. */
async function storedFlag(pgUserId: string): Promise<boolean | null> {
  const [row] = await getTestDb()<Array<{ cancel_at_period_end: boolean }>>`
    SELECT cancel_at_period_end FROM subscriptions WHERE user_id = ${pgUserId}::uuid
  `;
  return row ? row.cancel_at_period_end : null;
}

/**
 * Run the REAL hourly sweep over ONE real row: the real page query (so the
 * statement really does carry `cancel_at_period_end`), the real convergence
 * policy and the real guarded upsert. Only the Paddle API read is faked,
 * because that is the one thing a test cannot own.
 *
 * The page is narrowed to the row under test because the rotation reads a
 * shared development database: another suite's leftover subscription would
 * otherwise decide whether this row is on the first page.
 */
async function runSweepFor(
  pgUserId: string,
  paddle: { status: string; scheduledCancel: boolean },
) {
  const deps = createDefaultDependencies();
  return runPaddleReconciliation({
    ...deps,
    // The transaction leg is not under test here and must not call Paddle.
    fetchTransactionsSince: async () => ({ transactions: [], hasMore: false }),
    listSubscriptionsForRecheck: async () => {
      const page = await createSubscriptionRepository({
        suppressEvents: true,
      }).listSubscriptionsForRecheck({
        afterId: '00000000-0000-0000-0000-000000000000',
        limit: 500,
      });
      return page.filter((row) => row.pgUserId === pgUserId);
    },
    reconcileSubscription: (params) =>
      lifecycle.reconcileSubscriptionWithPaddle(params, {
        ...lifecycle.defaultSubscriptionLifecycleDeps,
        getSubscriptionFromPaddle: async (subscriptionId: string) => ({
          id: subscriptionId,
          status: paddle.status,
          customerId: 'ctm_test',
          currentPeriodStart: null,
          currentPeriodEnd: null,
          // Exactly Paddle's shape: `scheduled_change` is an object while a
          // change is pending and null once it is removed.
          scheduledChange: paddle.scheduledCancel
            ? {
                action: 'cancel',
                effectiveAt: new Date(
                  Date.now() + 20 * 86_400_000,
                ).toISOString(),
              }
            : null,
          canceledAt: null,
        }),
      }),
    generateJobId: () => 'integration-pending-cancel',
  });
}

/** The entitlement columns a flag-only write must leave exactly as they were. */
async function storedEntitlement(
  pgUserId: string,
): Promise<{ status: string; tier: string }> {
  const [row] = await getTestDb()<Array<{ status: string; tier: string }>>`
    SELECT status, tier FROM subscriptions WHERE user_id = ${pgUserId}::uuid
  `;
  return row;
}

/** What the client actually receives, over real HTTP with a real token. */
async function apiFlag(user: TestUser): Promise<boolean | undefined> {
  const response = await apiRequest<{ cancelAtPeriodEnd?: boolean }>({
    method: 'GET',
    path: '/api/subscription/status',
    user,
    testName: 'subscription-status-cancel-at-period-end',
  });
  expect(response.status).toBe(200);
  return response.data?.cancelAtPeriodEnd;
}

describe('Pending cancellation persists end to end (D-061)', () => {
  let subscriber: TestUser;
  let subscriberPgId: string;
  let resubscriber: TestUser;
  let resubscriberPgId: string;
  let ender: TestUser;
  let enderPgId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();
    subscriber = await createTestUser({ displayName: 'Scheduled Cancel' });
    resubscriber = await createTestUser({ displayName: 'Resubscribed' });
    ender = await createTestUser({ displayName: 'Cancellation Executed' });
    // The authenticated username call creates the PostgreSQL user rows.
    await setUsernameForTestUser(subscriber);
    await setUsernameForTestUser(resubscriber);
    await setUsernameForTestUser(ender);
    subscriberPgId = (await db.getPostgresUserId(subscriber.uid)) || '';
    resubscriberPgId = (await db.getPostgresUserId(resubscriber.uid)) || '';
    enderPgId = (await db.getPostgresUserId(ender.uid)) || '';
    expect(subscriberPgId).not.toBe('');
    expect(resubscriberPgId).not.toBe('');
    expect(enderPgId).not.toBe('');
  });

  afterAll(async () => {
    const testDb = getTestDb();
    for (const id of [subscriberPgId, resubscriberPgId, enderPgId]) {
      if (!id) continue;
      await testDb`DELETE FROM subscriptions WHERE user_id = ${id}::uuid`;
    }
    await cleanupTestUsers([subscriber, resubscriber, ender]);
    await testDb.end();
    sql = null;
    await db.close();
  });

  it('persists a scheduled cancellation and serves it to the client', async () => {
    const created = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'subscription.created',
        event_id: 'evt_created_pending_cancel',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'sub_pending_cancel',
          status: 'active',
          customer_id: CUSTOMER.subscriber,
          custom_data: { firebase_uid: subscriber.uid },
          current_billing_period: {
            starts_at: new Date().toISOString(),
            ends_at: new Date(Date.now() + 20 * 86_400_000).toISOString(),
          },
        },
      }),
    );
    expect(created.status).toBe(200);
    // A brand-new subscription has no scheduled change.
    expect(await storedFlag(subscriberPgId)).toBe(false);

    const updated = await postSubscriptionUpdated({
      firebaseUid: subscriber.uid,
      subscriptionId: 'sub_pending_cancel',
      customerId: CUSTOMER.subscriber,
      scheduledCancel: true,
    });
    expect(updated.status).toBe(200);

    expect(await storedFlag(subscriberPgId)).toBe(true);
    // The whole point of the defect: the value has to survive all the way to
    // the payload the "Will cancel on ..." row is gated on.
    expect(await apiFlag(subscriber)).toBe(true);
  });

  it('leaves it alone when a write does not mention it', async () => {
    // The hourly sweep's past_due convergence writes only status and tier.
    // Treating an omitted flag as "no cancellation scheduled" would silently
    // un-schedule a cancellation the user asked for.
    const repo = createSubscriptionRepository({ suppressEvents: true });
    await repo.upsert({
      user_id: subscriberPgId,
      status: 'past_due',
      tier: 'free',
    });

    expect(await storedFlag(subscriberPgId)).toBe(true);
  });

  it('clears it when Paddle removes the scheduled change', async () => {
    const res = await postSubscriptionUpdated({
      firebaseUid: subscriber.uid,
      subscriptionId: 'sub_pending_cancel',
      customerId: CUSTOMER.subscriber,
      scheduledCancel: false,
    });
    expect(res.status).toBe(200);

    expect(await storedFlag(subscriberPgId)).toBe(false);
    expect(await apiFlag(subscriber)).toBe(false);
  });

  it('repairs a scheduled cancellation whose webhook never arrived (D-061)', async () => {
    // The state this suite leaves the subscriber in: active, no scheduled
    // change recorded. Now the customer cancels in Paddle's portal and the
    // `subscription.updated` webhook is lost - the only writer this flag had.
    // Paddle still reports the subscription as `active` while the
    // cancellation is merely scheduled, so status agrees and nothing but the
    // sweep's own read of `scheduled_change` can tell the difference.
    expect(await storedFlag(subscriberPgId)).toBe(false);

    const result = await runSweepFor(subscriberPgId, {
      status: 'active',
      scheduledCancel: true,
    });

    expect(result.subscriptionsChecked).toBe(1);
    expect(result.subscriptionsConverged).toBe(1);
    expect(await storedFlag(subscriberPgId)).toBe(true);
    expect(await apiFlag(subscriber)).toBe(true);
    // A display fact, not an entitlement: the sweep may not move either.
    expect(await storedEntitlement(subscriberPgId)).toEqual({
      status: 'active',
      tier: 'premium',
    });
  });

  it('clears one whose removal webhook never arrived, and stops there', async () => {
    // The mirror case: the customer changed their mind in Paddle's portal and
    // that webhook was lost too. Left alone, a paying subscriber reads "Will
    // cancel on ..." forever.
    expect(await storedFlag(subscriberPgId)).toBe(true);

    const result = await runSweepFor(subscriberPgId, {
      status: 'active',
      scheduledCancel: false,
    });

    expect(result.subscriptionsConverged).toBe(1);
    expect(await storedFlag(subscriberPgId)).toBe(false);
    expect(await apiFlag(subscriber)).toBe(false);

    // And once it agrees, the sweep stops writing: an equal flag must not buy
    // a write and an SSE event on every subscriber, every hour.
    const second = await runSweepFor(subscriberPgId, {
      status: 'active',
      scheduledCancel: false,
    });
    expect(second.subscriptionsChecked).toBe(1);
    expect(second.subscriptionsConverged).toBe(0);
  });

  it('clears it when the row moves to a different Paddle subscription', async () => {
    // Paddle Billing cannot reactivate a canceled subscription, so a
    // resubscribe arrives as a NEW id. Inheriting the old plan's scheduled
    // cancellation would tell a fresh paying subscriber they are about to be
    // canceled - the mirror image of the defect being fixed.
    await postSubscriptionUpdated({
      firebaseUid: resubscriber.uid,
      subscriptionId: 'sub_first_plan',
      customerId: CUSTOMER.resubscriber,
      scheduledCancel: true,
    });
    expect(await storedFlag(resubscriberPgId)).toBe(true);

    const created = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'subscription.created',
        event_id: 'evt_created_resubscribe',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'sub_second_plan',
          status: 'active',
          customer_id: CUSTOMER.resubscriber,
          custom_data: { firebase_uid: resubscriber.uid },
          current_billing_period: {
            starts_at: new Date().toISOString(),
            ends_at: new Date(Date.now() + 30 * 86_400_000).toISOString(),
          },
        },
      }),
    );
    expect(created.status).toBe(200);

    const [row] = await getTestDb()<
      Array<{ subscription_id: string; cancel_at_period_end: boolean }>
    >`
      SELECT subscription_id, cancel_at_period_end
      FROM subscriptions WHERE user_id = ${resubscriberPgId}::uuid
    `;
    expect(row.subscription_id).toBe('sub_second_plan');
    expect(row.cancel_at_period_end).toBe(false);
    expect(await apiFlag(resubscriber)).toBe(false);
  });

  it('clears it once the cancellation has actually happened', async () => {
    await postSubscriptionUpdated({
      firebaseUid: ender.uid,
      subscriptionId: 'sub_ending',
      customerId: CUSTOMER.ender,
      scheduledCancel: true,
    });
    expect(await storedFlag(enderPgId)).toBe(true);

    // The scheduled change executed: Paddle sends subscription.canceled, and
    // the shared cancellation chain records the terminal status. Nothing is
    // pending after that, so the flag must not outlive the subscription.
    const canceled = await subscriptionRoutes.request(
      signedWebhook({
        event_type: 'subscription.canceled',
        event_id: 'evt_canceled_pending',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'sub_ending',
          status: 'canceled',
          customer_id: CUSTOMER.ender,
          canceled_at: new Date().toISOString(),
          custom_data: { firebase_uid: ender.uid },
        },
      }),
    );
    expect(canceled.status).toBe(200);

    expect(await storedFlag(enderPgId)).toBe(false);
    expect(await apiFlag(ender)).toBe(false);
  });
});
