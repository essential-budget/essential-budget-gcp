/**
 * In-process HTTP tests for the history routes (no running server, no DB):
 * the Hono handlers run with auth/access-control and the repositories
 * stubbed via bun:test mock.module.
 *
 * Slice 5.1 renamed the budget-parent scoped read outright:
 * GET /budgets/:budgetId/history/flow/:flowId (was /history/item/:itemId,
 * which is GONE - 404, locked by a test below). The repository method stays
 * `findByFlowId` until slice 6.1: it mirrors the DB `flow_id` column.
 *
 * Slice 5.1 also renamed the POST /budgets/:budgetId/history request key
 * `itemEvent` -> `flowEvent` (legacy bodies 400, matching the resolve-event
 * treatment; locked by tests below).
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// bun's mock.module is PROCESS-GLOBAL and cannot be reliably un-registered:
// later test files in the same run import these modules and MUST get the real
// implementations. The real barrel bindings are captured as VALUES before
// mock.module runs (bun live-patches the already-imported namespace), and the
// mocked factory delegates back to the real one once this file's tests
// finish (afterAll).
const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateHistoryRepository = realRepos.createHistoryRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '44444444-4444-4444-8444-444444444444';

const storedHistoryRow = {
  id: 'hist-1',
  sts: 'R',
  dt: '2026-07-01T12:00:00.000Z',
  pos: 1,
  due: '2026-07-01T12:00:00.000Z',
  nm: 'Groceries',
  amt: 2500,
};

const historyRepo = {
  findByFlowId: mock(async (): Promise<unknown[]> => [storedHistoryRow]),
  createHistoryEntry: mock(async (): Promise<string> => 'hist-1'),
  loadHistory: mock(
    async (): Promise<unknown> => ({
      items: [storedHistoryRow],
      hasMore: false,
    }),
  ),
  undoHistoryItem: mock(
    async (): Promise<unknown> => ({
      success: true,
      flowId: FLOW,
      position: 1,
      changeRestored: true,
    }),
  ),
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

mock.module('../../db/config', () => ({
  sql: () => Promise.resolve([]),
  transaction: async (cb: (tx: unknown) => unknown) =>
    cb(() => Promise.resolve([])),
  checkConnection: async () => true,
  closeConnection: async () => {},
}));

const delegatingHistoryFactory = (
  ...args: Parameters<typeof realCreateHistoryRepository>
) =>
  routeMockActive
    ? (historyRepo as unknown as ReturnType<typeof realCreateHistoryRepository>)
    : realCreateHistoryRepository(...args);

mock.module('../../repositories', () => ({
  ...realBarrel,
  createHistoryRepository: delegatingHistoryFactory,
}));

const { default: historyApp } = await import('../history');

const app = new Hono();
app.route('/api', historyApp);

beforeEach(() => {
  historyRepo.findByFlowId.mockClear();
  historyRepo.findByFlowId.mockResolvedValue([storedHistoryRow]);
  historyRepo.createHistoryEntry.mockClear();
  historyRepo.createHistoryEntry.mockResolvedValue('hist-1');
  historyRepo.loadHistory.mockClear();
  historyRepo.undoHistoryItem.mockClear();
  historyRepo.undoHistoryItem.mockResolvedValue({
    success: true,
    flowId: FLOW,
    position: 1,
    changeRestored: true,
  });
});

const flowEventBody = () => ({
  id: 'evt-1',
  schId: SCHEDULE,
  pos: 1,
  dueOn: '2026-07-01T12:00:00.000Z',
  amt: 2500,
  item: { id: FLOW, nm: 'Groceries' },
});

const json = (method: string, body: unknown): RequestInit => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

describe('GET /budgets/:budgetId/history/flow/:flowId (slice 5.1 rename)', () => {
  it('returns the flow-scoped history with pgUserId/flowId/budgetId threading', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history/flow/${FLOW}`,
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([storedHistoryRow]);
    expect(historyRepo.findByFlowId).toHaveBeenCalledWith(
      PG_USER_ID,
      FLOW,
      BUDGET,
    );
  });

  it('maps a repository failure to 500 with Flow copy', async () => {
    historyRepo.findByFlowId.mockRejectedValueOnce(new Error('db down'));
    const res = await app.request(
      `/api/budgets/${BUDGET}/history/flow/${FLOW}`,
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to fetch flow history',
    );
  });
});

describe('GET /budgets/:budgetId/history status filter (FlowEventStatus union)', () => {
  it('threads a single status through to loadHistory', async () => {
    const res = await app.request(`/api/budgets/${BUDGET}/history?status=R`);
    expect(res.status).toBe(200);
    expect(historyRepo.loadHistory).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      expect.objectContaining({ status: 'R' }),
    );
  });

  it('threads repeated status params through as an array', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history?status=R&status=D`,
    );
    expect(res.status).toBe(200);
    expect(historyRepo.loadHistory).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      expect.objectContaining({ status: ['R', 'D'] }),
    );
  });
});

describe('legacy /history/item path is gone (slice 5.1 direct rename)', () => {
  it('404s the old path without touching the repository', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history/item/${FLOW}`,
    );
    expect(res.status).toBe(404);
    expect(historyRepo.findByFlowId).not.toHaveBeenCalled();
  });
});

describe('POST /budgets/:budgetId/history (slice 5.1 `flowEvent` request key)', () => {
  it('creates the entry from a flowEvent-keyed body with pgUserId/budgetId/status threading', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history`,
      json('POST', { flowEvent: flowEventBody(), status: 'R' }),
    );
    expect(res.status).toBe(201);
    expect(await res.json()).toEqual({ id: 'hist-1' });
    const call = historyRepo.createHistoryEntry.mock.calls[0] as unknown[];
    expect(call[0]).toBe(PG_USER_ID);
    expect(call[1]).toBe(BUDGET);
    const event = call[2] as {
      schId: string;
      pos: number;
      item: { id: string };
    };
    expect(event.schId).toBe(SCHEDULE);
    expect(event.pos).toBe(1);
    expect(event.item.id).toBe(FLOW);
    expect(call[3]).toBe('R');
  });

  it('rejects a legacy `itemEvent`-keyed body (400) without touching the repository', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history`,
      json('POST', { itemEvent: flowEventBody(), status: 'R' }),
    );
    expect(res.status).toBe(400);
    expect(historyRepo.createHistoryEntry).not.toHaveBeenCalled();
  });
});

// The repository's undo refusals are written for the user ("Cannot undo: The
// original account no longer exists."). Collapsing them into a generic 500
// made a refusal indistinguishable from a server fault, and the dialog had
// nothing to show. Refusals are 409 with the reason; anything else stays a
// generic 500 so internal failures are not leaked.
describe('POST /budgets/:budgetId/history/:id/undo refusal reporting', () => {
  it('returns 409 with the reason when the repository refuses the undo', async () => {
    const reason = 'Cannot undo: The original account no longer exists.';
    historyRepo.undoHistoryItem.mockRejectedValue(new Error(reason));

    const res = await app.request(
      `/api/budgets/${BUDGET}/history/hist-1/undo`,
      json('POST', { reverseBalance: true }),
    );

    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: reason });
  });

  it('keeps unexpected failures generic', async () => {
    historyRepo.undoHistoryItem.mockRejectedValue(
      new Error('connection terminated unexpectedly'),
    );

    const res = await app.request(
      `/api/budgets/${BUDGET}/history/hist-1/undo`,
      json('POST', { reverseBalance: true }),
    );

    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: 'Failed to undo history item' });
  });

  it('passes a successful undo through unchanged', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/history/hist-1/undo`,
      json('POST', { reverseBalance: false }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ success: true, flowId: FLOW });
    expect(historyRepo.undoHistoryItem).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      'hist-1',
      false,
    );
  });
});
