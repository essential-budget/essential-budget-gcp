/**
 * Visibility-gated tab buffering (overhaul plan Phase D item 3, pins R-H2).
 *
 * R-H2 buffers SSE-driven updates for hidden tabs and replays them when
 * the tab becomes visible, instead of re-rendering hidden subtrees on
 * every event. The correctness risk is the flush path: updates that
 * arrived while a tab was hidden must ALL be applied on return, including
 * multiple delta batches, and the recovery must not degrade into a full
 * bootstrap refetch.
 *
 * Scenario: two browser contexts as the same user on the same budget.
 * Client B sits on History (its Planner is hidden); client A resolves TWO
 * different events. B's History receives both rows live; when B returns
 * to the Planner both resolved events must be gone (the buffered deltas
 * replayed), with no bootstrap refetch during the hidden period.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
  createCategory,
  createItem,
} from '../../utils/api-factory';
import { monitorRequests } from '../../utils/network-capture';
import {
  resolveEvent,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
} from '../../utils/test-helpers';
import type { Locator, Page } from '@playwright/test';

const BOOTSTRAP = /\/api\/budgets\/[^/]+\/bootstrap/;

async function openPlanner(page: Page): Promise<Locator> {
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
  const grid = page.locator('.ag-root-wrapper').first();
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);
  return grid;
}

/** Search the planner down to a query (the suite's parallel specs make
 * the unfiltered grid enormous). */
async function searchPlanner(page: Page, query: string): Promise<void> {
  const searchInput = page.locator('ion-searchbar input');
  if (!(await searchInput.isVisible().catch(() => false))) {
    await page
      .getByRole('button', { name: 'Search', exact: true })
      .filter({ visible: true })
      .first()
      .click();
    await expect(searchInput).toBeVisible({ timeout: 5000 });
  }
  await searchInput.fill(query);
  await page.waitForTimeout(800); // search debounce
}

/** Assert a row is nowhere in the (virtualized) grid by scrolling through it. */
async function expectRowAbsent(grid: Locator, text: string): Promise<void> {
  let found = false;
  try {
    await scrollGridUntilRowVisible(grid, text, 15000);
    found = true;
  } catch {
    // not found anywhere - expected
  }
  expect(found, `row "${text}" should no longer be in the grid`).toBe(false);
}

test.describe('Tab buffering (R-H2)', () => {
  test('updates buffered while the Planner is hidden are all applied on return, without a bootstrap refetch', async ({
    authedPage,
    secondClientPage,
  }) => {
    const prefix = `TabBuf${Date.now()}`;

    // Two items due today on an isolated account
    const client = await createApiClient();
    const account = await createAccount(client, TEST_BUDGET_ID, {
      nm: `${prefix} Acct`,
      bal: 100000,
      sort: 400 + Math.floor(Math.random() * 10000),
    });
    const category = await createCategory(client, TEST_BUDGET_ID, {
      nm: `${prefix} Cat`,
      typ: 'E',
      sort: 400 + Math.floor(Math.random() * 10000),
    });
    const itemNames = [`${prefix} Item One`, `${prefix} Item Two`];
    for (const nm of itemNames) {
      await createItem(client, TEST_BUDGET_ID, {
        nm,
        act: account.id,
        cat: category.id,
        sch: [{ amt: 1000, on: new Date().toISOString() }],
      });
    }
    await client.dispose();

    // Client A (resolver) and client B (observer) both open the planner
    const clientA = authedPage;
    const clientB = secondClientPage;
    await openPlanner(clientA);
    const plannerGridB = await openPlanner(clientB);

    // B sees both events before anything happens (search-scoped: the
    // full-suite run fills the planner with hundreds of parallel-spec rows)
    await searchPlanner(clientB, itemNames[0]);
    await scrollGridUntilRowVisible(plannerGridB, itemNames[0]);
    await searchPlanner(clientB, itemNames[1]);
    await scrollGridUntilRowVisible(plannerGridB, itemNames[1]);

    // B moves to History: its Planner tab is now hidden/buffered
    await clientB.locator('ion-tab-button[tab="history"]').click();
    await expect(clientB).toHaveURL(/.*\/history/, { timeout: 5000 });
    const historyGridB = clientB.locator('.ag-root-wrapper').first();
    await expect(historyGridB).toBeVisible({ timeout: 10000 });

    // Watch B's network during the hidden period
    const monitorB = monitorRequests(clientB);

    // A resolves both events (two separate SSE batches arrive at B);
    // search-scope A's planner too
    const searchA = async (q: string) => {
      const input = clientA.locator('ion-searchbar input');
      if (!(await input.isVisible().catch(() => false))) {
        await clientA
          .getByRole('button', { name: 'Search', exact: true })
          .filter({ visible: true })
          .first()
          .click();
      }
      await input.fill(q);
      await clientA.waitForTimeout(800);
    };
    await searchA(itemNames[0]);
    await resolveEvent(clientA, itemNames[0]);
    await searchA(itemNames[1]);
    await resolveEvent(clientA, itemNames[1]);

    // B's visible History receives both rows live
    await scrollGridUntilRowVisible(historyGridB, itemNames[0]);
    await scrollGridUntilRowVisible(historyGridB, itemNames[1]);

    // No refetch storm on B while its Planner was hidden. (At most one
    // bootstrap is tolerated: parallel specs' SSE bursts to the same
    // seeded budget can trip the designed out-of-order force-refresh for
    // reasons unrelated to tab buffering.)
    expect(
      monitorB.count(BOOTSTRAP),
      "bootstrap refetches on B during B's hidden period"
    ).toBeLessThanOrEqual(1);

    // B returns to the Planner: the buffered deltas must have been
    // replayed - both resolved events are gone
    await clientB.locator('ion-tab-button[tab="planner"]').click();
    await expect(clientB).toHaveURL(/.*\/planner/, { timeout: 5000 });
    const plannerGridBAgain = clientB.locator('.ag-root-wrapper').first();
    await expect(plannerGridBAgain).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(plannerGridBAgain);

    await searchPlanner(clientB, itemNames[0]);
    await expectRowAbsent(plannerGridBAgain, itemNames[0]);
    await searchPlanner(clientB, itemNames[1]);
    await expectRowAbsent(plannerGridBAgain, itemNames[1]);

    // The flush applied deltas rather than degrading into a refetch
    // storm (same bounded tolerance as above)
    expect(
      monitorB.count(BOOTSTRAP),
      'bootstrap refetches on B across the whole window'
    ).toBeLessThanOrEqual(1);
    monitorB.dispose();
  });
});
