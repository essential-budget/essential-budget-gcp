/**
 * Route tests for the SSE publish-side gaps closed in the 2026-06-10
 * reliability plan (items 1.3 and 1.4):
 *
 *   - PUT /api/plaid/accounts/:accountId/link publishes plaid_item_updated
 *   - DELETE /api/plaid/accounts/:accountId/link publishes plaid_item_updated
 *   - POST /api/plaid/exchange-token publishes plaid_item_updated
 *   - POST /api/plaid/transactions publishes plaid_transactions_fetched
 *   - POST /api/themes/:id/revoke publishes a theme updated event
 *   - POST /api/icon-sets/:id/revoke publishes an icon-set updated event
 *   - POST /api/icon-sets/:id/publish publishes a created event for the copy
 *
 * The tests mock auth middleware, the DB layer, and the repositories with
 * bun:test's mock.module, and assert on redisService.publish (the single
 * sink every publish path funnels into) so the real event-construction
 * code in PlaidEventPublisher / types/events.ts is exercised.
 *
 * PlaidService methods are stubbed via spyOn on the prototype (NOT
 * mock.module) so the later services/__tests__/PlaidService.* files in the
 * aggregate run still see the real module.
 */

import {
  describe,
  it,
  expect,
  beforeEach,
  afterAll,
  mock,
  spyOn,
} from 'bun:test';
import type { Context, Next } from 'hono';

// Env vars read by transitive imports at module load / construction time.
process.env.FIREBASE_PROJECT_ID =
  process.env.FIREBASE_PROJECT_ID || 'test-project';
process.env.DATABASE_URL =
  process.env.DATABASE_URL || 'postgresql://localhost:5432/unused';
process.env.FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';
process.env.PLAID_CLIENT_ID = process.env.PLAID_CLIENT_ID || 'test-client-id';
process.env.PLAID_SECRET = process.env.PLAID_SECRET || 'test-secret';
process.env.PLAID_ENV = process.env.PLAID_ENV || 'sandbox';

// ============================================
// Fixtures
// ============================================

const FIREBASE_UID = 'firebase-uid-1';
const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const PLAID_ACCOUNT_ID = '22222222-2222-4222-8222-222222222222';
const BUDGET_ACCOUNT_ID = '33333333-3333-4333-8333-333333333333';
const ITEM_ID = '44444444-4444-4444-8444-444444444444';
const THEME_ID = '55555555-5555-4555-8555-555555555555';
const ICON_SET_ID = '66666666-6666-4666-8666-666666666666';
const NEW_ICON_SET_ID = '77777777-7777-4777-8777-777777777777';

const PLAID_ACCOUNT_ROW = {
  id: PLAID_ACCOUNT_ID,
  plaid_item_id: ITEM_ID,
  account_id: 'plaid-acct-1',
  name: 'Checking',
  official_name: null,
  type: 'depository',
  subtype: 'checking',
  mask: '1234',
  budget_account_id: BUDGET_ACCOUNT_ID,
  last_fetched_balance: null,
  last_fetched_at: null,
};

const PLAID_ITEM_ROW = {
  id: ITEM_ID,
  user_id: PG_USER_ID,
  item_id: 'plaid-item-ext-id',
  institution_id: 'ins_1',
  institution_name: 'Chase',
  status: 'active' as const,
  transactions_cursor: null,
  created_at: new Date('2026-01-01T00:00:00Z'),
  updated_at: new Date('2026-01-01T00:00:00Z'),
};

const THEME_OBJ = {
  id: THEME_ID,
  nm: 'My Theme',
  pub: true,
  ai: false,
  revoked: true,
  crt: '2026-01-01T00:00:00.000Z',
  upd: '2026-06-10T00:00:00.000Z',
};

const ICON_SET_OBJ = {
  id: ICON_SET_ID,
  creatorId: PG_USER_ID,
  nm: 'My Icons',
  desc: 'A set',
  icnStyle: 'outline',
  pub: false,
  lineThk: 'medium',
  cornerSmoothing: 0,
  useDef: false,
  crt: '2026-01-01T00:00:00.000Z',
  upd: '2026-06-10T00:00:00.000Z',
};

