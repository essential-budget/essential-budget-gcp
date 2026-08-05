/**
 * In-process HTTP tests for the backup routes (no server, no DB): the
 * repository is stubbed capture-then-delegate via mock.module. Slice 5.1
 * renamed the wire count key (`flowCount`, formerly `itemCount`) and the
 * audit-log copy speaks flows; the export payload carries the `flows` array
 * key (import format acceptance is covered in the repository/schema tests).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateBackupRepository = realRepos.createBackupRepository;
let routeMockActive = true;
afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';

const exportedBackup = {
  backupDate: '2026-07-01',
  backupType: 'complete',
  budget: { nm: 'My Budget', cur: 'USD' },
  accounts: [{ nm: 'Checking' }],
  categories: [{ nm: 'Salary' }],
  flows: [{ nm: 'Paycheck' }],
};

const backupRepo = {
  exportBudget: mock(async (): Promise<unknown> => exportedBackup),
  importBudget: mock(async () => ({
    budgetId: BUDGET,
    flowCount: 3,
    accountCount: 1,
    categoryCount: 2,
  })),
  logAuditEvent: mock(async () => undefined),
};

mock.module('../../middleware/auth', () => ({
  authMiddleware: async (c: Context, next: Next) => {
    c.set('user', { uid: 'fb-uid' });
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../utils/access-control', () => ({
  requireBudgetAccess: () => async (c: Context, next: Next) => {
    c.set('budgetId', BUDGET);
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
}));

mock.module('../../utils/user-helpers', () => ({
  getAuthenticatedPgUser: async () => ({ id: PG_USER_ID }),
}));

mock.module('../../repositories', () => ({
  ...realBarrel,
  createBackupRepository: (
    ...args: Parameters<typeof realCreateBackupRepository>
  ) =>
    routeMockActive
      ? (backupRepo as unknown as ReturnType<typeof realCreateBackupRepository>)
      : realCreateBackupRepository(...args),
}));

const { default: backupApp } = await import('../backup');

const app = new Hono();
app.route('/api/backup', backupApp);

beforeEach(() => {
  backupRepo.exportBudget.mockClear();
  backupRepo.importBudget.mockClear();
  backupRepo.logAuditEvent.mockClear();
  backupRepo.exportBudget.mockResolvedValue(exportedBackup);
});

describe('POST /api/backup/budget/:budgetId/export', () => {
  it('returns the flows-keyed export and logs a flows-worded audit entry', async () => {
    const res = await app.request(`/api/backup/budget/${BUDGET}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { flows: unknown[] };
    expect(body.flows).toHaveLength(1);
    expect(body).not.toHaveProperty('items');
    expect(backupRepo.exportBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      undefined,
    );
    const details = (
      backupRepo.logAuditEvent.mock.calls[0] as unknown as string[]
    )[4];
    expect(details).toContain('1 flows');
    expect(details).not.toContain('items');
  });

  it('passes a flow selection through for a partial backup', async () => {
    const flowId = '33333333-3333-4333-8333-333333333333';
    const res = await app.request(`/api/backup/budget/${BUDGET}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flowIds: [flowId] }),
    });
    expect(res.status).toBe(200);
    expect(backupRepo.exportBudget).toHaveBeenCalledWith(PG_USER_ID, BUDGET, [
      flowId,
    ]);
  });

  it('400s on a malformed flow selection', async () => {
    const res = await app.request(`/api/backup/budget/${BUDGET}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ flowIds: ['not-a-uuid'] }),
    });
    expect(res.status).toBe(400);
    expect(backupRepo.exportBudget).not.toHaveBeenCalled();
  });

  it('404s when the budget is not accessible', async () => {
    backupRepo.exportBudget.mockResolvedValueOnce(null);
    const res = await app.request(`/api/backup/budget/${BUDGET}/export`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(res.status).toBe(404);
  });
});

describe('POST /api/backup/budget (import)', () => {
  it('responds with the flowCount wire key and logs flows-worded details', async () => {
    const res = await app.request('/api/backup/budget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        data: exportedBackup,
        newBudgetName: 'Restored',
        scheduleStartDate: '2026-07-01',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body).toMatchObject({
      success: true,
      budgetId: BUDGET,
      flowCount: 3,
      accountCount: 1,
      categoryCount: 2,
    });
    expect(body).not.toHaveProperty('itemCount');
    const details = (
      backupRepo.logAuditEvent.mock.calls[0] as unknown as string[]
    )[4];
    expect(details).toContain('3 flows');
  });

  it('maps a validation failure to 400 with the validationErrors array', async () => {
    const err = new Error('Backup validation failed') as Error & {
      validationErrors: string[];
    };
    err.validationErrors = ['flows: Required'];
    backupRepo.importBudget.mockRejectedValueOnce(err);
    const res = await app.request('/api/backup/budget', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data: {}, newBudgetName: 'Restored' }),
    });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      success: false,
      error: 'Backup validation failed',
      validationErrors: ['flows: Required'],
    });
  });
});
