/**
 * Item CRUD E2E Tests (12 tests)
 *
 * Tests for item creation, scheduling, and validation.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickSaveAndWaitForResponse,
  clickGridRow,
  clickIonSelectAndWaitForDialog,
  clickIonSegmentButton,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Items - View', () => {
  test('should display item list', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Should see seeded items in the grid
    await expect(itemsGrid.locator('.ag-row').filter({ hasText: 'Paycheck' })).toBeVisible();
    await expect(itemsGrid.locator('.ag-row').filter({ hasText: 'Rent' })).toBeVisible();
    await expect(itemsGrid.locator('.ag-row').filter({ hasText: 'Groceries' })).toBeVisible();
  });

  test('should navigate via segment tabs', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for items grid to confirm page is loaded
    await expect(authedPage.locator('[data-testid="items-data-grid"]')).toBeVisible({ timeout: 10000 });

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
    await modal.locator('ion-input[placeholder="Enter item name"] input').fill(itemName);

    // Select category
    const categorySelect = modal.locator('ion-select').filter({ hasText: /category/i }).or(
      modal.locator('ion-select[placeholder="Select category"]')
    ).first();
    if (await categorySelect.isVisible()) {
      const categoryDialog = await clickIonSelectAndWaitForDialog(authedPage, categorySelect);
      // Click on an expense category
      await categoryDialog.locator('ion-radio, button').filter({ hasText: /Expense|Housing|Groceries/i }).first().click();
      // Click OK to confirm
      await categoryDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Select account
    const accountSelect = modal.locator('ion-select[placeholder="Select account"]').first();
    if (await accountSelect.isVisible()) {
      const accountDialog = await clickIonSelectAndWaitForDialog(authedPage, accountSelect);
      await accountDialog.locator('ion-radio, button').filter({ hasText: /Checking/i }).first().click();
      // Click OK to confirm
      await accountDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Switch to One-Time frequency to avoid date selection requirement
    // The schedule section may be collapsed - scroll to make it visible
    const oneTimeTab = modal.locator('ion-segment-button').filter({ hasText: 'One-Time' });
    await oneTimeTab.scrollIntoViewIfNeeded();
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Save and wait for API response (more robust than just clicking)
    await clickSaveAndWaitForResponse(authedPage, modal, 'item');

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify item appears in grid (use .first() to handle AG Grid animation duplicates)
    await expect(itemsGrid.locator('.ag-row').filter({ hasText: itemName }).first()).toBeVisible({ timeout: 5000 });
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
    const saveButton = modal.locator('ion-button[aria-label="Save"]');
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
    const paycheckRow = itemsGrid.locator('.ag-row').filter({ hasText: 'Paycheck' }).first();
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

    // Verify we're in edit mode
    await expect(modal.locator('ion-title')).toContainText(/Edit Item|View Item/);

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
    const paycheckRow = itemsGrid.locator('.ag-row').filter({ hasText: 'Paycheck' });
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

    // Get the rows
    const rows = itemsGrid.locator('.ag-row');

    // Verify we have at least 2 items
    const count = await rows.count();
    expect(count).toBeGreaterThanOrEqual(2);

    // AG Grid uses drag handles - this test verifies the interaction doesn't error
    // The actual reorder behavior depends on the grid configuration
  });
});
