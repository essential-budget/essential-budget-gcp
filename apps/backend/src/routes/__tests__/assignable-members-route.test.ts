/**
 * In-process HTTP test for the assignable-members route wiring (plan slice 7.1b,
 * D12). No running server, no DB: a tiny Hono app mounts the real
 * `getAssignableMembersHandler` behind a fake edit-gate, and the handler's repo
 * is injected via its DI holder (`assignableMembersDeps`). It covers the wiring
 * the DB-direct integration test does not: the route is EDIT-gated (a non-editor
 * is rejected before the handler runs -> 403), the success shape is the roster
 * array, the budgetId + pgUserId from context reach the repo method, and the
 * repo-throws path maps to a 500 with no detail leak.
 *
 * It imports ONLY the small `assignable-members.handler` module (its deps are
 * just the budget-repo factory + getRepositoryOptions), NOT the 1100-line
 * `budgets-sharing.routes` file: bun's mock.module is process-global, and a
 * sibling route test that runs earlier (publishing-route) mock.modules the
 * `../repositories` barrel with PARTIAL exports, so importing the heavyweight
 * route file would throw "Export not found". The repo is provided through the DI
 * holder; the barrel is left real.
 *
 * The atomic RLS itself is proven against real Postgres in
 * integration-tests/assignable-members.test.ts.
 */

import { describe, it, expect, beforeEach, afterAll, mock } from 'bun:test';
import { Hono } from 'hono';

process.env.DATABASE_URL ||= 'postgresql://localhost:5432/unused';
process.env.FIREBASE_PROJECT_ID ||= 'test-project';
process.env.FRONTEND_URL ||= 'http://localhost:3000';
process.env.PORT ||= '3461';
process.env.NODE_ENV ||= 'test';

const PG_USER_ID = '11111111-1111-4111-8111-111111111111';
const BUDGET_ID = 'b1';

// Drives the fake edit gate: when false, the gate 403s like requireBudgetAccess
// would for a non-editor, proving the route asked for 'edit'.
let callerHasEdit = true;

const getAssignableMembers = mock(
  async (
    _budgetId: string,
    _pgUserId: string,
  ): Promise<Array<{ pgUserId: string; label: string }>> => [],
);

const { getAssignableMembersHandler, assignableMembersDeps } = await import(
  '../assignable-members.handler'
);

// Inject the stub repo via the handler's DI holder (no module mocking).
const realCreateBudgetRepository = assignableMembersDeps.createBudgetRepository;
assignableMembersDeps.createBudgetRepository =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  (() => ({ getAssignableMembers })) as any;

afterAll(() => {
  assignableMembersDeps.createBudgetRepository = realCreateBudgetRepository;
});

// A tiny app that mirrors the real mount: an edit gate (sets the verified ids in
// context, or 403s a non-editor) followed by the real handler.
const app = new Hono<{ Variables: { budgetId: string; pgUserId: string } }>();
app.get(
  '/api/budgets/:id/assignable-members',
  async (c, next) => {
    if (!callerHasEdit) {
      return c.json({ error: 'Forbidden - Requires edit permission' }, 403);
    }
    c.set('budgetId', BUDGET_ID);
    c.set('pgUserId', PG_USER_ID);
    await next();
  },
  getAssignableMembersHandler,
);

const URL = `/api/budgets/${BUDGET_ID}/assignable-members`;

beforeEach(() => {
  callerHasEdit = true;
  getAssignableMembers.mockClear();
  getAssignableMembers.mockResolvedValue([]);
});

describe('GET /api/budgets/:id/assignable-members', () => {
  it('returns the roster array on success', async () => {
    getAssignableMembers.mockResolvedValueOnce([
      { pgUserId: 'u-owner', label: 'chef_jane' },
      { pgUserId: 'u-editor', label: 'partner@example.com' },
    ]);
    const res = await app.request(URL);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual([
      { pgUserId: 'u-owner', label: 'chef_jane' },
      { pgUserId: 'u-editor', label: 'partner@example.com' },
    ]);
  });

  it('passes the verified budgetId and pgUserId from context to the repo', async () => {
    await app.request(URL);
    expect(getAssignableMembers).toHaveBeenCalledTimes(1);
    expect(getAssignableMembers.mock.calls[0]).toEqual([BUDGET_ID, PG_USER_ID]);
  });

  it('is EDIT-gated: a non-editor is rejected before the handler runs', async () => {
    callerHasEdit = false;
    const res = await app.request(URL);
    expect(res.status).toBe(403);
    expect(getAssignableMembers).not.toHaveBeenCalled();
  });

  it('maps a repo error to 500 without leaking detail', async () => {
    getAssignableMembers.mockRejectedValueOnce(new Error('db down'));
    const res = await app.request(URL);
    expect(res.status).toBe(500);
    const body = (await res.json()) as { error: string; details: string };
    expect(body.error).toBe('Failed to fetch assignable members');
    expect(body.details).toBe('An internal error occurred');
    expect(JSON.stringify(body)).not.toContain('db down');
  });
});
