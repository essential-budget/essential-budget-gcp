/**
 * Paddle webhook routing for subscription-level entitlement events
 * (defects D-059, D-068).
 *
 * Two branches the route used to get wrong:
 *
 *   - `subscription.canceled` inlined its whole consequence chain, so no
 *     other recovery path could reuse it. It now calls the one shared
 *     lifecycle service, which is what the hourly sweep also calls.
 *   - an approved `adjustment.*` tied to a subscription logged "no credit
 *     action needed" and changed nothing, so a customer who charged back a
 *     subscription payment kept premium.
 *
 * The webhook signature is computed for REAL (HMAC over `ts:body` with
 * PADDLE_WEBHOOK_SECRET), so the route's verification path runs unmocked.
 *
 * Mocking follows the recipes-route pattern: every `mock.module` SPREADS the
 * real module and gates the override on a flag that is only true while this
 * file's tests run, so later files in the shared process get the real
 * implementations back (bun's `mock.module` is process-global with no unmock,
 * D-035).
 */

import {
  describe,
  it,
  expect,
  mock,
  beforeAll,
  afterAll,
  beforeEach,
} from 'bun:test';
import { createHmac } from 'node:crypto';

let stubsActive = false;

const realLifecycle = {
  ...(await import('../../services/subscription-lifecycle.service')),
};
const realUserRepo = {
  ...(await import('../../repositories/user.repository')),
};

const applyCanceled = mock(async () => ({
  applied: true,
  creditsRevoked: 0,
  budgetsProcessed: 0,
  ownerDemotions: 0,
  sharesRevoked: 0,
  plaidRemoved: 0,
  plaidRetained: 0,
}));
const applyAdjustment = mock(async () => ({
  handled: 'canceled' as const,
  pgUserId: 'user-1',
}));

mock.module('../../services/subscription-lifecycle.service', () => ({
  ...realLifecycle,
  applySubscriptionCanceled: (
    ...args: Parameters<typeof realLifecycle.applySubscriptionCanceled>
  ) =>
    stubsActive
      ? applyCanceled()
      : realLifecycle.applySubscriptionCanceled(...args),
  applySubscriptionAdjustment: (
    ...args: Parameters<typeof realLifecycle.applySubscriptionAdjustment>
  ) =>
    stubsActive
      ? applyAdjustment()
      : realLifecycle.applySubscriptionAdjustment(...args),
}));

mock.module('../../repositories/user.repository', () => ({
  ...realUserRepo,
  createUserRepository: (
    ...args: Parameters<typeof realUserRepo.createUserRepository>
  ) =>
    stubsActive
      ? ({
          findByFirebaseUid: async () => ({
            id: 'user-1',
            eml: 'a@example.com',
          }),
        } as unknown as ReturnType<typeof realUserRepo.createUserRepository>)
      : realUserRepo.createUserRepository(...args),
}));

const realSubscriptionRepo = {
  ...(await import('../../repositories/subscription.repository')),
};
const subscriptionUpsert = mock(async (data: Record<string, unknown>) => ({
  id: 'sub-row-1',
  ...data,
}));

mock.module('../../repositories/subscription.repository', () => ({
  ...realSubscriptionRepo,
  createSubscriptionRepository: (
    ...args: Parameters<
      typeof realSubscriptionRepo.createSubscriptionRepository
    >
  ) =>
    stubsActive
      ? ({ upsert: subscriptionUpsert } as unknown as ReturnType<
          typeof realSubscriptionRepo.createSubscriptionRepository
        >)
      : realSubscriptionRepo.createSubscriptionRepository(...args),
}));

const realCredits = { ...(await import('../../services/credits.service')) };
const realAiCredits = {
  ...(await import('../../services/ai-credits.service')),
};
const iconRefund = mock(() => Promise.resolve());
const aiRefund = mock(() => Promise.resolve());

mock.module('../../services/credits.service', () => ({
  ...realCredits,
  createCreditsService: (
    ...args: Parameters<typeof realCredits.createCreditsService>
  ) =>
    stubsActive
      ? ({ processRefund: iconRefund } as unknown as ReturnType<
          typeof realCredits.createCreditsService
        >)
      : realCredits.createCreditsService(...args),
}));

mock.module('../../services/ai-credits.service', () => ({
  ...realAiCredits,
  createAiCreditsService: (
    ...args: Parameters<typeof realAiCredits.createAiCreditsService>
  ) =>
    stubsActive
      ? ({ processRefund: aiRefund } as unknown as ReturnType<
          typeof realAiCredits.createAiCreditsService
        >)
      : realAiCredits.createAiCreditsService(...args),
}));