const NEW_ICON_SET_OBJ = {
  ...ICON_SET_OBJ,
  id: NEW_ICON_SET_ID,
  nm: 'Published Icons',
  pub: true,
};

// 20 publishable icons (MIN_ICONS_FOR_PUBLISH) for the publish endpoint.
const EFFECTIVE_ICONS = Array.from({ length: 20 }, (_, i) => ({
  key: `Icon${i}`,
  nm: `Icon ${i}`,
  desc: `Description ${i}`,
  svg: '<svg></svg>',
  aiPmt: 'prompt',
  modAt: '2026-01-01T00:00:00.000Z',
}));

// ============================================
// Mocks (declared before mock.module factories; bun does not hoist)
// ============================================

const redisPublish = mock<(channel: string, event: unknown) => Promise<void>>(
  async () => undefined,
);

type TestEnv = {
  Variables: {
    user: { uid: string; email: string; isPremium: boolean };
    pgUserId: string;
  };
};
const fakeAuth = async (c: Context<TestEnv>, next: Next) => {
  c.set('user', {
    uid: FIREBASE_UID,
    email: 'test@example.com',
    isPremium: true,
  });
  c.set('pgUserId', PG_USER_ID);
  await next();
};

// Every mock below spreads the real module and gates its overrides on this
// flag (flipped in afterAll): bun's mock.module is process-global with no
// unmock, and this file's old naked replacements (empty `class {}` stand-ins
// for real repository classes, a two-method redisService) gutted those
// namespaces for every later file in the run (D-035). redisService itself is
// intercepted with spyOn on the real singleton, never module-mocked.
let gapsMockActive = true;
afterAll(() => {
  gapsMockActive = false;
});

const realAuth = { ...(await import('../../middleware/auth')) };
const realDb = await import('../../db/config');
const realPlaidRepoModule = {
  ...(await import('../../repositories/plaid.repository')),
};
const realPlaidSyncModule = {
  ...(await import('../../repositories/plaid-sync.repository')),
};
const realThemeModule = {
  ...(await import('../../repositories/theme.repository')),
};
const realIconSetModule = {
  ...(await import('../../repositories/icon-set.repository')),
};
const realUserRepoModule = {
  ...(await import('../../repositories/user.repository')),
};
const realAIUsageModule = {
  ...(await import('../../repositories/ai-usage.repository')),
};
const realUserHelpers = { ...(await import('../../utils/user-helpers')) };
const realSubscriptionModule = {
  ...(await import('../../lib/services/subscription.service')),
};
const realModerationModule = {
  ...(await import('../../lib/ai-providers/content-moderation.provider')),
};

const gatedFakeAuth = (async (c: never, next: never) =>
  fakeAuth(c, next)) as typeof fakeAuth;

mock.module('../../middleware/auth', () => ({
  ...realAuth,
  requireAuth: (async (c: never, next: never) =>
    gapsMockActive
      ? gatedFakeAuth(c, next)
      : (realAuth.requireAuth as unknown as typeof fakeAuth)(
          c,
          next,
        )) as unknown as typeof realAuth.requireAuth,
  requirePremium: (async (c: never, next: never) =>
    gapsMockActive
      ? gatedFakeAuth(c, next)
      : (realAuth.requirePremium as unknown as typeof fakeAuth)(
          c,
          next,
        )) as unknown as typeof realAuth.requirePremium,
  authMiddleware: (async (c: never, next: never) =>
    gapsMockActive
      ? gatedFakeAuth(c, next)
      : (realAuth.authMiddleware as unknown as typeof fakeAuth)(
          c,
          next,
        )) as unknown as typeof realAuth.authMiddleware,
  requireUGCConsent: (async (c: never, next: never) =>
    gapsMockActive
      ? gatedFakeAuth(c, next)
      : (realAuth.requireUGCConsent as unknown as typeof fakeAuth)(
          c,
          next,
        )) as unknown as typeof realAuth.requireUGCConsent,
  requireBetaFeature: ((...args: never[]) =>
    gapsMockActive
      ? gatedFakeAuth
      : (realAuth.requireBetaFeature as (...a: never[]) => unknown)(
          ...args,
        )) as unknown as typeof realAuth.requireBetaFeature,
  requireSysCheckKey: (async (c: never, next: never) =>
    gapsMockActive
      ? gatedFakeAuth(c, next)
      : (realAuth.requireSysCheckKey as unknown as typeof fakeAuth)(
          c,
          next,
        )) as unknown as typeof realAuth.requireSysCheckKey,
  shouldRecordLogin: ((...args: never[]) =>
    gapsMockActive
      ? false
      : (realAuth.shouldRecordLogin as (...a: never[]) => unknown)(
          ...args,
        )) as unknown as typeof realAuth.shouldRecordLogin,
}));

