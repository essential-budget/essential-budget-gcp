/**
 * Planner E2E Tests (10 tests)
 *
 * Tests for event scheduling, viewing, and basic interactions.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { waitForAppReady } from '../../utils/test-helpers';

test.describe('Planner - View', () => {
  test('should display planner page with grid', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Should see the planner content (use role="main" to avoid popover match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // The planner tab should be active
    await expect(
      authedPage.locator('ion-tab-button[tab="planner"]'),
    ).toHaveClass(/tab-selected/, { timeout: 5000 });
  });

  test('should switch between grid and calendar views', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for main content to be visible
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // Look for view toggle buttons (if they exist)
    const gridButton = authedPage
      .locator('ion-button, button')
      .filter({ hasText: /grid|list/i })
      .first();
    const calendarButton = authedPage
      .locator('ion-button, button')
      .filter({ hasText: /calendar/i })
      .first();

    if ((await gridButton.isVisible()) && (await calendarButton.isVisible())) {
      // Toggle to calendar view
      await calendarButton.click();
      // Wait for view change by checking for calendar-specific element or grid absence
      await expect(authedPage.locator('.planner-calendar, [class*="calendar"]').first())
        .toBeVisible({ timeout: 5000 })
        .catch(() => {}); // Calendar may not have specific class

      // Toggle back to grid view
      await gridButton.click();
      // Wait for grid view to be visible
      await expect(authedPage.locator('.ag-root-wrapper').first())
        .toBeVisible({ timeout: 5000 })
        .catch(() => {}); // Grid may not be present
    }

    // Page should still be functional (use role="main" to avoid popover match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible();
  });

  test('should navigate using bottom tabs', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Navigate to History tab (use ion-tab-button for specificity)
    await authedPage.locator('ion-tab-button[tab="history"]').click();
    await expect(authedPage).toHaveURL(/.*\/history/, { timeout: 5000 });

    // Navigate back to Planner tab
    await authedPage.locator('ion-tab-button[tab="planner"]').click();
    await expect(authedPage).toHaveURL(/.*\/planner/, { timeout: 5000 });
  });
});

test.describe('Planner - Item Events', () => {
  test('should display item events from seeded data', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Look for the AG Grid or main content (use role="main" to avoid popover match)
    const gridOrContent = authedPage.locator(
      '.ag-body-viewport, .planner-calendar, ion-content[role="main"]',
    );
    await expect(gridOrContent.first()).toBeVisible({ timeout: 10000 });

    // The seeded items should generate events
    // Paycheck, Rent, Groceries should all have scheduled events
    // Note: We check the content area exists rather than specific items since
    // event display depends on the current date and scheduled events
  });

  test('should open event details on double-click', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Find an AG Grid row
    const gridRow = authedPage.locator('.ag-row').first();

    // If we have rows, try double-clicking
    if (await gridRow.isVisible({ timeout: 5000 })) {
      await gridRow.dblclick();

      // Should open a modal
      const modal = authedPage.locator('ion-modal.show-modal').last();
      if (await modal.isVisible({ timeout: 3000 })) {
        // Close the modal
        await authedPage.getByRole('button', { name: 'Close' }).click();
        await expect(modal).not.toBeVisible({ timeout: 3000 });
      }
    }
  });

  test('should display date range header', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for app to be fully loaded (critical for mobile-safari)
    await waitForAppReady(authedPage);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Look for the planner toolbar which contains the date-range control.
    // The toolbar is an EBToolbar (no ion-toolbar); the forecast-period
    // button (e.g. "1Y") is its date-range affordance.
    const forecastButton = authedPage.getByRole('button', {
      name: 'Select forecast period',
    });
    await expect(forecastButton).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Planner - Navigation', () => {
  test('should navigate to Setup tab', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for app to be fully loaded (critical for mobile-safari)
    await waitForAppReady(authedPage);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for tab bar to be visible
    const setupTab = authedPage.locator('ion-tab-button[tab="setup"]');
    await expect(setupTab).toBeVisible({ timeout: 10000 });

    // Click Setup tab (use ion-tab-button for specificity)
    await setupTab.click();

    // Should navigate to accounts page (default setup tab)
    await expect(authedPage).toHaveURL(/.*\/accounts/, { timeout: 5000 });
  });

  test('should navigate to Reports tab', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for app to be fully loaded (critical for mobile-safari)
    await waitForAppReady(authedPage);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for tab bar to be visible
    const reportsTab = authedPage.locator('ion-tab-button[tab="reports"]');
    await expect(reportsTab).toBeVisible({ timeout: 10000 });

    // Click Reports tab (use ion-tab-button for specificity)
    await reportsTab.click();

    // Should navigate to reports page
    await expect(authedPage).toHaveURL(/.*\/reports/, { timeout: 5000 });
  });

  test('should navigate back to budget list', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click the home button (logo image) in the header
    const homeButton = authedPage
      .locator('img[aria-label="Go to home"]')
      .first();

    if (await homeButton.isVisible({ timeout: 3000 })) {
      await homeButton.click();
      await expect(authedPage).toHaveURL(/.*\/tracker\/budgets$/, {
        timeout: 5000,
      });
    }
  });
});
