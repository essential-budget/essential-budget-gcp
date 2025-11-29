/**
 * Transaction History E2E Tests (5 tests)
 *
 * Tests for viewing and navigating resolved transactions.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';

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

    // Wait for grid to be ready (AG Grid renders asynchronously)
    await authedPage.waitForTimeout(1000);

    // Should have AG Grid with rows, or at least the grid container
    const agGrid = authedPage.locator('.ag-root-wrapper');
    await expect(agGrid.first()).toBeVisible({ timeout: 10000 });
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