// Tagged-template stand-in for the transaction client. The link/unlink
// routes run one UPDATE ... RETURNING through it; returning a row means
// the atomic RLS check passed.
const txClient = mock((..._args: unknown[]) =>
  Promise.resolve([{ id: BUDGET_ACCOUNT_ID }]),
);
const transactionRunner = mock(async (fn: (tx: unknown) => Promise<unknown>) =>
  fn(txClient),
);

mock.module('../../db/config', () => ({
  sql: new Proxy(realDb.sql, {
    apply: (target, thisArg, args) =>
      gapsMockActive
        ? txClient(...(args as never[]))
        : Reflect.apply(target, thisArg, args as never[]),
    get: (target, prop, receiver) =>
      gapsMockActive ? undefined : Reflect.get(target, prop, receiver),
  }),
  transaction: async (cb: (tx: unknown) => Promise<unknown>) =>
    gapsMockActive
      ? transactionRunner(cb)
      : realDb.transaction(async (tx) => cb(tx)),
  checkConnection: async () =>
    gapsMockActive ? true : realDb.checkConnection(),
  closeConnection: async () =>
    gapsMockActive ? undefined : realDb.closeConnection(),
}));

import { redisService } from '../../services/redis';
const gapsPublishSpy = spyOn(redisService, 'publish').mockImplementation(
  redisPublish as unknown as typeof redisService.publish,
);
const gapsGetPublisherSpy = spyOn(redisService, 'getPublisher').mockReturnValue(
  {
    get: async () => null,
    set: async () => 'OK',
    setex: async () => 'OK',
    del: async () => 1,
    mget: async () => [],
    eval: async () => null,
  } as unknown as ReturnType<typeof redisService.getPublisher>,
);
afterAll(() => {
  gapsPublishSpy.mockRestore();
  gapsGetPublisherSpy.mockRestore();
});

// --- Plaid repositories ---

const getAccountById = mock<
  (pgUserId: string, accountId: string) => Promise<unknown | null>
>(async () => PLAID_ACCOUNT_ROW);
const linkToBudgetAccount = mock<
  (
    pgUserId: string,
    accountId: string,
    budgetAccountId: string,
  ) => Promise<boolean>
>(async () => true);
const unlinkFromBudgetAccount = mock<
  (pgUserId: string, accountId: string) => Promise<void>
>(async () => undefined);
const getItemById = mock<
  (pgUserId: string, itemId: string) => Promise<unknown | null>
>(async () => PLAID_ITEM_ROW);
const getAccountsByIds = mock<
  (pgUserId: string, accountIds: string[]) => Promise<unknown[]>
>(async () => [PLAID_ACCOUNT_ROW]);
// The route persists the Item's WHOLE window (the cursor advances for the
// Item, not for the requested accounts), so it reads every account of the
// item, not only the ones the request named.
const getAccountsByItemId = mock<
  (pgUserId: string, itemId: string) => Promise<unknown[]>
