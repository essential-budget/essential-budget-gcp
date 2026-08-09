/**
 * Paddle webhook: one-time purchase refunds fan out to BOTH credit systems
 * (v2 pricing D8).
 *
 * An approved `adjustment.created` refund/chargeback with no subscription_id
 * used to reach only the icon-credit processor; the "500 AI Credits" pack
 * refund must ALSO be tried (each processor is an idempotent no-op for the
 * other's transactions, so both always run). A subscription adjustment still
 * touches neither.
 *
 * The webhook signature is computed for REAL (HMAC over `ts:body` with
 * PADDLE_WEBHOOK_SECRET), so the route's verification path runs unmocked.
 *
 * Mocking follows the recipes-route pattern: mock.module SPREADS the real
 * module and gates the override on a flag flipped in afterAll, delegating
 * back to the real factory for every file that loads later (bun's
 * mock.module is process-global with no unmock - D-035).
 */

import { describe, it, expect, mock, afterAll, beforeEach } from 'bun:test';
import { createHmac } from 'node:crypto';

let refundMockActive = true;
afterAll(() => {
  refundMockActive = false;
});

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
    refundMockActive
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
    refundMockActive
      ? ({ processRefund: aiRefund } as unknown as ReturnType<
          typeof realAiCredits.createAiCreditsService
        >)
      : realAiCredits.createAiCreditsService(...args),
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

function adjustmentEvent(overrides: Record<string, unknown> = {}) {
  return {
    event_type: 'adjustment.created',
    event_id: 'evt_1',
    occurred_at: new Date().toISOString(),
    data: {
      id: 'adj_1',
      transaction_id: 'txn_refunded_1',
      subscription_id: null,
      action: 'refund',
      status: 'approved',
      ...overrides,
    },
  };
}

describe('POST /webhook adjustment.created (one-time purchase refunds)', () => {
  beforeEach(() => {
    iconRefund.mockClear();
    aiRefund.mockClear();
  });

  it('an approved one-time refund reaches BOTH the icon and AI credit processors', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(adjustmentEvent()),
    );
    expect(res.status).toBe(200);
    expect(iconRefund).toHaveBeenCalledWith('txn_refunded_1');
    expect(aiRefund).toHaveBeenCalledWith('txn_refunded_1');
  });

  it('a chargeback fans out the same way', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(adjustmentEvent({ action: 'chargeback' })),
    );
    expect(res.status).toBe(200);
    expect(iconRefund).toHaveBeenCalledTimes(1);
    expect(aiRefund).toHaveBeenCalledTimes(1);
  });

  it('an unapproved adjustment touches neither processor', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(adjustmentEvent({ status: 'pending_approval' })),
    );
    expect(res.status).toBe(200);
    expect(iconRefund).not.toHaveBeenCalled();
    expect(aiRefund).not.toHaveBeenCalled();
  });

  it('a subscription refund is not a credit refund: neither processor runs', async () => {
    const res = await subscriptionRoutes.request(
      signedRequest(adjustmentEvent({ subscription_id: 'sub_1' })),
    );
    expect(res.status).toBe(200);
    expect(iconRefund).not.toHaveBeenCalled();
    expect(aiRefund).not.toHaveBeenCalled();
  });

  it('a bad signature never reaches the handler', async () => {
    const body = JSON.stringify(adjustmentEvent());
    const res = await subscriptionRoutes.request(
      new Request('http://localhost/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Paddle-Signature': 'ts=1;h1=deadbeef',
        },
        body,
      }),
    );
    expect(res.status).toBe(400);
    expect(iconRefund).not.toHaveBeenCalled();
    expect(aiRefund).not.toHaveBeenCalled();
  });
});
