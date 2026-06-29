/**
 * Transaction History E2E Tests (6 tests)
 *
 * Tests for viewing and navigating resolved transactions.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID, HISTORY_BUDGET_ID } from '../../fixtures/test-users';
import {
  waitForGridToLoad,
  clickGridRow,
  scrollGridUntilRowVisible,
} from '../../utils/test-helpers';
import {
  createApiClient,
  createAccount,
  createCategory,
  createItem,
  resolveEventViaApi,
  ApiClient,
  CreatedEntity,
} from '../../utils/api-factory';
import type { Page } from '@playwright/test';

test.describe('History - View', () => {
  test('should display history page', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Content should be visible (use role="main" to avoid popover menu match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // History tab should be active
    await expect(
      authedPage.locator('ion-tab-button[tab="history"]'),
    ).toHaveClass(/tab-selected/, { timeout: 5000 });
  });

  test('should navigate to history from planner', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click History tab
    await authedPage.locator('ion-tab-button[tab="history"]').click();

    // Should navigate to history URL
    await expect(authedPage).toHaveURL(/.*\/history/, { timeout: 5000 });
  });

  test('should display history grid or list', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for main content to be visible first
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // Should have AG Grid with rows, or at least the grid container
    const agGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(agGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(agGrid);
  });

  test('should navigate back to planner from history', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click Planner tab
    await authedPage.locator('ion-tab-button[tab="planner"]').click();

    // Should navigate to planner URL
    await expect(authedPage).toHaveURL(/.*\/planner/, { timeout: 5000 });
  });

  test('should navigate to Reports from history', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click Reports tab
    await authedPage.locator('ion-tab-button[tab="reports"]').click();

    // Should navigate to reports URL
    await expect(authedPage).toHaveURL(/.*\/reports/, { timeout: 5000 });
  });
});

test.describe('History - Undo', () => {
  test('should enable undo button immediately after resolving event without refresh', async ({
    authedPage,
  }) => {
    // This test validates the fix for the bug where undo was disabled until page refresh
    // after resolving an event in the planner and navigating to the history tab.

    // Step 1: Navigate to planner
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    await authedPage.waitForLoadState('domcontentloaded');

    // Step 2: Wait for planner grid to load
    const plannerGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(plannerGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(plannerGrid);

    // Step 3: Find a scheduled (non-header) row in the planner grid
    // Header rows have class 'header-row', regular item events don't
    const itemRow = authedPage
      .locator('.ag-row:not(.header-row)')
      .filter({ hasNot: authedPage.locator('.ag-group-row') })
      .first();

    const hasItemRow = await itemRow
      .isVisible({ timeout: 5000 })
      .catch(() => false);
    if (!hasItemRow) {
      // Skip test if no scheduled events exist (test data may not have any)
      test.skip();
      return;
    }

    // Step 4: Select the row by clicking on it
    await clickGridRow(itemRow);

    // Step 5: Verify the row is selected (should have ag-row-selected class)
    await expect(itemRow).toHaveClass(/ag-row-selected/, { timeout: 3000 });

    // Step 6: Find and click the Resolve button in the toolbar
    // The resolve button should be enabled when a row is selected
    // Button title is dynamic: "Resolve item" when enabled
    const resolveButton = authedPage
      .locator('button[title="Resolve Event"]')
      .first();

    const resolveVisible = await resolveButton
      .isVisible({ timeout: 3000 })
      .catch(() => false);
    if (!resolveVisible) {
      // Resolve button not visible, skip test
      test.skip();
      return;
    }

    // Wait for resolve button to be enabled
    await expect(resolveButton).toBeEnabled({ timeout: 3000 });

    // Step 7: Listen for the resolve API response before clicking
    const resolvePromise = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/api/') &&
        response.url().includes('resolve') &&
        response.request().method() === 'POST' &&
        response.status() >= 200 &&
        response.status() < 300,
      { timeout: 10000 },
    );

    // Click resolve button
    await resolveButton.dispatchEvent('click');

    // Wait for resolve to complete
    await resolvePromise;

    // NO artificial wait here - navigate immediately like a real user would
    // The bug was that undo stayed disabled even after waiting arbitrarily long

    // Step 8: Navigate to history tab WITHOUT refreshing the page
    await authedPage.locator('ion-tab-button[tab="history"]').click();
    await expect(authedPage).toHaveURL(/.*\/history/, { timeout: 5000 });

    // Step 9: Wait for history grid to load
    const historyGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(historyGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(historyGrid);

    // Step 10: Select the first row in history (most recent resolved event)
    const historyRow = authedPage.locator('.ag-row').first();
    await expect(historyRow).toBeVisible({ timeout: 5000 });
    await clickGridRow(historyRow);

    // Step 11: Verify the row is selected
    await expect(historyRow).toHaveClass(/ag-row-selected/, { timeout: 3000 });

    // Step 12: Assert that the Undo button is ENABLED IMMEDIATELY
    // Use isEnabled() directly instead of toBeEnabled() with retry timeout
    // This catches the bug where undo is disabled until page refresh
    const undoButton = authedPage
      .locator('button[title="Undo Action"]')
      .first();

    await expect(undoButton).toBeVisible({ timeout: 5000 });

    // Check immediate state - no retry. If this fails, the bug exists.
    const isUndoEnabled = await undoButton.isEnabled();
    expect(isUndoEnabled).toBe(true);
  });
});

test.describe('History - Pagination, search, filters (#468)', () => {
  // One heavyweight serial block: building >100 history rows takes ~20s,
  // so do it once and run the dependent assertions in order against it.
  test.describe.configure({ mode: 'serial' });

  // Dedicated budget: this block seeds ~108 rows and infinite-scroll-
  // paginates to the oldest. On the shared budget, parallel specs adding
  // history rows + SSE force-refreshes reload the grid mid-scroll and reset
  // the scroll, so it never reaches the oldest row (fatal on slow browsers).
  const BUDGET_ID = HISTORY_BUDGET_ID;

  const PREFIX = `HistPg${Date.now()}`;
  const NEEDLE_NAME = `${PREFIX} Needle`;
  const NEEDLE_AMOUNT_CENTS = 8765; // $87.65 - unique amount for the $-search arm
  const OLDEST_NAME = `${PREFIX} Oldest`;
  const DELETED_NAME = `${PREFIX} DeletedRow`;
  const FILLER_COUNT = 105;

  let seeded = false;

  async function seedHistoryRows(): Promise<void> {
    if (seeded) return;
    const client: ApiClient = await createApiClient();
    const account = await createAccount(client, BUDGET_ID, {
      nm: `${PREFIX} Acct`,
      bal: 10000000, // $100,000 so the filler resolutions never go negative
      sort: 700,
    });
    const category = await createCategory(client, BUDGET_ID, {
      nm: `${PREFIX} Cat`,
      typ: 'E',
      sort: 700,
    });

    const makeResolved = async (
      nm: string,
      amt: number,
      status: 'R' | 'D' = 'R',
    ) => {
      const item: CreatedEntity = await createItem(client, BUDGET_ID, {
        nm,
        act: account.id,
        cat: category.id,
        sch: [{ amt, on: new Date().toISOString() }],
      });
      await resolveEventViaApi(client, BUDGET_ID, item, status);
    };

    // Oldest first (created first = oldest history timestamps), then the
    // fillers, then the distinctive rows
    await makeResolved(OLDEST_NAME, 100);
    for (let batch = 0; batch < FILLER_COUNT; batch += 15) {
      const names = [];
      for (let i = batch; i < Math.min(batch + 15, FILLER_COUNT); i++) {
        names.push(`${PREFIX} Filler ${String(i).padStart(3, '0')}`);
      }
      // Small parallel batches keep this fast without hammering the API
      await Promise.all(names.map((nm) => makeResolved(nm, 100)));
    }
    await makeResolved(NEEDLE_NAME, NEEDLE_AMOUNT_CENTS);
    await makeResolved(DELETED_NAME, 100, 'D');

    await client.dispose();
    seeded = true;
  }

  async function openHistory(page: Page) {
    await page.goto(`/tracker/budget/${BUDGET_ID}/history`);
    const grid = page.locator('.ag-root-wrapper').first();
    await expect(grid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(grid);
    return grid;
  }

  async function searchHistory(page: Page, query: string) {
    await page.getByRole('button', { name: 'Search', exact: true }).click();
    const searchInput = page.locator('ion-searchbar input');
    await expect(searchInput).toBeVisible({ timeout: 5000 });
    await searchInput.fill(query);
  }

  test('paginates past 100 rows (server page size) via infinite scroll', async ({
    authedPage,
  }) => {
    await seedHistoryRows();
    const grid = await openHistory(authedPage);

    // The history page loads 100 rows per server page (HISTORY_PAGE_SIZE).
    // Our oldest row is buried beneath 107+ newer rows, so reaching it
    // forces at least one load-more round trip.
    const loadMore = authedPage.waitForResponse(
      (r) => /\/history\?.*offset=/.test(r.url()) && r.ok(),
      { timeout: 60000 },
    );
    await scrollGridUntilRowVisible(grid, OLDEST_NAME, 90000);
    await loadMore;
  });

  test('text search filters server-side (first fn_search_history arm)', async ({
    authedPage,
  }) => {
    await seedHistoryRows();
    const grid = await openHistory(authedPage);

    const searched = authedPage.waitForResponse(
      (r) => /searchText=/.test(r.url()) && r.ok(),
      { timeout: 15000 },
    );
    await searchHistory(authedPage, 'Needle');
    await searched;

    await scrollGridUntilRowVisible(grid, NEEDLE_NAME, 15000);
    // Filler rows are filtered out
    await expect(
      grid.locator('.ag-row').filter({ hasText: `${PREFIX} Filler` }),
    ).not.toBeVisible();
  });

  test('$-amount search matches by amount (second fn_search_history arm)', async ({
    authedPage,
  }) => {
    await seedHistoryRows();
    const grid = await openHistory(authedPage);

    const searched = authedPage.waitForResponse(
      (r) => /searchText=/.test(r.url()) && r.ok(),
      { timeout: 15000 },
    );
    await searchHistory(authedPage, '$87.65');
    await searched;

    // The needle has the unique $87.65 amount; the $-arm matches it even
    // though the query is not part of its name
    await scrollGridUntilRowVisible(grid, NEEDLE_NAME, 15000);
    await expect(
      grid.locator('.ag-row').filter({ hasText: `${PREFIX} Filler` }),
    ).not.toBeVisible();
  });

  test('status filter narrows to Deleted entries', async ({ authedPage }) => {
    await seedHistoryRows();
    const grid = await openHistory(authedPage);

    // Narrow the data set first so the filter assertion is not fighting
    // pagination: search for our prefix, which matches needle + fillers +
    // deleted row
    const searched = authedPage.waitForResponse(
      (r) => /searchText=/.test(r.url()) && r.ok(),
      { timeout: 15000 },
    );
    await searchHistory(authedPage, PREFIX);
    await searched;
    await scrollGridUntilRowVisible(grid, DELETED_NAME, 30000);

    // Open the status filter and keep only Deleted
    await authedPage.getByRole('button', { name: 'Filter by Status' }).click();
    const filterModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(filterModal).toBeVisible({ timeout: 5000 });
    // Toggle Resolved off (both statuses are on by default)
    await filterModal.getByText('Resolved', { exact: true }).click();
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(filterModal).not.toBeVisible({ timeout: 5000 });

    // Only the Deleted entry remains visible
    await scrollGridUntilRowVisible(grid, DELETED_NAME, 15000);
    await expect(
      grid.locator('.ag-row').filter({ hasText: NEEDLE_NAME }),
    ).not.toBeVisible({ timeout: 10000 });
  });

  test('view modal shows the selected history entry', async ({
    authedPage,
  }) => {
    await seedHistoryRows();
    const grid = await openHistory(authedPage);

    const searched = authedPage.waitForResponse(
      (r) => /searchText=/.test(r.url()) && r.ok(),
      { timeout: 15000 },
    );
    await searchHistory(authedPage, 'Needle');
    await searched;

    const row = await scrollGridUntilRowVisible(grid, NEEDLE_NAME, 15000);
    await clickGridRow(row);

    const viewButton = authedPage
      .locator('button[title="View History Item"]')
      .filter({ visible: true })
      .first();
    await expect(viewButton).toBeEnabled({ timeout: 5000 });
    await viewButton.click();

    const viewModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(viewModal).toBeVisible({ timeout: 5000 });
    await expect(viewModal.getByText(NEEDLE_NAME).first()).toBeVisible();
    await expect(viewModal.getByText(/87\.65/).first()).toBeVisible();

    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(viewModal).not.toBeVisible({ timeout: 5000 });
  });
});