>(async () => [PLAID_ACCOUNT_ROW]);
const getAccessToken = mock<
  (pgUserId: string, itemId: string) => Promise<string | null>
>(async () => 'access-token');
const updateItemCursor = mock<
  (pgUserId: string, itemId: string, cursor: string) => Promise<void>
>(async () => undefined);
const updateItemStatus = mock<
  (pgUserId: string, itemId: string, status: string) => Promise<void>
>(async () => undefined);
const upsertInstitution = mock<(row: unknown) => Promise<void>>(
  async () => undefined,
);
const createItem = mock<(...args: unknown[]) => Promise<unknown>>(
  async () => PLAID_ITEM_ROW,
);
const createAccounts = mock<(...args: unknown[]) => Promise<unknown[]>>(
  async () => [PLAID_ACCOUNT_ROW],
);
const countAccountsByUserId = mock<(pgUserId: string) => Promise<number>>(
  async () => 0,
);

mock.module('../../repositories/plaid.repository', () => ({
  ...realPlaidRepoModule,
  createPlaidRepository: (
    ...args: Parameters<typeof realPlaidRepoModule.createPlaidRepository>
  ) =>
    gapsMockActive
      ? ({
          getAccountById,
          linkToBudgetAccount,
          unlinkFromBudgetAccount,
          getItemById,
          getAccountsByIds,
          getAccountsByItemId,
          getAccessToken,
          updateItemCursor,
          updateItemStatus,
          upsertInstitution,
          createItem,
          createAccounts,
          countAccountsByUserId,
        } as unknown as ReturnType<
          typeof realPlaidRepoModule.createPlaidRepository
        >)
      : realPlaidRepoModule.createPlaidRepository(...args),
}));

const getExistingTransactionIds = mock<
  (pgUserId: string, accountIds: string[]) => Promise<Set<string>>
>(async () => new Set<string>());
const storeSyncedTransactions = mock<
  (pgUserId: string, rows: unknown[]) => Promise<void>
>(async () => undefined);

mock.module('../../repositories/plaid-sync.repository', () => ({
  ...realPlaidSyncModule,
  createPlaidSyncRepository: (
    ...args: Parameters<typeof realPlaidSyncModule.createPlaidSyncRepository>
  ) =>
    gapsMockActive
      ? ({
          getExistingTransactionIds,
          storeSyncedTransactions,
          updateSyncedTransactions: mock(async () => undefined),
          removeSyncedTransactions: mock(async () => undefined),
        } as unknown as ReturnType<
          typeof realPlaidSyncModule.createPlaidSyncRepository
        >)
      : realPlaidSyncModule.createPlaidSyncRepository(...args),
}));

// --- Theme / icon-set repositories (re-exported through repositories/index,
// so the mocks must include the class names the index re-exports) ---

const themeIsRevoked = mock<(themeId: string) => Promise<boolean>>(
  async () => false,
);
const themeRevoke = mock<(userId: string, themeId: string) => Promise<boolean>>(
  async () => true,
);
const themeFindById = mock<(themeId: string) => Promise<unknown | null>>(
  async () => THEME_OBJ,
);

mock.module('../../repositories/theme.repository', () => ({
  ...realThemeModule,
  createThemeRepository: (
    ...args: Parameters<typeof realThemeModule.createThemeRepository>
  ) =>
    gapsMockActive
      ? ({
          isRevoked: themeIsRevoked,
          revoke: themeRevoke,
          findById: themeFindById,
        } as unknown as ReturnType<
          typeof realThemeModule.createThemeRepository
        >)
      : realThemeModule.createThemeRepository(...args),
}));

const iconSetIsRevoked = mock<(iconSetId: string) => Promise<boolean>>(
  async () => false,
);
const iconSetRevoke = mock<
  (userId: string, iconSetId: string) => Promise<boolean>
>(async () => true);
const iconSetFindById = mock<(iconSetId: string) => Promise<unknown | null>>(
  async (iconSetId) =>
    iconSetId === NEW_ICON_SET_ID ? NEW_ICON_SET_OBJ : ICON_SET_OBJ,
);
const getEffectiveIcons = mock<
  (userId: string, iconSetId: string) => Promise<unknown[]>
