/**
 * Unit tests for the exported handleItemWebhook routing.
 *
 * Pinning: each ITEM webhook code routes to the right repository action with
 * the right field extraction. Codes specifically covered (per the
 * 2026-05-08 follow-up review):
 *
 *   PENDING_DISCONNECT (US/CA) → uses `disconnect_time`, creates
 *     plaid_consent_expiring notification.
 *   USER_ACCOUNT_REVOKED → uses `account_id`, calls
 *     deleteAccountByPlaidAccountId, publishes a Plaid SSE event.
 *
 * The tests mock the repositories and the SSE publisher with bun:test's
 * mock.module so the handler runs without DB or network access.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterEach,
  mock,
  spyOn,
} from 'bun:test';

// Env vars the transitive imports (db/config, env config, redis) read at
// module load. We don't actually use the values; setting them avoids the
// `getRequiredEnv` throws that would block module loading.
process.env.FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || 'test-project';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://localhost:5432/unused';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
// Force NODE_ENV=development + PLAID_ENV=sandbox so the route's signature
// check is skipped. Lets the schema-validation tests below exercise the
// post-signature path without signing the payload.
process.env.NODE_ENV = 'development';
process.env.PLAID_ENV = process.env.PLAID_ENV || 'sandbox';
process.env.PORT = process.env.PORT || '3456';

// Mock factory hoisting: bun:test does not hoist mocks the way vitest does,
// so we declare the mock functions first and reference them inside the
// mock.module factories. The mocks are reset in beforeEach. Each mock is
// typed with the real call signature so `mock.calls[i]` is a typed tuple
// the test can destructure without index-of-empty-tuple errors.
const updateItemStatus = mock<
  (pgUserId: string, itemId: string, status: string) => Promise<void>
>(async () => undefined);
const deleteAccountByPlaidAccountId = mock<
  (
    pgUserId: string,
    internalItemId: string,
    plaidAccountId: string,
  ) => Promise<{ deleted: boolean; budgetAccountId: string | null }>
>(async () => ({ deleted: true, budgetAccountId: null }));

const createPlaidReauthNotification = mock<
  (
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    reason: 'login_required' | 'permission_revoked' | 'connection_ended',
    firebaseUid?: string,
  ) => Promise<void>
>(async () => undefined);
const createPlaidConsentExpiringNotification = mock<
  (
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    expirationDate: Date | undefined,
    firebaseUid?: string,
  ) => Promise<void>
>(async () => undefined);
const createPlaidConnectionRestoredNotification = mock<
  (
    pgUserId: string,
    itemId: string,
    institutionName: string | null,
    firebaseUid?: string,
  ) => Promise<void>
>(async () => undefined);

const publishPlaidEvent = mock<(event: unknown) => Promise<void>>(
  async () => undefined,
);
const transactionRunner = mock<
  (fn: (tx: unknown) => Promise<void>) => Promise<void>
>(async (fn) => {
  // Pass-through: the handler is under test, the transaction wrapper itself isn't.
  await fn({});
});

// Stub for the route handler's getItemByPlaidItemIdForWebhook lookup.
// Default to "item not found" so the route exits early; specific tests
// override per-call when they want a successful match.
const getItemByPlaidItemIdForWebhook = mock<
  (plaidItemId: string) => Promise<unknown | null>
>(async () => null);

mock.module('../../../repositories/plaid.repository', () => ({
  createPlaidRepository: () => ({
    updateItemStatus,
    deleteAccountByPlaidAccountId,
    getItemByPlaidItemIdForWebhook,
  }),
}));

mock.module('../../../repositories/notification.repository', () => ({
  createNotificationRepository: () => ({
    createPlaidReauthNotification,
    createPlaidConsentExpiringNotification,
    createPlaidConnectionRestoredNotification,
  }),
}));

mock.module('../../../services/PlaidEventPublisher', () => ({
  publishPlaidEvent,
  createPlaidItemUpdatedEvent: (
    firebaseUid: string,
    itemId: string,
    status: string,
  ) => ({
    firebaseUid,
    itemId,
    status,
  }),
  createPlaidItemDeletedEvent: (firebaseUid: string, itemId: string) => ({
    firebaseUid,
    itemId,
  }),
}));

// The route resolves the Firebase UID for SSE routing through the user
// repository. Unlike the mocks above, this module is used for real by other
// files in the shared unit process, so the mock spreads the real module and
// delegates back to it unless a test in THIS file opts in (the D-034/D-035
// cross-file mock-pollution pattern).
const realUserRepository = await import(
  '../../../repositories/user.repository'
);
let stubGetFirebaseUid: ((pgUserId: string) => Promise<string | null>) | null =
  null;

mock.module('../../../repositories/user.repository', () => ({
  ...realUserRepository,
  createUserRepository: (
    ...args: Parameters<typeof realUserRepository.createUserRepository>
  ) =>
    stubGetFirebaseUid
      ? ({ getFirebaseUid: stubGetFirebaseUid } as unknown as ReturnType<
          typeof realUserRepository.createUserRepository
        >)
      : realUserRepository.createUserRepository(...args),
}));

mock.module('../../../db/config', () => ({
  transaction: transactionRunner,
  // sql / checkConnection / closeConnection are unused by handleItemWebhook
  // but exported alongside `transaction`. Provide harmless stubs so the
  // module's named imports resolve without evaluating the real config (which
  // requires DATABASE_URL).
  sql: undefined,
  checkConnection: async () => true,
  closeConnection: async () => undefined,
}));

const { handleItemWebhook, default: plaidWebhookApp } = await import(
  '../plaid.webhook'
);

const ITEM = {
  id: 'item-uuid',
  user_id: 'user-uuid',
  plaid_item_id: 'plaid-item-id',
  institution_name: 'Chase',
  status: 'active',
};
const PG_USER = 'user-uuid';
const FIREBASE_UID = 'firebase-uid';

function baseBody(overrides: Record<string, unknown> = {}) {
  return {
    webhook_type: 'ITEM',
    webhook_code: 'PLACEHOLDER',
    item_id: 'plaid-item-id',
    ...overrides,
  };
}

describe('handleItemWebhook', () => {
  beforeEach(() => {
    updateItemStatus.mockClear();
    deleteAccountByPlaidAccountId.mockClear();
    createPlaidReauthNotification.mockClear();
    createPlaidConsentExpiringNotification.mockClear();
    createPlaidConnectionRestoredNotification.mockClear();
    publishPlaidEvent.mockClear();
    transactionRunner.mockClear();
    deleteAccountByPlaidAccountId.mockImplementation(async () => ({
      deleted: true,
      budgetAccountId: null,
    }));
  });

  describe('PENDING_DISCONNECT (US/CA 7-day warning)', () => {
    it('uses disconnect_time and creates a plaid_consent_expiring notification', async () => {
      const disconnectAt = '2026-05-15T00:00:00.000Z';
      await handleItemWebhook(
        'PENDING_DISCONNECT',
        ITEM,
        baseBody({
          webhook_code: 'PENDING_DISCONNECT',
          disconnect_time: disconnectAt,
          reason: 'reauthorization_required',
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(createPlaidConsentExpiringNotification).toHaveBeenCalledTimes(1);
      const args = createPlaidConsentExpiringNotification.mock.calls[0];
      // (pgUserId, itemId, institutionName, expirationDate, firebaseUid)
      expect(args[0]).toBe(PG_USER);
      expect(args[1]).toBe(ITEM.id);
      expect(args[2]).toBe('Chase');
      expect(args[3]).toBeInstanceOf(Date);
      expect((args[3] as Date).toISOString()).toBe(disconnectAt);
      expect(args[4]).toBe(FIREBASE_UID);

      // Item status doesn't change for the 7-day warning.
      expect(updateItemStatus).not.toHaveBeenCalled();
    });

    it('handles missing disconnect_time by omitting expirationDate', async () => {
      await handleItemWebhook(
        'PENDING_DISCONNECT',
        ITEM,
        baseBody({ webhook_code: 'PENDING_DISCONNECT' }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(createPlaidConsentExpiringNotification).toHaveBeenCalledTimes(1);
      const args = createPlaidConsentExpiringNotification.mock.calls[0];
      expect(args[3]).toBeUndefined();
    });

    it('handles a malformed disconnect_time by dropping the timestamp without throwing (KEEP 5)', async () => {
      // Defense-in-depth: the route-level schema rejects malformed
      // strings, but if a future change bypasses the schema or Plaid's
      // format drifts, the handler must not throw RangeError on
      // `.toISOString()`. The notification is still saved with no
      // timestamp so the user is not silently denied the warning.
      const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await handleItemWebhook(
          'PENDING_DISCONNECT',
          ITEM,
          baseBody({
            webhook_code: 'PENDING_DISCONNECT',
            disconnect_time: 'not a date',
          }),
          PG_USER,
          FIREBASE_UID,
        );

        expect(createPlaidConsentExpiringNotification).toHaveBeenCalledTimes(1);
        const args = createPlaidConsentExpiringNotification.mock.calls[0];
        expect(args[3]).toBeUndefined();

        // Structured warn log emitted with field metadata so monitoring
        // can surface schema drift.
        const malformedCall = warnSpy.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('Malformed date field'),
        );
        expect(malformedCall).toBeDefined();
        const meta = malformedCall?.[1] as Record<string, unknown> | undefined;
        expect(meta?.field).toBe('disconnect_time');
        expect(meta?.webhookCode).toBe('PENDING_DISCONNECT');
        expect(meta?.itemId).toBe(ITEM.id);
        expect(meta?.received).toBe('not a date');
      } finally {
        warnSpy.mockRestore();
      }
    });
  });

  describe('PENDING_EXPIRATION (UK/EU 7-day warning, parity)', () => {
    it('uses consent_expiration_time and creates the same notification type as PENDING_DISCONNECT', async () => {
      const expireAt = '2026-05-15T00:00:00.000Z';
      await handleItemWebhook(
        'PENDING_EXPIRATION',
        ITEM,
        baseBody({
          webhook_code: 'PENDING_EXPIRATION',
          consent_expiration_time: expireAt,
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(createPlaidConsentExpiringNotification).toHaveBeenCalledTimes(1);
      const args = createPlaidConsentExpiringNotification.mock.calls[0];
      expect((args[3] as Date).toISOString()).toBe(expireAt);
    });
  });

  describe('USER_ACCOUNT_REVOKED', () => {
    it('routes account_id to deleteAccountByPlaidAccountId and publishes SSE on success', async () => {
      await handleItemWebhook(
        'USER_ACCOUNT_REVOKED',
        ITEM,
        baseBody({
          webhook_code: 'USER_ACCOUNT_REVOKED',
          account_id: 'plaid-account-id',
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(deleteAccountByPlaidAccountId).toHaveBeenCalledTimes(1);
      const args = deleteAccountByPlaidAccountId.mock.calls[0];
      // (pgUserId, internalItemId, plaidAccountId)
      expect(args[0]).toBe(PG_USER);
      expect(args[1]).toBe(ITEM.id);
      expect(args[2]).toBe('plaid-account-id');

      // SSE publish only fires when the row was actually deleted.
      expect(publishPlaidEvent).toHaveBeenCalledTimes(1);
    });

    it('skips cleanup when account_id is missing from the webhook body', async () => {
      await handleItemWebhook(
        'USER_ACCOUNT_REVOKED',
        ITEM,
        baseBody({ webhook_code: 'USER_ACCOUNT_REVOKED' }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(deleteAccountByPlaidAccountId).not.toHaveBeenCalled();
      expect(publishPlaidEvent).not.toHaveBeenCalled();
    });

    it('does not publish SSE when no row was deleted (already-revoked or unknown account)', async () => {
      deleteAccountByPlaidAccountId.mockImplementationOnce(async () => ({
        deleted: false,
        budgetAccountId: null,
      }));

      await handleItemWebhook(
        'USER_ACCOUNT_REVOKED',
        ITEM,
        baseBody({
          webhook_code: 'USER_ACCOUNT_REVOKED',
          account_id: 'unknown-plaid-account-id',
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(deleteAccountByPlaidAccountId).toHaveBeenCalledTimes(1);
      expect(publishPlaidEvent).not.toHaveBeenCalled();
    });
  });

  describe('USER_PERMISSION_REVOKED (item-level)', () => {
    it('marks item disabled and creates a permission_revoked reauth notification', async () => {
      await handleItemWebhook(
        'USER_PERMISSION_REVOKED',
        ITEM,
        baseBody({ webhook_code: 'USER_PERMISSION_REVOKED' }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(updateItemStatus).toHaveBeenCalledTimes(1);
      expect(updateItemStatus.mock.calls[0]).toEqual([
        PG_USER,
        ITEM.id,
        'disabled',
      ]);

      expect(createPlaidReauthNotification).toHaveBeenCalledTimes(1);
      const args = createPlaidReauthNotification.mock.calls[0];
      // (pgUserId, itemId, institutionName, reason, firebaseUid)
      expect(args[3]).toBe('permission_revoked');
    });
  });

  describe('ERROR (KEEP 8: full error_code mapping)', () => {
    it('maps ITEM_LOGIN_REQUIRED to requires_update + login_required notification (regression)', async () => {
      await handleItemWebhook(
        'ERROR',
        ITEM,
        baseBody({
          webhook_code: 'ERROR',
          error: {
            error_code: 'ITEM_LOGIN_REQUIRED',
            error_type: 'ITEM_ERROR',
          },
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(updateItemStatus.mock.calls[0]).toEqual([
        PG_USER,
        ITEM.id,
        'requires_update',
      ]);
      expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
        'login_required',
      );
    });

    it('maps INVALID_CREDENTIALS to requires_update (recoverable via Link update mode)', async () => {
      await handleItemWebhook(
        'ERROR',
        ITEM,
        baseBody({
          webhook_code: 'ERROR',
          error: {
            error_code: 'INVALID_CREDENTIALS',
            error_type: 'ITEM_ERROR',
          },
        }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(updateItemStatus.mock.calls[0]).toEqual([
        PG_USER,
        ITEM.id,
        'requires_update',
      ]);
      expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
        'login_required',
      );
    });

    it('maps PASSWORD_RESET_REQUIRED to requires_update', async () => {
      await handleItemWebhook(
        'ERROR',
        ITEM,
        baseBody({
          webhook_code: 'ERROR',
          error: {
            error_code: 'PASSWORD_RESET_REQUIRED',
            error_type: 'ITEM_ERROR',
          },
        }),
        PG_USER,
        FIREBASE_UID,
      );
      expect(updateItemStatus.mock.calls[0][2]).toBe('requires_update');
    });

    // A terminal code is not automatically a revocation. Reporting
    // ITEM_LOCKED as "Bank Access Revoked" told the user to re-grant a
    // permission they never withdrew, at a bank screen that has no such
    // setting.
    it.each([
      'ITEM_LOCKED',
      'ITEM_NOT_SUPPORTED',
      'NO_ACCOUNTS',
      'PRODUCT_NOT_ENABLED',
    ])(
      'maps the terminal code %s to disabled + connection_ended',
      async (code) => {
        await handleItemWebhook(
          'ERROR',
          ITEM,
          baseBody({
            webhook_code: 'ERROR',
            error: { error_code: code, error_type: 'ITEM_ERROR' },
          }),
          PG_USER,
          FIREBASE_UID,
        );

        expect(updateItemStatus.mock.calls[0]).toEqual([
          PG_USER,
          ITEM.id,
          'disabled',
        ]);
        expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
          'connection_ended',
        );
      },
    );

    it('maps ACCESS_NOT_GRANTED to disabled + permission_revoked, the one terminal code that really is a withdrawn permission', async () => {
      await handleItemWebhook(
        'ERROR',
        ITEM,
        baseBody({
          webhook_code: 'ERROR',
          error: { error_code: 'ACCESS_NOT_GRANTED', error_type: 'ITEM_ERROR' },
        }),
        PG_USER,
        FIREBASE_UID,
      );
      expect(updateItemStatus.mock.calls[0][2]).toBe('disabled');
      expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
        'permission_revoked',
      );
    });

    it('falls back to requires_update for an unknown ITEM_ERROR code, still logging the drift (D-064)', async () => {
      // The map covers Plaid's whole documented ITEM_ERROR vocabulary, so an
      // unmapped code means Plaid added one. Dropping it silently leaves the
      // user with no prompt and a link that only fails at sync time, which is
      // the same silent-loss shape D-064 exists to remove.
      const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await handleItemWebhook(
          'ERROR',
          ITEM,
          baseBody({
            webhook_code: 'ERROR',
            error: {
              error_code: 'BRAND_NEW_PLAID_CODE',
              error_type: 'ITEM_ERROR',
            },
          }),
          PG_USER,
          FIREBASE_UID,
        );

        expect(updateItemStatus.mock.calls[0]).toEqual([
          PG_USER,
          ITEM.id,
          'requires_update',
        ]);
        expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
          'login_required',
        );

        const unmappedCall = warnSpy.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('unmapped error_code'),
        );
        expect(unmappedCall).toBeDefined();
        const meta = unmappedCall?.[1] as Record<string, unknown> | undefined;
        expect(meta?.errorCode).toBe('BRAND_NEW_PLAID_CODE');
        expect(meta?.errorType).toBe('ITEM_ERROR');
        expect(meta?.itemId).toBe(ITEM.id);
        expect(meta?.fallbackStatus).toBe('requires_update');
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('does NOT touch the item for an unknown code of a non-item error_type', async () => {
      // INSTITUTION_ERROR / API_ERROR / RATE_LIMIT_EXCEEDED are Plaid-side or
      // transient: blocking the user's syncs on one would be a worse bug than
      // the silence it replaces.
      const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await handleItemWebhook(
          'ERROR',
          ITEM,
          baseBody({
            webhook_code: 'ERROR',
            error: {
              error_code: 'INSTITUTION_DOWN',
              error_type: 'INSTITUTION_ERROR',
            },
          }),
          PG_USER,
          FIREBASE_UID,
        );

        expect(updateItemStatus).not.toHaveBeenCalled();
        expect(createPlaidReauthNotification).not.toHaveBeenCalled();
        const meta = warnSpy.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('unmapped error_code'),
        )?.[1] as Record<string, unknown> | undefined;
        expect(meta?.fallbackStatus).toBeNull();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it.each(['PRODUCT_NOT_READY', 'INSTANT_MATCH_FAILED'])(
      'leaves the item alone for the documented in-progress code %s',
      async (errorCode) => {
        const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
        try {
          await handleItemWebhook(
            'ERROR',
            ITEM,
            baseBody({
              webhook_code: 'ERROR',
              error: { error_code: errorCode, error_type: 'ITEM_ERROR' },
            }),
            PG_USER,
            FIREBASE_UID,
          );

          expect(updateItemStatus).not.toHaveBeenCalled();
          expect(createPlaidReauthNotification).not.toHaveBeenCalled();
        } finally {
          warnSpy.mockRestore();
        }
      },
    );

    it('handles ERROR with no error object (no mutation, structured warn)', async () => {
      const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
      try {
        await handleItemWebhook(
          'ERROR',
          ITEM,
          baseBody({ webhook_code: 'ERROR' }),
          PG_USER,
          FIREBASE_UID,
        );
        expect(updateItemStatus).not.toHaveBeenCalled();
        const unmappedCall = warnSpy.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('unmapped error_code'),
        );
        expect(unmappedCall).toBeDefined();
      } finally {
        warnSpy.mockRestore();
      }
    });

    it('is safe to replay: a redelivered ERROR converges on the same state', async () => {
      // The 500 below asks Plaid to redeliver, which is only correct because
      // every write here is idempotent (status set to a value, notification
      // behind a partial unique index).
      for (let attempt = 0; attempt < 2; attempt++) {
        await handleItemWebhook(
          'ERROR',
          ITEM,
          baseBody({
            webhook_code: 'ERROR',
            error: {
              error_code: 'ITEM_LOGIN_REQUIRED',
              error_type: 'ITEM_ERROR',
            },
          }),
          PG_USER,
          FIREBASE_UID,
        );
      }

      expect(updateItemStatus.mock.calls).toEqual([
        [PG_USER, ITEM.id, 'requires_update'],
        [PG_USER, ITEM.id, 'requires_update'],
      ]);
      expect(createPlaidReauthNotification.mock.calls[0][3]).toBe(
        'login_required',
      );
      expect(createPlaidReauthNotification.mock.calls[1][3]).toBe(
        'login_required',
      );
    });
  });

  describe('LOGIN_REPAIRED (self-heal)', () => {
    it('marks item active and creates a connection-restored notification', async () => {
      await handleItemWebhook(
        'LOGIN_REPAIRED',
        ITEM,
        baseBody({ webhook_code: 'LOGIN_REPAIRED' }),
        PG_USER,
        FIREBASE_UID,
      );

      expect(updateItemStatus).toHaveBeenCalledTimes(1);
      expect(updateItemStatus.mock.calls[0]).toEqual([
        PG_USER,
        ITEM.id,
        'active',
      ]);
      expect(createPlaidConnectionRestoredNotification).toHaveBeenCalledTimes(
        1,
      );
    });
  });
});

describe('POST /api/webhooks/plaid (route handler, KEEP 7)', () => {
  // The route runs in dev/sandbox so signature verification is skipped;
  // these tests exercise the post-signature schema-validation branch.

  it('returns 422 when the payload is missing a required field', async () => {
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const response = await plaidWebhookApp.request('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Missing webhook_type -- Zod required-field failure.
        body: JSON.stringify({
          webhook_code: 'PENDING_DISCONNECT',
          item_id: 'plaid-item-id',
        }),
      });
      expect(response.status).toBe(422);
      const body = await response.json();
      expect(body).toEqual({ error: 'Invalid webhook payload' });

      // Structured warn log emitted with metadata for monitoring.
      const schemaCall = warnSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'string' &&
          call[0].includes('Schema validation failed'),
      );
      expect(schemaCall).toBeDefined();
      const meta = schemaCall?.[1] as Record<string, unknown> | undefined;
      expect(meta?.webhookCode).toBe('PENDING_DISCONNECT');
      expect(Array.isArray(meta?.issues)).toBe(true);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('returns 422 when the payload is not valid JSON', async () => {
    const warnSpy = spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const response = await plaidWebhookApp.request('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: 'not-json{',
      });
      expect(response.status).toBe(422);
      const jsonCall = warnSpy.mock.calls.find(
        (call) =>
          typeof call[0] === 'string' && call[0].includes('Invalid JSON'),
      );
      expect(jsonCall).toBeDefined();
    } finally {
      warnSpy.mockRestore();
    }
  });

  describe('handler failures ask Plaid to redeliver (D-064)', () => {
    // Plaid retries on any non-200 for up to 24 hours with exponential
    // backoff (https://plaid.com/docs/api/webhooks/, read 2026-08-09). Before
    // this fix the route answered 200 no matter what, so a transient database
    // failure during ITEM:ERROR permanently lost the requires_update
    // transition and the user was never prompted to reconnect.
    const errorBody = JSON.stringify({
      webhook_type: 'ITEM',
      webhook_code: 'ERROR',
      item_id: 'plaid-item-id',
      error: { error_code: 'ITEM_LOGIN_REQUIRED', error_type: 'ITEM_ERROR' },
    });

    beforeEach(() => {
      stubGetFirebaseUid = async () => FIREBASE_UID;
      getItemByPlaidItemIdForWebhook.mockImplementation(async () => ITEM);
      updateItemStatus.mockClear();
      updateItemStatus.mockImplementation(async () => undefined);
      createPlaidReauthNotification.mockClear();
      createPlaidReauthNotification.mockImplementation(async () => undefined);
    });

    afterEach(() => {
      stubGetFirebaseUid = null;
      getItemByPlaidItemIdForWebhook.mockImplementation(async () => null);
      updateItemStatus.mockImplementation(async () => undefined);
      createPlaidReauthNotification.mockImplementation(async () => undefined);
    });

    it('returns 500 when the ITEM:ERROR status write fails transiently', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      updateItemStatus.mockImplementation(async () => {
        throw new Error('could not serialize access due to concurrent update');
      });
      try {
        const response = await plaidWebhookApp.request('/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: errorBody,
        });

        expect(response.status).toBe(500);
        expect(await response.json()).toEqual({
          error: 'Webhook processing failed',
        });

        const logged = errorSpy.mock.calls.find(
          (call) =>
            typeof call[0] === 'string' &&
            call[0].includes('asking Plaid to retry'),
        );
        expect(logged).toBeDefined();
        const meta = logged?.[1] as Record<string, unknown> | undefined;
        expect(meta?.webhookType).toBe('ITEM');
        expect(meta?.webhookCode).toBe('ERROR');
        expect(meta?.itemId).toBe('plaid-item-id');
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('returns 500 when the reauth notification write fails transiently', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      createPlaidReauthNotification.mockImplementation(async () => {
        throw new Error('connection terminated unexpectedly');
      });
      try {
        const response = await plaidWebhookApp.request('/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: errorBody,
        });
        expect(response.status).toBe(500);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('returns 500 when the item lookup itself fails, rather than losing the webhook', async () => {
      const errorSpy = spyOn(console, 'error').mockImplementation(() => {});
      getItemByPlaidItemIdForWebhook.mockImplementation(async () => {
        throw new Error('too many connections');
      });
      try {
        const response = await plaidWebhookApp.request('/', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: errorBody,
        });
        expect(response.status).toBe(500);
      } finally {
        errorSpy.mockRestore();
      }
    });

    it('acknowledges with 200 once the handler succeeds, so the retry stops', async () => {
      const response = await plaidWebhookApp.request('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: errorBody,
      });

      expect(response.status).toBe(200);
      expect(await response.json()).toEqual({ received: true });
      expect(updateItemStatus.mock.calls[0]).toEqual([
        ITEM.user_id,
        ITEM.id,
        'requires_update',
      ]);
    });

    it('acknowledges an unhandled webhook type instead of retrying it forever', async () => {
      // Nothing about a type we do not implement improves on redelivery, and
      // rejecting it would push us towards Plaid's 90%-rejection circuit
      // breaker for the webhooks that DO matter.
      const response = await plaidWebhookApp.request('/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          webhook_type: 'HOLDINGS',
          webhook_code: 'DEFAULT_UPDATE',
          item_id: 'plaid-item-id',
        }),
      });

      expect(response.status).toBe(200);
      expect(updateItemStatus).not.toHaveBeenCalled();
    });
  });

  it('returns 200 for a well-formed payload that fails to find a matching item locally', async () => {
    // The schema passes; the route then calls
    // getItemByPlaidItemIdForWebhook which the test stub returns null for.
    // Route exits with 200 (per contract: never confuse Plaid with a 4xx
    // for unknown items, since the matching item may have been deleted
    // out from under the webhook). This test is the regression check that
    // the 422 path does NOT fire for valid schemas.
    const response = await plaidWebhookApp.request('/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        webhook_type: 'ITEM',
        webhook_code: 'PENDING_DISCONNECT',
        item_id: 'plaid-item-id',
        disconnect_time: '2026-05-15T00:00:00.000Z',
      }),
    });
    expect(response.status).toBe(200);
  });
});
