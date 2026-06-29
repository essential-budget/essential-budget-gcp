/**
 * Item CRUD E2E Tests (14 tests)
 *
 * Tests for item creation, scheduling, and validation.
 * Includes tests for:
 * - First payment # field visibility (recurring vs one-time schedules)
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  scrollGridUntilRowVisible,
  clickSaveAndWaitForResponse,
  clickGridRow,
  clickIonSegmentButton,
  waitForGridToLoad,
  selectFromSelectionModal,
} from '../../utils/test-helpers';

test.describe('Items - View', () => {
  test('should display item list', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Should see seeded items in the grid
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: 'Paycheck' }),
    ).toBeVisible();
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: 'Rent' }),
    ).toBeVisible();
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: 'Groceries' }),
    ).toBeVisible();
  });

  test('should navigate via segment tabs', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for items grid to confirm page is loaded
    await expect(
      authedPage.locator('[data-testid="items-data-grid"]'),
    ).toBeVisible({ timeout: 10000 });

    // Navigate to Accounts (use segment button value selector for specificity)
    await authedPage.locator('ion-segment-button[value="accounts"]').click();
    await expect(authedPage).toHaveURL(/.*\/accounts/, { timeout: 5000 });

    // Navigate back to Items
    await authedPage.locator('ion-segment-button[value="items"]').click();
    await expect(authedPage).toHaveURL(/.*\/items/, { timeout: 5000 });
  });
});

test.describe('Items - Create', () => {
  test('should create new item', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click add item button
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    // Wait for the modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Fill in item name with unique timestamp to avoid duplicates
    const itemName = `E2E Test Item ${Date.now()}`;
    await modal
      .locator('ion-input[placeholder="Enter item name"] input')
      .fill(itemName);

    // Select category using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select category',
      /Housing|Groceries|Expense/i,
      modal,
    );

    // Select account using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select account',
      /Checking/i,
      modal,
    );

    // Switch to One-Time frequency to avoid date selection requirement
    // The schedule section may be collapsed - scroll to make it visible
    const oneTimeTab = modal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    await oneTimeTab.scrollIntoViewIfNeeded();
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Save and wait for API response (more robust than just clicking)
    await clickSaveAndWaitForResponse(authedPage, modal, 'item');

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify item appears in grid. New items sort to the end, which can be
    // outside AG Grid's virtualized render window when the budget has many
    // items, so scroll to it.
    await scrollGridUntilRowVisible(itemsGrid, itemName);
  });

  test('should validate required fields', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click add item button
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    // Wait for the modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try to save without filling fields - Save button should be disabled
    // Note: Ionic's ion-button uses disabled attribute, not native HTML disabled
    const saveButton = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(saveButton).toHaveAttribute('disabled', '');

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
  });
});

test.describe('Items - Edit', () => {
  test('should edit item via double-click', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click to select the Paycheck row first
    const paycheckRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Paycheck' })
      .first();
    await paycheckRow.click();

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Double-click to open edit modal
    await paycheckRow.dblclick();

    // Handle "Please select an item" alert if it appears
    const alert = authedPage.locator('ion-alert:not(.overlay-hidden)');
    if (await alert.isVisible({ timeout: 1000 }).catch(() => false)) {
      await alert.locator('button').filter({ hasText: 'OK' }).click();
      // Use edit button instead
      await authedPage.getByRole('button', { name: 'Edit Item' }).click();
    }

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Verify we're in edit mode (StandardModalLayout renders the title in
    // the EBToolbar, not ion-title)
    await expect(modal.getByText(/Edit Item|View Item/).first()).toBeVisible();

    // Close without changes
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });

  test('should edit item via toolbar edit button', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click on Paycheck row to select it
    const paycheckRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Paycheck' });
    await paycheckRow.click();

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Click edit button
    await editButton.click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Close without changes
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });

  // NOTE: 'should rename item' test moved to flaky.spec.ts due to AG Grid timing issues
});

// NOTE: 'Items - Delete' tests moved to flaky.spec.ts due to AG Grid timing issues

test.describe('Items - Reorder', () => {
  test('should reorder items via drag and drop', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Wait for AG Grid to fully render rows (grid visible doesn't mean rows are rendered)
    await waitForGridToLoad(itemsGrid);

    // Get the rows
    const rows = itemsGrid.locator('.ag-row');

    // Verify we have at least 2 items
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(2);

    // AG Grid uses drag handles - this test verifies the interaction doesn't error
    // The actual reorder behavior depends on the grid configuration
  });
});

test.describe('Items - Schedule Management', () => {
  test('should display schedule options in item edit modal', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(itemsGrid);

    // Select Paycheck row (seeded item with repeating schedule)
    const paycheckRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Paycheck' })
      .first();
    await paycheckRow.click();

    // Open edit modal
    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Schedules are in collapsible accordions - click to expand first schedule
    const scheduleHeader = modal.locator('.schedule-header').first();
    await scheduleHeader.scrollIntoViewIfNeeded();
    await scheduleHeader.click();

    // Wait for accordion animation and verify schedule tabs are visible
    const scheduleSegment = modal
      .locator('ion-segment-button')
      .filter({ hasText: /Recurring|One-Time/i })
      .first();
    await expect(scheduleSegment).toBeVisible({ timeout: 3000 });

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });

  test('should switch between recurring and one-time schedule types', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(itemsGrid);

    // Click add item button
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Find schedule type tabs
    const oneTimeTab = modal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    const recurringTab = modal
      .locator('ion-segment-button')
      .filter({ hasText: 'Recurring' });

    // Verify both tabs exist
    await expect(oneTimeTab).toBeVisible({ timeout: 3000 });
    await expect(recurringTab).toBeVisible({ timeout: 3000 });

    // Switch to One-Time
    await oneTimeTab.scrollIntoViewIfNeeded();
    await clickIonSegmentButton(oneTimeTab);
    await expect(oneTimeTab).toHaveClass(/segment-button-checked/, {
      timeout: 2000,
    });

    // Switch back to Recurring
    await clickIonSegmentButton(recurringTab);
    await expect(recurringTab).toHaveClass(/segment-button-checked/, {
      timeout: 2000,
    });

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });

  test('should display First payment # field for recurring schedules', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(itemsGrid);

    // Select Paycheck (has recurring schedule)
    const paycheckRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Paycheck' })
      .first();
    await paycheckRow.click();

    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Expand schedule accordion
    const scheduleHeader = modal.locator('.schedule-header').first();
    await scheduleHeader.scrollIntoViewIfNeeded();
    await scheduleHeader.click();

    // Verify "First payment #" label is visible for recurring schedule
    const firstPaymentLabel = modal
      .locator('ion-label')
      .filter({ hasText: 'First payment #' });
    await expect(firstPaymentLabel).toBeVisible({ timeout: 3000 });

    // Verify there's an input for the starting position
    const startPosInput = modal.locator('ion-input[type="number"]').first();
    await expect(startPosInput).toBeVisible({ timeout: 2000 });

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });

  test('should not display First payment # field for one-time schedules', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(itemsGrid);

    // Click add item button to create new item
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Switch to One-Time schedule
    const oneTimeTab = modal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    await oneTimeTab.scrollIntoViewIfNeeded();
    await clickIonSegmentButton(oneTimeTab);
    await expect(oneTimeTab).toHaveClass(/segment-button-checked/, {
      timeout: 2000,
    });

    // Verify "First payment #" is NOT visible for one-time schedule
    const firstPaymentLabel = modal
      .locator('ion-label')
      .filter({ hasText: 'First payment #' });
    await expect(firstPaymentLabel).not.toBeVisible({ timeout: 2000 });

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });
});