>(async () => EFFECTIVE_ICONS);
const publishIconSet = mock<
  (userId: string, iconSetId: string, newName: string) => Promise<string>
>(async () => NEW_ICON_SET_ID);

mock.module('../../repositories/icon-set.repository', () => ({
  ...realIconSetModule,
  createIconSetRepository: (
    ...args: Parameters<typeof realIconSetModule.createIconSetRepository>
  ) =>
    gapsMockActive
      ? ({
          isRevoked: iconSetIsRevoked,
          revoke: iconSetRevoke,
          findById: iconSetFindById,
          getEffectiveIcons,
          publishIconSet,
        } as unknown as ReturnType<
          typeof realIconSetModule.createIconSetRepository
        >)
      : realIconSetModule.createIconSetRepository(...args),
}));

mock.module('../../repositories/user.repository', () => ({
  ...realUserRepoModule,
  createUserRepository: (
    ...args: Parameters<typeof realUserRepoModule.createUserRepository>
  ) =>
    gapsMockActive
      ? ({
          getUsername: async () => 'tester',
        } as unknown as ReturnType<
          typeof realUserRepoModule.createUserRepository
        >)
      : realUserRepoModule.createUserRepository(...args),
}));

mock.module('../../repositories/ai-usage.repository', () => ({
  ...realAIUsageModule,
  createAIUsageRepository: (
    ...args: Parameters<typeof realAIUsageModule.createAIUsageRepository>
  ) =>
    gapsMockActive
      ? ({
          countMonthlyRequestsByEndpoint: async () => 0,
          recordUsage: async () => undefined,
        } as unknown as ReturnType<
          typeof realAIUsageModule.createAIUsageRepository
        >)
      : realAIUsageModule.createAIUsageRepository(...args),
}));

mock.module('../../utils/user-helpers', () => ({
  ...realUserHelpers,
  ensurePostgresUser: ((...args: never[]) =>
    gapsMockActive
      ? Promise.resolve({ id: PG_USER_ID } as never)
      : (realUserHelpers.ensurePostgresUser as (...a: never[]) => unknown)(
          ...args,
        )) as unknown as typeof realUserHelpers.ensurePostgresUser,
  getAuthenticatedPgUser: ((...args: never[]) =>
    gapsMockActive
      ? Promise.resolve({ id: PG_USER_ID } as never)
      : (realUserHelpers.getAuthenticatedPgUser as (...a: never[]) => unknown)(
          ...args,
        )) as unknown as typeof realUserHelpers.getAuthenticatedPgUser,
}));

mock.module('../../lib/services/subscription.service', () => ({
  ...realSubscriptionModule,
  createSubscriptionService: (
    ...args: Parameters<typeof realSubscriptionModule.createSubscriptionService>
  ) =>
    gapsMockActive
      ? ({
          getSubscriptionStatus: async () => ({ isPremium: true }),
        } as unknown as ReturnType<
          typeof realSubscriptionModule.createSubscriptionService
        >)
      : realSubscriptionModule.createSubscriptionService(...args),
}));

mock.module('../../lib/ai-providers/content-moderation.provider', () => ({
  ...realModerationModule,
  getContentModerationProvider: ((...args: never[]) =>
    gapsMockActive
      ? ({
          moderateText: async () => ({ approved: true, flaggedCategories: [] }),
        } as never)
      : (
          realModerationModule.getContentModerationProvider as (
            ...a: never[]
          ) => unknown
        )(
          ...args,
        )) as unknown as typeof realModerationModule.getContentModerationProvider,
}));

