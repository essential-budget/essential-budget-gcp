#!/usr/bin/env bun
/**
 * Public Budget Route Parity
 *
 * Locks in the HTTP-level behavior of every view-gate route that currently
 * branches on `usePublicPath`, plus the two routes the
 * 2026-05-02-public-viewer-missing-changes incident proved had no branch at
 * all. Existing coverage in budgets-crud.test.ts already validates bootstrap
 * include=accounts/items for owner-of-public-budget vs subscriber, so this
 * file fills the gaps:
 *
 *   - GET /api/budgets/:id/accounts                 (subscriber masking, owner real)
 *   - GET /api/budgets/:id/categories
 *   - GET /api/budgets/:id/flows                    (bnk strip both)
 *   - GET /api/budgets/:id/flows/by-account/:id     (bnk strip both)
 *   - GET /api/budgets/:id/flows/by-category/:id    (bnk strip both)
 *   - GET /api/budgets/:id/changes                  ← bug: subscriber got [] before fix
 *   - GET /api/budgets/:id/bootstrap?include=changes      ← same bug surface
 *   - GET /api/budgets/:id/bootstrap?include=categories   (uncovered)
 *
 * The bug-surface assertions fail against the pre-fix tree (subscriber sees
 * empty changes) and pass once findByPublicBudget is wired in for changes.
 * Every other assertion must pass before AND after the refactor — that's the
 * point: the refactor moves usePublicPath into middleware without changing
 * what any of these endpoints return.
 */

import { describe, it, expect, beforeAll, afterAll } from 'bun:test';
import { createTestUser, cleanupTestUsers } from './utils/test-auth';
import { apiRequest, setUsernameForTestUser, db } from './utils/test-helpers';
import type { TestUser } from './utils/test-auth';

interface AccountRow {
  id: string;
  nm: string;
  typ?: string;
  bal?: number;
}

interface CategoryRow {
  id: string;
  nm: string;
  typ?: string;
}

interface ItemRow {
  id: string;
  nm: string;
  bnk?: string;
  cat?: string | null;
  act?: string | null;
}

interface ChangeRow {
  id: string;
  itemId: string;
  schId: string;
  pos: number;
  sort?: number | null;
  payOn?: string | null;
  nm?: string | null;
}

interface BootstrapResponse {
  budget: { id: string; acc: number };
  accounts?: AccountRow[];
  categories?: CategoryRow[];
  items?: ItemRow[];
  changes?: ChangeRow[];
}

interface ItemResponse {
  id: string;
  sch: Array<{ id: string; amt: number }>;
}

const BNK_VALUE = 'STARBUCKS #99';
const REAL_ACCOUNT_NAME = 'Real Checking Name';

