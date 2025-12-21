/**
 * Transaction History E2E Tests (6 tests)
 *
 * Tests for viewing and navigating resolved transactions.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { waitForGridToLoad, clickGridRow } from '../../utils/test-helpers';

test.describe('History - View', () => {
  test('should display history page', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Content should be visible (use role="main" to avoid popover menu match)
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible({ timeout: 10000 });

    // History tab should be active
    await expect(authedPage.locator('ion-tab-button[tab="history"]')).toHaveClass(/tab-selected/, { timeout: 5000 });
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
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible({ timeout: 10000 });

    // Should have AG Grid with rows, or at least the grid container
    const agGrid = authedPage.locator('.ag-root-wrapper').first();
    await expect(agGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(agGrid);
  });

  test('should navigate back to planner from history', async ({ authedPage }) => {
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

    const hasItemRow = await itemRow.isVisible({ timeout: 5000 }).catch(() => false);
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
    const resolveButton = authedPage.locator(
      'ion-button[title="Resolve item"], ion-button[title*="Resolve"]'
    ).first();

    const resolveVisible = await resolveButton.isVisible({ timeout: 3000 }).catch(() => false);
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
      { timeout: 10000 }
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
    const undoButton = authedPage.locator(
      'ion-button[title="Undo Action"], ion-button[aria-label="Undo Action"]'
    ).first();

    await expect(undoButton).toBeVisible({ timeout: 5000 });

    // Check immediate state - no retry. If this fails, the bug exists.
    const isUndoEnabled = await undoButton.isEnabled();
    expect(isUndoEnabled).toBe(true);
  });
});