// PlaidService is stubbed at the prototype level so the module itself
// stays real (PlaidService unit tests run later in the aggregate suite).
const { PlaidService } = await import('../../services/PlaidService');
const syncTransactionsSpy = spyOn(
  PlaidService.prototype,
  'syncTransactions',
).mockResolvedValue({
  added: [
    {
      transactionId: 'tx-1',
      accountId: 'plaid-acct-1',
      date: '2026-06-01',
      name: 'Coffee Shop',
      merchantName: null,
      amount: 4.5,
      isoCurrencyCode: 'USD',
      pending: false,
      counterparties: [],
      paymentPayee: null,
      paymentPayer: null,
    },
  ],
  modified: [],
  removed: [],
  nextCursor: 'cursor-1',
  hasMore: false,
});
const exchangePublicTokenSpy = spyOn(
  PlaidService.prototype,
  'exchangePublicToken',
).mockResolvedValue({
  accessToken: 'access-token',
  itemId: 'plaid-item-ext-id',
});
const getInstitutionSpy = spyOn(
  PlaidService.prototype,
  'getInstitution',
).mockResolvedValue({
  institutionId: 'ins_1',
  institutionName: 'Chase',
  institutionLogo: null,
});
const getAccountsSpy = spyOn(
  PlaidService.prototype,
  'getAccounts',
).mockResolvedValue([
  {
    accountId: 'plaid-acct-1',
    name: 'Checking',
    officialName: null,
    type: 'depository',
    subtype: 'checking',
    mask: '1234',
  },
]);

afterAll(() => {
  syncTransactionsSpy.mockRestore();
  exchangePublicTokenSpy.mockRestore();
  getInstitutionSpy.mockRestore();
  getAccountsSpy.mockRestore();
});

// Routes are imported after all mocks are registered.
const { default: plaidApp } = await import('../plaid');
const { default: themeRoutes } = await import('../themes');
const { default: iconSetRoutes } = await import('../icon-sets');

function publishedEvents(): Array<Record<string, unknown>> {
  return redisPublish.mock.calls.map(([channel, event]) => {
    expect(channel).toBe('data-changes');
    return event as Record<string, unknown>;
  });
}

beforeEach(() => {
  redisPublish.mockClear();
  getAccountById.mockImplementation(async () => PLAID_ACCOUNT_ROW);
  countAccountsByUserId.mockImplementation(async () => 0);
  themeIsRevoked.mockImplementation(async () => false);
  themeRevoke.mockImplementation(async () => true);
  iconSetIsRevoked.mockImplementation(async () => false);
  iconSetRevoke.mockImplementation(async () => true);
});

// ============================================
// Item 1.3: Plaid publish gaps
// ============================================

describe('PUT /api/plaid/accounts/:accountId/link', () => {
  it('publishes plaid_item_updated after a successful link', async () => {
    const res = await plaidApp.request(`/accounts/${PLAID_ACCOUNT_ID}/link`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ budgetAccountId: BUDGET_ACCOUNT_ID }),
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'plaid_item_updated',
      operation: 'updated',
      userId: FIREBASE_UID,
      itemId: ITEM_ID,
      status: 'active',
    });
  });

  it('does not publish when the Plaid account is not found', async () => {
    getAccountById.mockImplementation(async () => null);

    const res = await plaidApp.request(`/accounts/${PLAID_ACCOUNT_ID}/link`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ budgetAccountId: BUDGET_ACCOUNT_ID }),
    });

    expect(res.status).toBe(404);
    expect(redisPublish).not.toHaveBeenCalled();
  });
});

describe('DELETE /api/plaid/accounts/:accountId/link', () => {
  it('publishes plaid_item_updated after a successful unlink', async () => {
    const res = await plaidApp.request(`/accounts/${PLAID_ACCOUNT_ID}/link`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'plaid_item_updated',
      operation: 'updated',
      userId: FIREBASE_UID,
      itemId: ITEM_ID,
      status: 'active',
    });
  });

  it('does not publish when the Plaid account is not found', async () => {
    getAccountById.mockImplementation(async () => null);

    const res = await plaidApp.request(`/accounts/${PLAID_ACCOUNT_ID}/link`, {
      method: 'DELETE',
    });

    expect(res.status).toBe(404);
    expect(redisPublish).not.toHaveBeenCalled();
  });
});

