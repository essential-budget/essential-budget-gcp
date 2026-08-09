/**
 * Unit tests for `cancelPaddleSubscription`.
 *
 * Pin the structured-result contract that the account-deletion route
 * depends on:
 *
 *   { ok: true }                                     // success
 *   { ok: true, alreadyCanceled: true }              // Paddle says already canceled
 *   { ok: false, error: string, errorCode?: string } // any other failure
 *
 * The route hard-blocks deletion (503 PADDLE_CANCEL_FAILED) when ok is false,
 * and proceeds when ok is true. The "already canceled" sub-case is rare but
 * legitimate: a previous deletion attempt could have canceled in Paddle and
 * then failed before the local row was removed. Treating it as success here
 * avoids stranding the user.
 *
 * The Paddle SDK is mocked at the module boundary so the helper runs without
 * network access. `subscription_is_canceled_action_invalid` is the documented
 * error code Paddle returns when the subscription is already canceled
 * (Paddle docs: developer.paddle.com error reference).
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  beforeAll,
  afterAll,
  mock,
} from 'bun:test';

// Env vars the transitive imports read at module load. Values are unused
// because the real Paddle SDK is mocked away below.
process.env.PADDLE_API_KEY = process.env.PADDLE_API_KEY || 'test_key';
process.env.PADDLE_ENVIRONMENT = process.env.PADDLE_ENVIRONMENT || 'sandbox';

const cancelMock = mock<
  (id: string, opts: { effectiveFrom: string }) => Promise<unknown>
>(async () => ({}));

// `mock.module` is process-global with no unmock (D-035), so a naked stub of a
// third-party SDK silently disarms every LATER file that needs the real one -
// including paddle-api-query.test.ts, which proves what this SDK puts on the
// wire. The stub therefore SPREADS the real module and delegates back to the
// real constructor except while this file's own tests are running (the
// recipes-route flag-gate pattern).
const realSdk = { ...(await import('@paddle/paddle-node-sdk')) };
let sdkStubActive = false;

mock.module('@paddle/paddle-node-sdk', () => ({
  ...realSdk,
  Paddle: function PaddleStub(
    this: unknown,
    apiKey: string,
    options?: unknown,
  ) {
    if (!sdkStubActive) {
      return new (realSdk.Paddle as new (
        apiKey: string,
        options?: unknown,
      ) => unknown)(apiKey, options);
    }
    return { subscriptions: { cancel: cancelMock } };
  } as unknown as typeof realSdk.Paddle,
}));

const { cancelPaddleSubscription } = await import('../paddle-client');

describe('cancelPaddleSubscription', () => {
  beforeAll(() => {
    sdkStubActive = true;
  });
  afterAll(() => {
    sdkStubActive = false;
  });

  beforeEach(() => {
    cancelMock.mockReset();
  });

  it('returns { ok: true } when Paddle accepts the cancel', async () => {
    cancelMock.mockImplementation(async () => ({
      id: 'sub_123',
      status: 'canceled',
    }));

    const result = await cancelPaddleSubscription('sub_123');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.alreadyCanceled).toBeFalsy();
    }
    expect(cancelMock).toHaveBeenCalledTimes(1);
    expect(cancelMock).toHaveBeenCalledWith('sub_123', {
      effectiveFrom: 'immediately',
    });
  });

  it('returns { ok: true, alreadyCanceled: true } when Paddle says the subscription is already canceled', async () => {
    // Paddle's error code for this scenario per their docs.
    const apiError: Error & { code: string } = Object.assign(
      new Error("Action can't be performed on canceled subscription"),
      { code: 'subscription_is_canceled_action_invalid' },
    );
    cancelMock.mockImplementation(async () => {
      throw apiError;
    });

    const result = await cancelPaddleSubscription('sub_already');

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.alreadyCanceled).toBe(true);
    }
  });

  it('returns { ok: false, error } on a generic network/unknown failure', async () => {
    cancelMock.mockImplementation(async () => {
      throw new Error('ECONNRESET');
    });

    const result = await cancelPaddleSubscription('sub_net');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain('ECONNRESET');
    }
  });

  it('returns { ok: false, error, errorCode } on any other Paddle error code', async () => {
    const apiError: Error & { code: string } = Object.assign(
      new Error('Subscription is locked while renewal is processing'),
      { code: 'subscription_locked_renewal' },
    );
    cancelMock.mockImplementation(async () => {
      throw apiError;
    });

    const result = await cancelPaddleSubscription('sub_locked');

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errorCode).toBe('subscription_locked_renewal');
      expect(result.error).toContain('locked');
    }
  });
});
