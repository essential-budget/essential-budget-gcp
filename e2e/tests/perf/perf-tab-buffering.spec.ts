/**
 * Visibility-gated tab buffering (overhaul plan Phase D item 3, pins R-H2).
 *
 * R-H2 buffers SSE-driven updates for hidden tabs and replays them when
 * the tab becomes visible, instead of re-rendering hidden subtrees on
 * every event. The correctness risk is the flush path: updates that
 * arrived while a tab was hidden must ALL be applied on return, including
 * multiple delta batches.
 *
 * Scenario: two browser contexts as the same user on the same budget.
 * Client B sits on History (its Planner is hidden); client A resolves TWO
 * different events. B's History receives both rows live; when B returns
 * to the Planner both resolved events must be gone (the buffered deltas
 * replayed).
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TABBUF_BUDGET_ID as TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
  createCategory,
  createItem,
} from '../../utils/api-factory';
import {
  resolveEvent,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
} from '../../utils/test-helpers';
import type { Locator, Page } from '@playwright/test';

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
  test('updates buffered while the Planner is hidden are all applied on return', async ({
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
    // NOTE: the dedicated budget starts empty, so History shows its
    // empty-state (no grid) until A's resolves arrive. Don't assert the
    // grid here; the post-resolve scrollGridUntilRowVisible below waits for
    // the grid to render once rows exist.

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

    // B returns to the Planner: the R-H2 contract is FLUSH CORRECTNESS -
    // every update buffered while the tab was hidden is applied on return.
    // Both resolved events must be gone from B's planner.
    await clientB.locator('ion-tab-button[tab="planner"]').click();
    await expect(clientB).toHaveURL(/.*\/planner/, { timeout: 5000 });

    // Clear B's planner search so BOTH item checks are meaningful: the
    // search box still holds itemNames[1] from earlier (the planner subtree
    // is kept alive - that is the point of R-H2), which would otherwise
    // filter itemNames[0] out and make its absence trivially true.
    const searchInputB = clientB.locator('ion-searchbar input');
    if (await searchInputB.isVisible().catch(() => false)) {
      await searchInputB.fill('');
      await clientB.waitForTimeout(800); // search debounce
    }

    // On this dedicated budget B has only the two now-resolved items, so
    // after the flush the planner is empty - it renders the empty state,
    // NOT a grid. So assert row ABSENCE directly (works with or without a
    // grid) and let toPass wait for the flush: before the flush the two
    // events still show as scheduled rows (count > 0); after it, zero.
    await expect(async () => {
      for (const nm of itemNames) {
        await expect(
          clientB.locator('.ag-row').filter({ hasText: nm }),
        ).toHaveCount(0);
      }
    }).toPass({ timeout: 20000 });

    // NOTE: we do NOT assert a bootstrap-refetch count here. A consistency
    // refetch is a VALID recovery (not a regression), and its count is
    // non-deterministic when the whole suite runs in parallel against the
    // shared seeded budget: other specs' mutations interleave on B's SSE
    // stream and legitimately trip the out-of-order force-refresh. The
    // dedicated offline-replay test (real-time-updates.spec.ts) pins the
    // bounded-recovery behavior in isolation; here the buffered-flush
    // correctness above is the R-H2 contract under test.
  });
});