describe('Public Budget Route Parity', () => {
  let owner: TestUser;
  let subscriber: TestUser;
  let outsider: TestUser;
  let budgetId: string;
  let accountId: string;
  let categoryId: string;
  let itemId: string;
  let scheduleId: string;

  beforeAll(async () => {
    await db.cleanupTestUsers();

    owner = await createTestUser({ displayName: 'Parity Owner' });
    subscriber = await createTestUser({ displayName: 'Parity Subscriber' });
    outsider = await createTestUser({ displayName: 'Parity Outsider' });

    await setUsernameForTestUser(owner);
    await setUsernameForTestUser(subscriber);
    await setUsernameForTestUser(outsider);

    await db.grantPremiumByFirebaseUid(owner.uid);

    const budgetRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: '/api/budgets',
      user: owner,
      body: { nm: 'Parity Budget', cur: 'USD' },
    });
    budgetId = budgetRes.data.id;

    const accountRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/accounts`,
      user: owner,
      body: { nm: REAL_ACCOUNT_NAME, bal: 10000, sort: 1, typ: 'checking' },
    });
    accountId = accountRes.data.id;

    const categoryRes = await apiRequest<{ id: string }>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/categories`,
      user: owner,
      body: { nm: 'Coffee', typ: 'E', sort: 1 },
    });
    categoryId = categoryRes.data.id;

    const itemRes = await apiRequest<ItemResponse>({
      method: 'POST',
      path: `/api/budgets/${budgetId}/flows`,
      user: owner,
      body: {
        nm: 'Tracked Item',
        cat: categoryId,
        act: accountId,
        auto: false,
        sort: 1,
        bnk: BNK_VALUE,
        sch: [
          {
            amt: 5000,
            rep: true,
            weekly: false,
            evy: 1,
            dts: [1, 15],
          },
        ],
      },
    });
    itemId = itemRes.data.id;
    scheduleId = itemRes.data.sch[0].id;

    // Three change records — sort, payOn, name — one of each override that
    // calculateFlowEvents overlays on the planner. These are the rows the
    // public viewer didn't see before the fix.
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/changes`,
      user: owner,
      body: { itemId, schId: scheduleId, pos: 20260101, sort: 3.5 },
    });
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/changes`,
      user: owner,
      body: { itemId, schId: scheduleId, pos: 20260115, payOn: '2026-01-16' },
    });
    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/changes`,
      user: owner,
      body: { itemId, schId: scheduleId, pos: 20260201, nm: 'Renamed Event' },
    });

    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/make-public`,
      user: owner,
    });

    await apiRequest({
      method: 'POST',
      path: `/api/budgets/${budgetId}/add-public`,
      user: subscriber,
    });
  });

  afterAll(async () => {
    await cleanupTestUsers([owner, subscriber, outsider]);
    await db.close();
  });

  // -------------------------------------------------------------------------
  // GET /accounts — subscriber names are masked; owner sees real names
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/accounts', () => {
    it('subscriber sees masked account names', async () => {
      const res = await apiRequest<{ accounts: AccountRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/accounts`,
        user: subscriber,
      });
      expect(res.status).toBe(200);
      const checking = res.data.accounts.find((a) => a.typ === 'checking');
      expect(checking).toBeDefined();
      expect(checking!.nm).not.toBe(REAL_ACCOUNT_NAME);
      expect(checking!.nm.toLowerCase()).toContain('checking');
    });

    it('owner of the public budget still sees real account names', async () => {
      const res = await apiRequest<{ accounts: AccountRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/accounts`,
        user: owner,
      });
      expect(res.status).toBe(200);
      const checking = res.data.accounts.find((a) => a.typ === 'checking');
      expect(checking).toBeDefined();
      expect(checking!.nm).toBe(REAL_ACCOUNT_NAME);
    });

    it('non-subscribed outsider is rejected', async () => {
      const res = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/accounts`,
        user: outsider,
      });
      expect(res.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // GET /categories — subscriber and owner see the same set
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/categories', () => {
    it('subscriber and owner receive the same set of categories', async () => {
      const ownerRes = await apiRequest<{ categories: CategoryRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: owner,
      });
      const subRes = await apiRequest<{ categories: CategoryRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/categories`,
        user: subscriber,
      });
      expect(ownerRes.status).toBe(200);
      expect(subRes.status).toBe(200);
      const ownerIds = new Set(ownerRes.data.categories.map((c) => c.id));
      const subIds = new Set(subRes.data.categories.map((c) => c.id));
      expect(subIds).toEqual(ownerIds);
      expect(subIds.has(categoryId)).toBe(true);
    });
  });

  // -------------------------------------------------------------------------
  // GET /flows — bnk stripped on every response from a public budget
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/flows', () => {
    it('subscriber sees items with bnk stripped', async () => {
      const res = await apiRequest<{ flows: ItemRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows`,
        user: subscriber,
      });
      expect(res.status).toBe(200);
      const item = res.data.flows.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });

    it('owner of public budget also has bnk stripped (legal compliance)', async () => {
      const res = await apiRequest<{ flows: ItemRow[] }>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows`,
        user: owner,
      });
      expect(res.status).toBe(200);
      const item = res.data.flows.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });
  });

  // -------------------------------------------------------------------------
  // GET /items/by-account/:accountId — same bnk-strip rule
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/flows/by-account/:accountId', () => {
    it('subscriber sees items with bnk stripped', async () => {
      const res = await apiRequest<ItemRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-account/${accountId}`,
        user: subscriber,
      });
      expect(res.status).toBe(200);
      expect(res.data).toBeArray();
      const item = res.data.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });

    it('owner sees the same set with bnk stripped', async () => {
      const res = await apiRequest<ItemRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-account/${accountId}`,
        user: owner,
      });
      expect(res.status).toBe(200);
      const item = res.data.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });
  });

  // -------------------------------------------------------------------------
  // GET /items/by-category/:categoryId — same bnk-strip rule
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/flows/by-category/:categoryId', () => {
    it('subscriber sees items with bnk stripped', async () => {
      const res = await apiRequest<ItemRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-category/${categoryId}`,
        user: subscriber,
      });
      expect(res.status).toBe(200);
      const item = res.data.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });

    it('owner sees the same set with bnk stripped', async () => {
      const res = await apiRequest<ItemRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/flows/by-category/${categoryId}`,
        user: owner,
      });
      expect(res.status).toBe(200);
      const item = res.data.find((i) => i.id === itemId);
      expect(item).toBeDefined();
      expect(item).not.toHaveProperty('bnk');
    });
  });

  // -------------------------------------------------------------------------
  // GET /changes — the bug fix surface
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/changes', () => {
    it('subscriber receives the same change set the owner does', async () => {
      const ownerRes = await apiRequest<ChangeRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: owner,
      });
      const subRes = await apiRequest<ChangeRow[]>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: subscriber,
      });
      expect(ownerRes.status).toBe(200);
      expect(subRes.status).toBe(200);
      expect(ownerRes.data).toBeArray();
      expect(subRes.data).toBeArray();

      // Bug repro: pre-fix the subscriber gets [] and this assertion fails.
      expect(subRes.data.length).toBe(ownerRes.data.length);
      expect(subRes.data.length).toBeGreaterThanOrEqual(3);

      const ownerIds = new Set(ownerRes.data.map((c) => c.id));
      const subIds = new Set(subRes.data.map((c) => c.id));
      expect(subIds).toEqual(ownerIds);

      const byPos = (rows: ChangeRow[]) =>
        Object.fromEntries(rows.map((r) => [r.pos, r]));
      const ownersByPos = byPos(ownerRes.data);
      const subsByPos = byPos(subRes.data);
      expect(subsByPos[20260101]?.sort).toBe(
        ownersByPos[20260101]?.sort ?? null,
      );
      expect(subsByPos[20260115]?.payOn).toBe(
        ownersByPos[20260115]?.payOn ?? null,
      );
      expect(subsByPos[20260201]?.nm).toBe(ownersByPos[20260201]?.nm ?? null);
    });

    it('non-subscribed outsider is rejected', async () => {
      const res = await apiRequest({
        method: 'GET',
        path: `/api/budgets/${budgetId}/changes`,
        user: outsider,
      });
      expect(res.status).toBe(403);
    });
  });

  // -------------------------------------------------------------------------
  // GET /bootstrap — the bug fix also has to land for the include=changes
  // path. Uncovered include=categories also locked in here.
  // -------------------------------------------------------------------------
  describe('GET /api/budgets/:budgetId/bootstrap', () => {
    it('subscriber bootstrap include=changes returns the owner change set', async () => {
      const ownerRes = await apiRequest<BootstrapResponse>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/bootstrap?include=changes`,
        user: owner,
      });
      const subRes = await apiRequest<BootstrapResponse>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/bootstrap?include=changes`,
        user: subscriber,
      });
      expect(ownerRes.status).toBe(200);
      expect(subRes.status).toBe(200);
      expect(ownerRes.data.changes).toBeArray();
      expect(subRes.data.changes).toBeArray();
      expect(subRes.data.changes!.length).toBe(ownerRes.data.changes!.length);
      const ownerIds = new Set(ownerRes.data.changes!.map((c) => c.id));
      const subIds = new Set(subRes.data.changes!.map((c) => c.id));
      expect(subIds).toEqual(ownerIds);
    });

    it('subscriber bootstrap include=categories returns the owner category set', async () => {
      const ownerRes = await apiRequest<BootstrapResponse>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/bootstrap?include=categories`,
        user: owner,
      });
      const subRes = await apiRequest<BootstrapResponse>({
        method: 'GET',
        path: `/api/budgets/${budgetId}/bootstrap?include=categories`,
        user: subscriber,
      });
      expect(ownerRes.status).toBe(200);
      expect(subRes.status).toBe(200);
      const ownerIds = new Set(ownerRes.data.categories!.map((c) => c.id));
      const subIds = new Set(subRes.data.categories!.map((c) => c.id));
      expect(subIds).toEqual(ownerIds);
      expect(subIds.has(categoryId)).toBe(true);
    });
  });
});