const realLedger = {
  ...(await import('../../services/subscription-payment-ledger')),
};
const recordRefund = mock(() => Promise.resolve());

mock.module('../../services/subscription-payment-ledger', () => ({
  ...realLedger,
  recordSubscriptionRefund: (
    ...args: Parameters<typeof realLedger.recordSubscriptionRefund>
  ) =>
    stubsActive ? recordRefund() : realLedger.recordSubscriptionRefund(...args),
}));

process.env.PADDLE_WEBHOOK_SECRET =
  process.env.PADDLE_WEBHOOK_SECRET || 'test-webhook-secret';

const { default: subscriptionRoutes } = await import('../subscription');

/** Sign a webhook body exactly the way Paddle does (ts:body HMAC-SHA256). */
function signedRequest(event: Record<string, unknown>): Request {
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

function adjustmentEvent(data: Record<string, unknown>) {
  return {
    event_type: 'adjustment.created',
    event_id: 'evt_1',
    occurred_at: new Date().toISOString(),
    data: {
      id: 'adj_1',
      transaction_id: 'txn_1',
      status: 'approved',
      ...data,
    },
  };
}

describe('Paddle webhook: subscription entitlement events', () => {
  beforeAll(() => {
    stubsActive = true;
  });
  afterAll(() => {
    stubsActive = false;
  });

  beforeEach(() => {
    applyCanceled.mockClear();
    applyAdjustment.mockClear();
    iconRefund.mockClear();
    aiRefund.mockClear();
    subscriptionUpsert.mockClear();
  });

  it('transaction.payment_failed writes the same {past_due, free} state the sweep converges onto', async () => {
    // The tier is stated explicitly rather than left to the repository's
    // insert default, because on an EXISTING row an omitted field is a no-op.
    // All three paths that see a suspended subscription (this webhook,
    // `subscription.updated`, and the reconciliation sweep) must agree, or
    // the recovery job would "converge" a row onto a state no webhook writes.
    const res = await subscriptionRoutes.request(
      signedRequest({
        event_type: 'transaction.payment_failed',
        event_id: 'evt_pf',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'txn_pf',
          customer_id: 'ctm_1',
          custom_data: { firebase_uid: 'fb-1' },
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(subscriptionUpsert).toHaveBeenCalledWith({
      user_id: 'user-1',
      status: 'past_due',
      tier: 'free',
    });
  });

  it('subscription.canceled runs the one shared cancellation chain', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest({
        event_type: 'subscription.canceled',
        event_id: 'evt_c',
        occurred_at: new Date().toISOString(),
        data: {
          id: 'sub_1',
          customer_id: 'ctm_1',
          canceled_at: new Date().toISOString(),
          custom_data: { firebase_uid: 'fb-1' },
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(applyCanceled).toHaveBeenCalledTimes(1);
  });

  it('an approved subscription chargeback reaches the entitlement handler (D-068)', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(
        adjustmentEvent({
          action: 'chargeback',
          subscription_id: 'sub_1',
          customer_id: 'ctm_1',
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(applyAdjustment).toHaveBeenCalledTimes(1);
    // A subscription adjustment is never a credit-pack refund.
    expect(iconRefund).not.toHaveBeenCalled();
    expect(aiRefund).not.toHaveBeenCalled();
  });

  it('a subscription refund reaches the same handler, which makes no entitlement change', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(
        adjustmentEvent({ action: 'refund', subscription_id: 'sub_1' }),
      ),
    );

    expect(res.status).toBe(200);
    expect(applyAdjustment).toHaveBeenCalledTimes(1);
    expect(iconRefund).not.toHaveBeenCalled();
  });

  it('an unapproved subscription chargeback is not acted on', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(
        adjustmentEvent({
          action: 'chargeback',
          status: 'pending_approval',
          subscription_id: 'sub_1',
        }),
      ),
    );

    expect(res.status).toBe(200);
    expect(applyAdjustment).not.toHaveBeenCalled();
  });

  it('a one-time credit-pack refund still fans out to both credit processors', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(
        adjustmentEvent({ action: 'refund', subscription_id: null }),
      ),
    );

    expect(res.status).toBe(200);
    expect(applyAdjustment).not.toHaveBeenCalled();
    expect(iconRefund).toHaveBeenCalledWith('txn_1');
    expect(aiRefund).toHaveBeenCalledWith('txn_1');
  });

  it('a one-time credit adjustment is neither a refund nor an entitlement change', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(
        adjustmentEvent({ action: 'credit', subscription_id: null }),
      ),
    );

    expect(res.status).toBe(200);
    expect(applyAdjustment).not.toHaveBeenCalled();
    expect(iconRefund).not.toHaveBeenCalled();
  });
});