describe('POST /api/plaid/exchange-token', () => {
  it('publishes plaid_item_updated for the newly created item', async () => {
    const res = await plaidApp.request('/exchange-token', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ publicToken: 'public-token-123' }),
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'plaid_item_updated',
      operation: 'updated',
      userId: FIREBASE_UID,
      itemId: ITEM_ID,
      status: 'active',
    });
  });
});

describe('POST /api/plaid/transactions', () => {
  it('publishes plaid_transactions_fetched with the stored transaction count', async () => {
    const res = await plaidApp.request('/transactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountIds: [PLAID_ACCOUNT_ID] }),
    });

    expect(res.status).toBe(200);
    expect(storeSyncedTransactions).toHaveBeenCalledTimes(1);

    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'plaid_transactions_fetched',
      operation: 'created',
      userId: FIREBASE_UID,
      itemId: ITEM_ID,
      accountIds: [PLAID_ACCOUNT_ID],
      newTransactionCount: 1,
    });
  });

  it('publishes a zero count when every synced transaction is a duplicate', async () => {
    getExistingTransactionIds.mockImplementationOnce(
      async () => new Set(['tx-1']),
    );

    const res = await plaidApp.request('/transactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ accountIds: [PLAID_ACCOUNT_ID] }),
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'plaid_transactions_fetched',
      newTransactionCount: 0,
    });
  });
});

// ============================================
// Item 1.4: theme / icon-set publish gaps
// ============================================

describe('POST /api/themes/:id/revoke', () => {
  it('publishes a theme updated event with the revoked theme data', async () => {
    const res = await themeRoutes.request(`/${THEME_ID}/revoke`, {
      method: 'POST',
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'theme',
      operation: 'updated',
      entityId: THEME_ID,
      userId: FIREBASE_UID,
      data: THEME_OBJ,
    });
  });

  it('does not publish when the theme is already revoked', async () => {
    themeIsRevoked.mockImplementation(async () => true);

    const res = await themeRoutes.request(`/${THEME_ID}/revoke`, {
      method: 'POST',
    });

    expect(res.status).toBe(400);
    expect(redisPublish).not.toHaveBeenCalled();
  });

  it('does not publish when revoke affects no rows', async () => {
    themeRevoke.mockImplementation(async () => false);

    const res = await themeRoutes.request(`/${THEME_ID}/revoke`, {
      method: 'POST',
    });

    expect(res.status).toBe(404);
    expect(redisPublish).not.toHaveBeenCalled();
  });
});

describe('POST /api/icon-sets/:id/revoke', () => {
  it('publishes an icon-set updated event with the revoked set data', async () => {
    const res = await iconSetRoutes.request(`/${ICON_SET_ID}/revoke`, {
      method: 'POST',
    });

    expect(res.status).toBe(200);
    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'icon-set',
      operation: 'updated',
      entityId: ICON_SET_ID,
      userId: FIREBASE_UID,
      data: ICON_SET_OBJ,
    });
  });

  it('does not publish when the icon set is already revoked', async () => {
    iconSetIsRevoked.mockImplementation(async () => true);

    const res = await iconSetRoutes.request(`/${ICON_SET_ID}/revoke`, {
      method: 'POST',
    });

    expect(res.status).toBe(400);
    expect(redisPublish).not.toHaveBeenCalled();
  });
});

describe('POST /api/icon-sets/:id/publish', () => {
  it('publishes a created event for the new public copy', async () => {
    const res = await iconSetRoutes.request(`/${ICON_SET_ID}/publish`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ nm: 'Published Icons' }),
    });

    expect(res.status).toBe(201);
    expect(publishIconSet).toHaveBeenCalledTimes(1);

    const events = publishedEvents();
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      eventType: 'icon-set',
      operation: 'created',
      entityId: NEW_ICON_SET_ID,
      userId: FIREBASE_UID,
      data: NEW_ICON_SET_OBJ,
    });
  });
});
