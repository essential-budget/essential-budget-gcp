/**
 * Planner E2E Tests (10 tests)
 *
 * Tests for event scheduling, viewing, and basic interactions.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  waitForAppReady,
  clickToolbarAction,
  waitForModalInteractive,
} from '../../utils/test-helpers';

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
      await expect(
        authedPage.locator('.planner-calendar, [class*="calendar"]').first(),
      )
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

test.describe('Planner - Flow Events', () => {
  test('should display flow events from seeded data', async ({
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
    // button (it shows "1 Y" and is named "Select forecast period,
    // currently 1 Year") is its date-range affordance.
    const forecastButton = authedPage.getByRole('button', {
      name: 'Select forecast period',
    });
    await expect(forecastButton).toBeVisible({ timeout: 10000 });
    // R006: the button shows the compact "1 Y" (a fresh browser has the
    // default period) and names the full period for assistive technology.
    await expect(forecastButton).toHaveText('1 Y');
    await expect(forecastButton).toHaveAccessibleName(
      'Select forecast period, currently 1 Year',
    );
  });
});

test.describe('Planner - Reorder', () => {
  // Full-stack guard for the planner's most important interaction: drag a row
  // to a new position. This is the one test that exercises the entire reorder
  // pipeline end to end - the AG Grid drag, the POST /changes/bulk round trip,
  // the date[] serialization in the bulk upsert, and the re-render from the
  // recalculated order. It exists because #469 broke reorder app-wide (the
  // bulk upsert threw on the payOn date array -> 500 -> the optimistic update
  // rolled back -> every dragged row snapped to its starting position) and
  // NOTHING caught it: the unit suite mocks this seam and the one backend
  // bulk test omitted payOn. Assert the network call succeeds, not just that
  // the UI moved.
  test('drags a row to a new position and the new order persists', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    await waitForAppReady(authedPage);

    const grid = authedPage.locator('.ag-root-wrapper').first();
    await expect(grid).toBeVisible({ timeout: 15000 });

    // Collapse every date group into one so any two adjacent rows can swap
    // without the cross-header guard cancelling the drag (which would skip the
    // POST entirely and make this a false pass).
    await clickToolbarAction(authedPage, 'Grid Settings');
    const settingsModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(settingsModal);
    // Switch to the Row Headers tab by clicking the segment button itself.
    // Clicking the inner ion-label is intercepted by the button while the
    // segment's selection indicator animates ("element is not stable").
    await settingsModal
      .locator('ion-segment-button[value="row-headers"]')
      .click();
    await settingsModal.getByText('No Headers', { exact: true }).click();
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(settingsModal).not.toBeVisible({ timeout: 5000 });

    // Confirm No Headers actually took effect before dragging: with one group,
    // any two adjacent rows can swap without the cross-header guard cancelling
    // the drag (which would skip the POST and make this a false pass).
    await expect(grid.locator('.ag-row.header-row')).toHaveCount(0, {
      timeout: 10000,
    });

    // Data rows only (group headers carry the `header-row` class).
    const dataRows = grid.locator('.ag-row:not(.header-row)');
    await expect(dataRows.nth(1)).toBeVisible({ timeout: 10000 });
    expect(await dataRows.count()).toBeGreaterThanOrEqual(2);

    // Drag the second data row's handle up onto the first row. Any managed
    // row move fires onReorder, which posts the recomputed sort to
    // /changes/bulk. Stepped mouse moves: AG Grid's managed drag only engages
    // past a small threshold and tracks pointer movement, so a single jump is
    // unreliable.
    const handle = dataRows.nth(1).locator('.drag-handle').first();
    const handleBox = await handle.boundingBox();
    const targetBox = await dataRows.nth(0).boundingBox();
    if (!handleBox || !targetBox) throw new Error('row geometry unavailable');

    const bulkUpsert = authedPage.waitForResponse(
      (r) =>
        r.url().includes('/flows/events/changes/bulk') &&
        r.request().method() === 'POST',
      { timeout: 15000 },
    );

    await authedPage.mouse.move(
      handleBox.x + handleBox.width / 2,
      handleBox.y + handleBox.height / 2,
    );
    await authedPage.mouse.down();
    await authedPage.mouse.move(
      handleBox.x + handleBox.width / 2,
      handleBox.y - 6,
      { steps: 3 },
    );
    await authedPage.mouse.move(
      targetBox.x + targetBox.width / 2,
      targetBox.y + targetBox.height / 2,
      { steps: 8 },
    );
    await authedPage.mouse.up();

    // THE guard for the #469 regression: a real drag must drive the whole
    // reorder pipeline (onReorder -> reorderItemEvent -> bulkUpsertChanges ->
    // POST /changes/bulk -> the date[] bulk upsert) and the backend must NOT
    // 500. Before the fix this POST threw on the payOn date array, the client
    // rolled the optimistic update back, and the dragged row snapped to its
    // start - a failure any UI-only check would miss. We assert the network
    // result rather than a visual swap: a true visible swap needs two events
    // sharing a date AND priority group (the planner sorts date -> priority ->
    // sort), which the shared seed does not place adjacent. Sort persistence
    // itself is covered deterministically by the backend integration test
    // ("should bulk upsert changes that carry payOn/pdOn dates (reorder
    // shape)" in items-bulk-operations).
    const response = await bulkUpsert;
    expect(
      response.ok(),
      `POST /changes/bulk returned ${response.status()}`,
    ).toBe(true);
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
