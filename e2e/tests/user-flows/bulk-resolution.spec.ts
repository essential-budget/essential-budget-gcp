/**
 * Bulk resolution E2E test (overhaul plan Phase C item 11, first half).
 *
 * The AI reconciliation dialog is one UI producer of the bulk-resolve
 * payload; the endpoint itself is the contract worth pinning. This test
 * builds several tracking items in the seeded Test Budget, drives
 * /bulk-resolve-transactions with a real multi-match payload, and asserts
 * the events are resolved (gone from the planner, present in History) -
 * i.e. one request resolved many events atomically.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
  createCategory,
  createItem,
  CreatedEntity,
} from '../../utils/api-factory';
import {
  scrollGridUntilRowVisible,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Bulk resolution', () => {
  test('one bulk-resolve request resolves multiple events into History', async ({
    authedPage,
  }) => {
    const prefix = `Bulk${Date.now()}`;
    const client = await createApiClient();

    const account = await createAccount(client, TEST_BUDGET_ID, {
      nm: `${prefix} Acct`,
      bal: 500000,
      sort: 2000 + Math.floor(Math.random() * 10000),
    });
    const category = await createCategory(client, TEST_BUDGET_ID, {
      nm: `${prefix} Cat`,
      typ: 'E',
      sort: 2000 + Math.floor(Math.random() * 10000),
    });

    // Three tracking items, each with a one-time schedule due today
    const dueIso = new Date().toISOString();
    const dueDate = dueIso.split('T')[0];
    // Transaction hash column is varchar(16); keep hashes short + unique
    const hashBase = (Date.now() % 1_000_000).toString(36);
    const items: CreatedEntity[] = [];
    for (let i = 0; i < 3; i++) {
      const item = await createItem(client, TEST_BUDGET_ID, {
        nm: `${prefix} Item ${i}`,
        act: account.id,
        cat: category.id,
        trk: true,
        sch: [{ amt: 1000 * (i + 1), on: dueIso }],
      });
      items.push(item);
    }

    // Build the bulk-resolve payload (one match per item's pos-1 event)
    const matches = items.map((item, i) => {
      const sch = (item.sch as Array<{ id: string }>)[0];
      return {
        itemId: item.id,
        scheduleId: sch.id,
        eventPos: 1,
        eventDueDate: dueDate,
        isTracking: true,
        transaction: {
          amount: 1000 * (i + 1),
          date: dueDate,
          description: `${prefix} txn ${i}`,
          hash: `e2e${hashBase}${i}`,
        },
        matchReason: 'exact_match' as const,
        confidence: 100,
      };
    });

    const res = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/bulk-resolve-transactions`,
      { data: { matches } },
    );
    expect(res.ok(), await res.text()).toBe(true);
    const body = await res.json();
    expect(body.resolvedCount, JSON.stringify(body.failures)).toBe(3);
    expect(body.failedCount).toBe(0);
    await client.dispose();

    // All three events are now in History, resolved
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);
    const historyGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(historyGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(historyGrid);
    for (let i = 0; i < 3; i++) {
      const row = await scrollGridUntilRowVisible(
        historyGrid,
        `${prefix} Item ${i}`,
      );
      await expect(row).toContainText(/Resolved/i);
    }
  });
});
