/**
 * In-process HTTP tests for the flow (budget parent) routes (no running
 * server, no DB): the Hono handlers run with auth/access-control and the
 * repositories stubbed via bun:test mock.module. Slice 5.1 renamed the wire
 * outright: routes are /budgets/:budgetId/flows..., the list response key is
 * `flows`, the reorder body key is `flows`, and the resolve/delete-event
 * request key is `flowEvent`. The old /items paths are GONE (404, locked by
 * a test below).
 * Locks the handler -> repository wiring: pgUserId + budgetId threading,
 * public-path branching, validation 400s, 404s, and the resolve/delete-event
 * delegation to createHistoryEntry with the FlowEventStatus enum.
 *
 * The same harness covers the account delete route (D-128): its query
 * validation, the route budget it passes down, and the mapping of the
 * repository's typed refusals. It lives here because bun's module mock of the
 * account repository is process-wide, so a second file mocking it would
 * collide with this one.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import type { Context, Next } from 'hono';
import { Hono } from 'hono';
import { InvalidReplacementCategoryError } from '../../errors/category.errors';
import {
  InvalidReplacementAccountError,
  OwnerRequiredForLinkedAccountError,
} from '../../errors/account.errors';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.NODE_ENV ||= 'test';

// bun's mock.module is PROCESS-GLOBAL and cannot be reliably un-registered:
// later test files in the same run import these modules and MUST get the real
// implementations. The real barrel bindings are captured as VALUES before
// mock.module runs (bun live-patches the already-imported namespace), and the
// mocked factories delegate back to the real ones once this file's tests
// finish (afterAll).
const realRepos = await import('../../repositories');
const realBarrel = { ...realRepos };
const realCreateFlowRepository = realRepos.createFlowRepository;
const realCreateHistoryRepository = realRepos.createHistoryRepository;
const realCreateCategoryRepository = realRepos.createCategoryRepository;
const realCreateAccountRepository = realRepos.createAccountRepository;
let routeMockActive = true;

afterAll(() => {
  routeMockActive = false;
});

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const FLOW = '33333333-3333-4333-8333-333333333333';
const SCHEDULE = '55555555-5555-4555-8555-555555555555';
const ACC = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAT = '44444444-4444-4444-8444-444444444444';

let usePublicPath = false;

const storedFlow = {
  id: FLOW,
  bgt: BUDGET,
  nm: 'Groceries',
  des: '',
  act: ACC,
  cat: CAT,
  auto: false,
  sort: 100,
  upd: '2026-07-01T12:00:00.000Z',
  sch: [],
};

const flowRepo = {
  findByBudgetId: mock(async () => [storedFlow]),
  findByPublicBudget: mock(async () => [storedFlow]),
  findByAccountId: mock(async () => [storedFlow]),
  findByPublicBudgetAccountId: mock(async () => [storedFlow]),
  findByCategoryId: mock(async () => [storedFlow]),
  findByPublicBudgetCategoryId: mock(async () => [storedFlow]),
  findById: mock(async (): Promise<unknown> => storedFlow),
  create: mock(async () => storedFlow),
  update: mock(async (): Promise<unknown> => storedFlow),
  delete: mock(async () => undefined),
  reorderFlows: mock(async () => 2),
  updateAccountReferences: mock(async () => 3),
  updateCategoryReferencesWithEvent: mock(async () => ({ count: 4 })),
  markScheduleResolved: mock(async () => undefined),
  markScheduleDeleted: mock(async () => undefined),
};

const historyRepo = {
  createHistoryEntry: mock(async () => 'hist-1'),
};

const categoryRepo = {
  findById: mock(async (): Promise<unknown> => null),
};

const XFR = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const OTHER_BUDGET = '66666666-6666-4666-8666-666666666666';
const storedAccounts: Record<string, unknown> = {
  [ACC]: { id: ACC, bgt: BUDGET, nm: 'Checking', bal: 7500, ver: 5 },
  [XFR]: { id: XFR, bgt: BUDGET, nm: 'Savings', bal: 12500, ver: 3 },
};
const accountRepo = {
  findById: mock(
    async (_pgUserId: string, id: string): Promise<unknown> =>
      storedAccounts[id] ?? null,
  ),
  delete: mock(async (): Promise<void> => {}),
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
    c.set('usePublicPath', usePublicPath);
    c.set('isPublic', usePublicPath);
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

const resourceLimit = { allowed: true, used: 1, limit: 250 };
mock.module('../../utils/resource-limits', () => ({
  checkResourceLimit: async () => ({ ...resourceLimit }),
}));

const delegatingFlowFactory = (
  ...args: Parameters<typeof realCreateFlowRepository>
) =>
  routeMockActive
    ? (flowRepo as unknown as ReturnType<typeof realCreateFlowRepository>)
    : realCreateFlowRepository(...args);
const delegatingHistoryFactory = (
  ...args: Parameters<typeof realCreateHistoryRepository>
) =>
  routeMockActive
    ? (historyRepo as unknown as ReturnType<typeof realCreateHistoryRepository>)
    : realCreateHistoryRepository(...args);
const delegatingCategoryFactory = (
  ...args: Parameters<typeof realCreateCategoryRepository>
) =>
  routeMockActive
    ? (categoryRepo as unknown as ReturnType<
        typeof realCreateCategoryRepository
      >)
    : realCreateCategoryRepository(...args);

const delegatingAccountFactory = (
  ...args: Parameters<typeof realCreateAccountRepository>
) =>
  routeMockActive
    ? (accountRepo as unknown as ReturnType<typeof realCreateAccountRepository>)
    : realCreateAccountRepository(...args);

mock.module('../../repositories', () => ({
  ...realBarrel,
  createFlowRepository: delegatingFlowFactory,
  createHistoryRepository: delegatingHistoryFactory,
  createCategoryRepository: delegatingCategoryFactory,
  createAccountRepository: delegatingAccountFactory,
}));

const { default: flowsApp } = await import('../flows');
const { default: accountsApp } = await import('../accounts');

const app = new Hono();
app.route('/api', flowsApp);
app.route('/api', accountsApp);

const json = (method: string, body: unknown) => ({
  method,
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const resolveEventPayload = () => ({
  flowEvent: {
    schId: SCHEDULE,
    pos: 1,
    dueOn: '2026-07-01T12:00:00.000Z',
    item: { id: FLOW },
  },
});

beforeEach(() => {
  usePublicPath = false;
  resourceLimit.allowed = true;
  for (const m of Object.values(flowRepo)) m.mockClear();
  historyRepo.createHistoryEntry.mockClear();
  categoryRepo.findById.mockClear();
  accountRepo.findById.mockClear();
  accountRepo.delete.mockReset();
  accountRepo.delete.mockResolvedValue(undefined);
  accountRepo.findById.mockImplementation(
    async (_pgUserId: string, id: string) => storedAccounts[id] ?? null,
  );
  flowRepo.findById.mockResolvedValue(storedFlow);
  flowRepo.update.mockResolvedValue(storedFlow);
  categoryRepo.findById.mockResolvedValue(null);
});

describe('GET flow collections (/flows paths)', () => {
  it('lists flows for the budget (private path) with pgUserId threading', async () => {
    const res = await app.request(`/api/budgets/${BUDGET}/flows`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { flows: unknown[] };
    expect(body.flows).toHaveLength(1);
    expect(flowRepo.findByBudgetId).toHaveBeenCalledWith(PG_USER_ID, BUDGET);
  });

  it('lists flows via the public path when usePublicPath is set', async () => {
    usePublicPath = true;
    const res = await app.request(`/api/budgets/${BUDGET}/flows`);
    expect(res.status).toBe(200);
    expect(flowRepo.findByPublicBudget).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
    );
    expect(flowRepo.findByBudgetId).not.toHaveBeenCalled();
  });

  it('lists flows by account (private + public)', async () => {
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/by-account/${ACC}`,
    );
    expect(res.status).toBe(200);
    expect(flowRepo.findByAccountId).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      ACC,
    );

    usePublicPath = true;
    res = await app.request(`/api/budgets/${BUDGET}/flows/by-account/${ACC}`);
    expect(res.status).toBe(200);
    expect(flowRepo.findByPublicBudgetAccountId).toHaveBeenCalled();
  });

  it('lists flows by category (private + public)', async () => {
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/by-category/${CAT}`,
    );
    expect(res.status).toBe(200);
    expect(flowRepo.findByCategoryId).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      CAT,
    );

    usePublicPath = true;
    res = await app.request(`/api/budgets/${BUDGET}/flows/by-category/${CAT}`);
    expect(res.status).toBe(200);
    expect(flowRepo.findByPublicBudgetCategoryId).toHaveBeenCalled();
  });

  it('gets a single flow and 404s when missing', async () => {
    let res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`);
    expect(res.status).toBe(200);
    expect(flowRepo.findById).toHaveBeenCalledWith(PG_USER_ID, FLOW, BUDGET);

    flowRepo.findById.mockResolvedValue(null);
    res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`);
    expect(res.status).toBe(404);
  });
});

describe('flow mutations (/flows paths, Flow-named repository)', () => {
  it('creates a flow (201) through createFlowRepository', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Groceries', act: ACC, cat: CAT }),
    );
    expect(res.status).toBe(201);
    expect(flowRepo.create).toHaveBeenCalled();
    const [pgUserId, budgetId] = flowRepo.create.mock.calls[0] as unknown[];
    expect(pgUserId).toBe(PG_USER_ID);
    expect(budgetId).toBe(BUDGET);
  });

  it('rejects a transfer flow without a destination account (400)', async () => {
    categoryRepo.findById.mockResolvedValue({ id: CAT, typ: 'T' });
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Move money', act: ACC, cat: CAT }),
    );
    expect(res.status).toBe(400);
    expect(flowRepo.create).not.toHaveBeenCalled();
  });

  it('updates a flow (PUT) and 404s for an unknown flow', async () => {
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { nm: 'Rent' }),
    );
    expect(res.status).toBe(200);
    expect(flowRepo.update).toHaveBeenCalledWith(PG_USER_ID, FLOW, {
      nm: 'Rent',
    });

    flowRepo.findById.mockResolvedValue(null);
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { nm: 'Rent' }),
    );
    expect(res.status).toBe(404);
  });

  it('partially updates a flow (PATCH)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { sort: 5 }),
    );
    expect(res.status).toBe(200);
    expect(flowRepo.update).toHaveBeenCalledWith(PG_USER_ID, FLOW, {
      sort: 5,
    });
  });

  it('deletes a flow and 404s for an unknown flow', async () => {
    let res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`, {
      method: 'DELETE',
    });
    expect(res.status).toBe(200);
    expect(flowRepo.delete).toHaveBeenCalledWith(PG_USER_ID, BUDGET, FLOW);

    flowRepo.findById.mockResolvedValue(null);
    res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`, {
      method: 'DELETE',
    });
    expect(res.status).toBe(404);
    expect(flowRepo.delete).toHaveBeenCalledTimes(1);
  });

  it('reorders flows through reorderFlows (renamed repository method + flows body key)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/reorder`,
      json('PUT', { flows: [{ id: FLOW, sort: 1 }] }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updated: 2 });
    expect(flowRepo.reorderFlows).toHaveBeenCalledWith(PG_USER_ID, BUDGET, [
      { id: FLOW, sort: 1 },
    ]);
  });

  it('bulk-updates account references', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-account-refs`,
      json('PUT', { oldAccountId: ACC, newAccountId: CAT }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updatedCount: 3 });
    expect(flowRepo.updateAccountReferences).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      ACC,
      CAT,
    );
  });

  it('answers 400 INVALID_REPLACEMENT_ACCOUNT when the repository refuses the account destination', async () => {
    flowRepo.updateAccountReferences.mockImplementationOnce(async () => {
      throw new InvalidReplacementAccountError();
    });
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-account-refs`,
      json('PUT', { oldAccountId: ACC, newAccountId: XFR }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; success?: boolean };
    expect(body.code).toBe('INVALID_REPLACEMENT_ACCOUNT');
    expect(body.success).toBeUndefined();
  });

  it('still succeeds with 0 when a valid account destination has nothing to move', async () => {
    flowRepo.updateAccountReferences.mockImplementationOnce(async () => 0);
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-account-refs`,
      json('PUT', { oldAccountId: ACC, newAccountId: XFR }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updatedCount: 0 });
  });

  it('answers 500 for an unexpected account-refs failure', async () => {
    flowRepo.updateAccountReferences.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-account-refs`,
      json('PUT', { oldAccountId: ACC, newAccountId: XFR }),
    );
    expect(res.status).toBe(500);
  });

  it('bulk-updates category references', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-category-refs`,
      json('PUT', { oldCategoryId: CAT, newCategoryId: ACC }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updatedCount: 4 });
    expect(flowRepo.updateCategoryReferencesWithEvent).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      CAT,
      ACC,
    );
  });

  it('answers 400 INVALID_REPLACEMENT_CATEGORY when the repository refuses the destination', async () => {
    flowRepo.updateCategoryReferencesWithEvent.mockImplementationOnce(
      async () => {
        throw new InvalidReplacementCategoryError();
      },
    );
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-category-refs`,
      json('PUT', { oldCategoryId: CAT, newCategoryId: ACC }),
    );
    expect(res.status).toBe(400);
    const body = (await res.json()) as { code: string; success?: boolean };
    expect(body.code).toBe('INVALID_REPLACEMENT_CATEGORY');
    expect(body.success).toBeUndefined();
  });

  it('still succeeds with 0 when a valid destination has nothing to move', async () => {
    flowRepo.updateCategoryReferencesWithEvent.mockImplementationOnce(
      async () => ({ count: 0 }),
    );
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-category-refs`,
      json('PUT', { oldCategoryId: CAT, newCategoryId: ACC }),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, updatedCount: 0 });
  });

  it('refuses a category-refs update with no destination (R013: never a blank category)', async () => {
    flowRepo.updateCategoryReferencesWithEvent.mockClear();
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/update-category-refs`,
      json('PUT', { oldCategoryId: CAT }),
    );
    expect(res.status).toBe(400);
    expect(flowRepo.updateCategoryReferencesWithEvent).not.toHaveBeenCalled();
  });
});

describe('flow event position + history endpoints', () => {
  it('marks a schedule position resolved (deprecated /resolve)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve`,
      json('POST', { position: 3, scheduleId: SCHEDULE }),
    );
    expect(res.status).toBe(201);
    expect(flowRepo.markScheduleResolved).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      SCHEDULE,
      3,
    );
  });

  it('marks a schedule position deleted (deprecated /delete-position)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/delete-position`,
      json('POST', { position: 4, scheduleId: SCHEDULE }),
    );
    expect(res.status).toBe(200);
    expect(flowRepo.markScheduleDeleted).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      SCHEDULE,
      4,
    );
  });

  it('resolve-event delegates to createHistoryEntry with status R (FlowEventStatus enum)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', resolveEventPayload()),
    );
    expect(res.status).toBe(200);
    // No account on the event: nothing to re-read.
    expect(await res.json()).toEqual({
      success: true,
      historyId: 'hist-1',
      accounts: [],
    });
    const call = historyRepo.createHistoryEntry.mock.calls[0] as unknown[];
    expect(call[0]).toBe(PG_USER_ID);
    expect(call[1]).toBe(BUDGET);
    expect(call[3]).toBe('R');
    expect(accountRepo.findById).not.toHaveBeenCalled();
  });

  it('resolve-event returns the event and transfer accounts re-read AFTER the resolve (R005)', async () => {
    let resolved = false;
    historyRepo.createHistoryEntry.mockImplementationOnce(async () => {
      resolved = true;
      return 'hist-1';
    });
    accountRepo.findById.mockImplementation(
      async (_pgUserId: string, id: string) => {
        // Read-after-commit: a re-read before the resolve would return the
        // pre-resolve version and defeat the point.
        expect(resolved).toBe(true);
        return storedAccounts[id] ?? null;
      },
    );
    const payload = resolveEventPayload();
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', {
        flowEvent: {
          ...payload.flowEvent,
          item: { id: FLOW, act: ACC, xfr: XFR },
        },
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: unknown[] };
    expect(body.accounts).toEqual([storedAccounts[ACC], storedAccounts[XFR]]);
    // Every read is the RLS-checked findById for THIS user.
    for (const call of accountRepo.findById.mock.calls) {
      expect(call[0]).toBe(PG_USER_ID);
    }
  });

  it("resolve-event prefers the change's accounts and reads each id once", async () => {
    const payload = resolveEventPayload();
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', {
        flowEvent: {
          ...payload.flowEvent,
          item: { id: FLOW, act: XFR, xfr: ACC },
          change: { act: ACC, xfr: ACC },
        },
      }),
    );

    expect(res.status).toBe(200);
    const body = (await res.json()) as { accounts: unknown[] };
    expect(body.accounts).toEqual([storedAccounts[ACC]]);
    expect(accountRepo.findById).toHaveBeenCalledTimes(1);
  });

  it('resolve-event drops accounts it cannot read or that belong to another budget', async () => {
    accountRepo.findById.mockImplementation(
      async (_pgUserId: string, id: string) =>
        id === ACC
          ? { ...(storedAccounts[ACC] as object), bgt: OTHER_BUDGET }
          : null,
    );
    const payload = resolveEventPayload();
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', {
        flowEvent: {
          ...payload.flowEvent,
          item: { id: FLOW, act: ACC, xfr: XFR },
        },
      }),
    );

    expect(res.status).toBe(200);
    expect(((await res.json()) as { accounts: unknown[] }).accounts).toEqual(
      [],
    );
  });

  it('resolve-event still succeeds when the account re-read fails (the resolve committed)', async () => {
    accountRepo.findById.mockImplementation(async () => {
      throw new Error('db blip');
    });
    const payload = resolveEventPayload();
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', {
        flowEvent: { ...payload.flowEvent, item: { id: FLOW, act: ACC } },
      }),
    );

    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      success: true,
      historyId: 'hist-1',
      accounts: [],
    });
  });

  it('delete-event delegates to createHistoryEntry with status D (FlowEventStatus enum)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/delete-event`,
      json('POST', resolveEventPayload()),
    );
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true, historyId: 'hist-1' });
    const call = historyRepo.createHistoryEntry.mock.calls[0] as unknown[];
    expect(call[3]).toBe('D');
  });

  it('rejects an invalid resolve-event payload (400 before any repository call)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', { flowEvent: { pos: 0 } }),
    );
    expect(res.status).toBe(400);
    expect(historyRepo.createHistoryEntry).not.toHaveBeenCalled();
  });

  it('rejects a legacy `itemEvent`-keyed resolve-event body (400)', async () => {
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', {
        itemEvent: {
          schId: SCHEDULE,
          pos: 1,
          dueOn: '2026-07-01T12:00:00.000Z',
          item: { id: FLOW },
        },
      }),
    );
    expect(res.status).toBe(400);
    expect(historyRepo.createHistoryEntry).not.toHaveBeenCalled();
  });
});

describe('legacy /items paths are gone (slice 5.1 direct rename)', () => {
  it('404s the old collection, entity, and event paths without touching a repository', async () => {
    const requests: Array<[string, RequestInit | undefined]> = [
      [`/api/budgets/${BUDGET}/items`, undefined],
      [`/api/budgets/${BUDGET}/items/${FLOW}`, undefined],
      [
        `/api/budgets/${BUDGET}/items`,
        json('POST', { nm: 'Groceries', act: ACC, cat: CAT }),
      ],
      [
        `/api/budgets/${BUDGET}/items/reorder`,
        json('PUT', { flows: [{ id: FLOW, sort: 1 }] }),
      ],
      [
        `/api/budgets/${BUDGET}/items/${FLOW}/resolve-event`,
        json('POST', resolveEventPayload()),
      ],
    ];
    for (const [path, init] of requests) {
      const res = await app.request(path, init);
      expect(res.status).toBe(404);
    }
    expect(flowRepo.findByBudgetId).not.toHaveBeenCalled();
    expect(flowRepo.create).not.toHaveBeenCalled();
    expect(flowRepo.reorderFlows).not.toHaveBeenCalled();
    expect(historyRepo.createHistoryEntry).not.toHaveBeenCalled();
  });
});

describe('flow route error and validation branches', () => {
  it('maps a repository failure to 500 with Flow copy on every read handler', async () => {
    flowRepo.findByBudgetId.mockRejectedValueOnce(new Error('db down'));
    let res = await app.request(`/api/budgets/${BUDGET}/flows`);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to fetch flows',
    );

    flowRepo.findByAccountId.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(`/api/budgets/${BUDGET}/flows/by-account/${ACC}`);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to fetch flows',
    );

    flowRepo.findByCategoryId.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(`/api/budgets/${BUDGET}/flows/by-category/${CAT}`);
    expect(res.status).toBe(500);

    flowRepo.findById.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`);
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to fetch flow',
    );
  });

  it('maps mutation failures to 500 with Flow copy (reorder, create, update, patch, delete)', async () => {
    flowRepo.reorderFlows.mockRejectedValueOnce(new Error('db down'));
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/reorder`,
      json('PUT', { flows: [{ id: FLOW, sort: 1 }] }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to reorder flows',
    );

    flowRepo.create.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Groceries', act: ACC, cat: CAT }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to create flow',
    );

    flowRepo.update.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { nm: 'Rent' }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to update flow',
    );

    flowRepo.update.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { sort: 9 }),
    );
    expect(res.status).toBe(500);

    flowRepo.delete.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`, {
      method: 'DELETE',
    });
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to delete flow',
    );
  });

  it('maps position/event failures to 500 with Flow copy', async () => {
    flowRepo.markScheduleResolved.mockRejectedValueOnce(new Error('db down'));
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve`,
      json('POST', { position: 3, scheduleId: SCHEDULE }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to resolve flow',
    );

    flowRepo.markScheduleDeleted.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/delete-position`,
      json('POST', { position: 4, scheduleId: SCHEDULE }),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to mark flow as deleted',
    );

    historyRepo.createHistoryEntry.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/resolve-event`,
      json('POST', resolveEventPayload()),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to resolve flow event',
    );

    historyRepo.createHistoryEntry.mockRejectedValueOnce(new Error('db down'));
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}/delete-event`,
      json('POST', resolveEventPayload()),
    );
    expect(res.status).toBe(500);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Failed to delete flow event',
    );
  });

  it('returns 429 with Flow copy when the resource limit is reached', async () => {
    resourceLimit.allowed = false;
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Groceries', act: ACC, cat: CAT }),
    );
    expect(res.status).toBe(429);
    expect(((await res.json()) as { error: string }).error).toContain(
      'Flow limit reached',
    );
    expect(flowRepo.create).not.toHaveBeenCalled();
  });

  it('validates transfer flows on create (xfr required, xfr !== act, no range/progress)', async () => {
    categoryRepo.findById.mockResolvedValue({ id: CAT, typ: 'T' });

    let res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Move', act: ACC, cat: CAT, xfr: ACC }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain(
      'Transfer destination must be different',
    );

    res = await app.request(
      `/api/budgets/${BUDGET}/flows`,
      json('POST', { nm: 'Move', act: ACC, cat: CAT, xfr: CAT, rng: true }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Transfer flows cannot use spending progress or a date range',
    );
    expect(flowRepo.create).not.toHaveBeenCalled();
  });

  it('validates transfer flows on PUT and PATCH updates', async () => {
    categoryRepo.findById.mockResolvedValue({ id: CAT, typ: 'T' });

    // Missing xfr on a transfer category
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { cat: CAT }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Transfer flows must specify a destination account (xfr field)',
    );

    // Same-account destination
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { cat: CAT, act: ACC, xfr: ACC }),
    );
    expect(res.status).toBe(400);

    // Tracking on a transfer flow
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { cat: CAT, xfr: CAT, rng: true }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Transfer flows cannot use spending progress or a date range',
    );

    // xfr === act without a category change (the standalone destination check)
    categoryRepo.findById.mockResolvedValue(null);
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { act: ACC, xfr: ACC }),
    );
    expect(res.status).toBe(400);
    expect(flowRepo.update).not.toHaveBeenCalled();
  });

  it('covers the symmetric PUT/PATCH transfer branches (range on PUT, missing xfr on PATCH)', async () => {
    categoryRepo.findById.mockResolvedValue({ id: CAT, typ: 'T' });

    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { cat: CAT, xfr: CAT, rng: true }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Transfer flows cannot use spending progress or a date range',
    );

    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { cat: CAT }),
    );
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Transfer flows must specify a destination account (xfr field)',
    );
    expect(flowRepo.update).not.toHaveBeenCalled();
  });

  it('PATCH 404s for an unknown flow and for an update that matches nothing', async () => {
    flowRepo.findById.mockResolvedValueOnce(null);
    let res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { sort: 9 }),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Flow not found',
    );

    flowRepo.update.mockResolvedValueOnce(null);
    res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PATCH', { sort: 9 }),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Flow not found',
    );
  });

  it('re-throws a version conflict from update so the global 409 handler sees it', async () => {
    const { VersionConflictError } = await import(
      '../../errors/version-conflict.error'
    );
    flowRepo.update.mockRejectedValueOnce(
      new VersionConflictError('Version conflict', 2, { id: FLOW }),
    );
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { nm: 'Rent' }),
    );
    // No global onError handler is mounted in this harness, so Hono maps the
    // re-thrown conflict to a bare 500; the point is the handler did NOT
    // swallow it into the 'Failed to update flow' JSON body.
    expect(res.status).toBe(500);
    const text = await res.text();
    expect(text).not.toContain('Failed to update flow');
  });

  it('update/patch/delete return 404 when the flow update matches nothing', async () => {
    flowRepo.update.mockResolvedValue(null);
    const res = await app.request(
      `/api/budgets/${BUDGET}/flows/${FLOW}`,
      json('PUT', { nm: 'Rent' }),
    );
    expect(res.status).toBe(404);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Flow not found',
    );
  });

  it('strips bnk from a single public flow read', async () => {
    usePublicPath = true;
    flowRepo.findById.mockResolvedValue({ ...storedFlow, bnk: 'GROC 123' });
    const res = await app.request(`/api/budgets/${BUDGET}/flows/${FLOW}`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as Record<string, unknown>;
    expect(body.bnk).toBeUndefined();
    expect(body.nm).toBe('Groceries');
  });
});

describe('DELETE /budgets/:budgetId/accounts/:id (D-128)', () => {
  const del = (query = '') =>
    app.request(`/api/budgets/${BUDGET}/accounts/${ACC}${query}`, {
      method: 'DELETE',
    });

  it('passes the route budget and the replacement to the repository', async () => {
    const res = await del(`?replacementAccountId=${XFR}`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ success: true });
    expect(accountRepo.delete).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      ACC,
      XFR,
    );
  });

  it('deletes with no replacement (the flows go with the account)', async () => {
    const res = await del();
    expect(res.status).toBe(200);
    expect(accountRepo.delete).toHaveBeenCalledWith(
      PG_USER_ID,
      BUDGET,
      ACC,
      undefined,
    );
  });

  it('answers 400 for a replacement that is not a UUID, before the repository runs', async () => {
    const res = await del('?replacementAccountId=nope');
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toBe(
      'Invalid input',
    );
    expect(accountRepo.delete).not.toHaveBeenCalled();
  });

  it('maps an invalid replacement to 400 INVALID_REPLACEMENT_ACCOUNT', async () => {
    accountRepo.delete.mockImplementationOnce(async () => {
      throw new InvalidReplacementAccountError();
    });
    const res = await del(`?replacementAccountId=${XFR}`);
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({
      error: 'The replacement must be another account in this budget.',
      code: 'INVALID_REPLACEMENT_ACCOUNT',
    });
  });

  it('still maps the bank-linked owner rule to 403', async () => {
    accountRepo.delete.mockImplementationOnce(async () => {
      throw new OwnerRequiredForLinkedAccountError();
    });
    const res = await del();
    expect(res.status).toBe(403);
    expect(((await res.json()) as { code: string }).code).toBe(
      'OWNER_REQUIRED_FOR_LINKED_ACCOUNT',
    );
  });

  it('answers 500 for an unexpected failure', async () => {
    accountRepo.delete.mockImplementationOnce(async () => {
      throw new Error('boom');
    });
    const res = await del();
    expect(res.status).toBe(500);
  });
});
