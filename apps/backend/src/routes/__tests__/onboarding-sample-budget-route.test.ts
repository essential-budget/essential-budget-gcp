/**
 * In-process HTTP test for POST /api/onboarding/sample-budget plus the
 * createSampleBudget service mapping. Slice 5.1 renamed the wire count key
 * (`flowCount`, formerly `itemCount`); this locks the service -> route -> wire
 * threading (the service maps importBudget's ImportResult onto the response).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const THEME = '99999999-9999-4999-8999-999999999999';

let sampleMockActive = true;
afterAll(() => {
  sampleMockActive = false;
});

// ---- sample-budget service deps: capture-then-delegate module mocks ----
const realDb = await import('../../db/config');
const realDbBarrel = { ...realDb };
mock.module('../../db/config', () => ({
  ...realDbBarrel,
  transaction: (async (cb: (tx: unknown) => unknown) =>
    sampleMockActive
      ? cb(() => Promise.resolve([]))
      : realDb.transaction(cb as never)) as typeof realDb.transaction,
}));

const realBackupModule = await import('../../repositories/backup.repository');
const realCreateBackupRepository = realBackupModule.createBackupRepository;
const backupRepo = {
  importBudget: mock(async () => ({
    budgetId: BUDGET,
    flowCount: 7,
    accountCount: 2,
    categoryCount: 5,
  })),
};
mock.module('../../repositories/backup.repository', () => ({
  ...realBackupModule,
  createBackupRepository: (
    ...args: Parameters<typeof realCreateBackupRepository>
  ) =>
    sampleMockActive
      ? (backupRepo as unknown as ReturnType<typeof realCreateBackupRepository>)
      : realCreateBackupRepository(...args),
}));

const realBudgetModule = await import('../../repositories/budget.repository');
const realCreateBudgetRepository = realBudgetModule.createBudgetRepository;
const budgetRepo = {
  setLastSelectedBudget: mock(async () => undefined),
  hasAnyBudgets: mock(async () => false),
};
mock.module('../../repositories/budget.repository', () => ({
  ...realBudgetModule,
  createBudgetRepository: (
    ...args: Parameters<typeof realCreateBudgetRepository>
  ) =>
    sampleMockActive
      ? (budgetRepo as unknown as ReturnType<typeof realCreateBudgetRepository>)
      : realCreateBudgetRepository(...args),
}));

const realThemeModule = await import('../../repositories/theme.repository');
const realCreateThemeRepository = realThemeModule.createThemeRepository;
mock.module('../../repositories/theme.repository', () => ({
  ...realThemeModule,
  createThemeRepository: (
    ...args: Parameters<typeof realCreateThemeRepository>
  ) =>
    sampleMockActive
      ? ({
          findPublicByNameAndCreator: async () => ({ id: THEME }),
        } as unknown as ReturnType<typeof realCreateThemeRepository>)
      : realCreateThemeRepository(...args),
}));

const realIconSetModule = await import(
  '../../repositories/icon-set.repository'
);
const realCreateIconSetRepository = realIconSetModule.createIconSetRepository;
mock.module('../../repositories/icon-set.repository', () => ({
  ...realIconSetModule,
  createIconSetRepository: (
    ...args: Parameters<typeof realCreateIconSetRepository>
  ) =>
    sampleMockActive
      ? ({
          findPublicByNameAndCreator: async () => null,
        } as unknown as ReturnType<typeof realCreateIconSetRepository>)
      : realCreateIconSetRepository(...args),
}));

// ---- route deps ----
mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));
mock.module('../../utils/user-helpers', () => ({
  getAuthenticatedPgUser: async () => ({ id: PG_USER_ID }),
}));

const { default: onboardingRoutes } = await import('../onboarding.routes');

const app = new Hono();
app.route('/api/onboarding', onboardingRoutes);

beforeEach(() => {
  backupRepo.importBudget.mockClear();
  budgetRepo.hasAnyBudgets.mockResolvedValue(false);
});

describe('POST /api/onboarding/sample-budget', () => {
  it('imports the sample budget and responds with the flowCount wire key', async () => {
    const res = await app.request('/api/onboarding/sample-budget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      budgetId: BUDGET,
      flowCount: 7,
      accountCount: 2,
      categoryCount: 5,
    });
    expect(body).not.toHaveProperty('itemCount');
    // The service threaded the pgUserId + sample data into importBudget.
    const call = backupRepo.importBudget.mock.calls[0] as unknown[];
    expect(call[0]).toBe(PG_USER_ID);
    expect(call[2]).toBe('Sample Budget');
    expect(budgetRepo.setLastSelectedBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
    );
  });

  it('rejects when the user already has budgets (400 BUDGETS_EXIST)', async () => {
    budgetRepo.hasAnyBudgets.mockResolvedValueOnce(true);
    const res = await app.request('/api/onboarding/sample-budget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('BUDGETS_EXIST');
    expect(backupRepo.importBudget).not.toHaveBeenCalled();
  });
});
