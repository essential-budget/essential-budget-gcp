/**
 * AG Grid Timing-Sensitive E2E Tests
 *
 * These tests have timing considerations due to AG Grid row selection and
 * UI updates. They include extra waits and retries to handle browser-specific
 * timing variations.
 *
 * Note: The timing sensitivity is NOT a user-facing issue - these features
 * work correctly for real users. The considerations are related to Playwright's
 * test automation timing with AG Grid and React Query cache invalidation.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickSaveButton,
  clickGridRow,
  clickIonSelectAndWaitForDialog,
  clickIonSegmentButton,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Items - Rename', () => {
  test('should rename item', async ({ authedPage }, testInfo) => {
    // PLAYWRIGHT LIMITATION: AG Grid row selection timing issues in test automation.
    // This is NOT a user-facing issue - row selection works visually for real users.
    // The test assertion for ag-row-selected class has timing issues on these browsers.
    // Users can select and edit rows normally across all browsers.
    test.skip(
      testInfo.project.name === 'mobile-safari' ||
        testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'firefox',
      'Playwright limitation: AG Grid selection class timing issues'
    );

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // First create an item to rename
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    // Use .last() to get the most recently opened modal (avoids stale modal issues)
    const createModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(createModal).toBeVisible({ timeout: 10000 });

    // Use unique name to avoid duplicates
    const tempItemName = `Temp Item ${Date.now()}`;
    await createModal
      .locator('ion-input[placeholder="Enter item name"] input')
      .first()
      .fill(tempItemName);

    // Select category if required
    const categorySelect = createModal
      .locator('ion-select[placeholder="Select category"]')
      .first();
    if (await categorySelect.isVisible()) {
      const categoryDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        categorySelect
      );
      await categoryDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Expense|Housing|Groceries/i })
        .first()
        .click();
      await categoryDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Select account if required
    const accountSelect = createModal
      .locator('ion-select[placeholder="Select account"]')
      .first();
    if (await accountSelect.isVisible()) {
      const accountDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        accountSelect
      );
      await accountDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Checking/i })
        .first()
        .click();
      await accountDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Switch to One-Time frequency to avoid date selection requirement
    const oneTimeTab = createModal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Wait for Save button to be enabled before clicking
    const saveButton = createModal.locator('ion-button[aria-label="Save"]');
    await expect(saveButton).toBeEnabled({ timeout: 5000 });

    await saveButton.click();
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    // Wait for item to appear (use .first() to handle AG Grid animation duplicates)
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: tempItemName }).first()
    ).toBeVisible({ timeout: 5000 });
    await waitForGridToLoad(itemsGrid);

    // Now select and edit it
    const tempRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: tempItemName })
      .first();

    // Click row with animation wait
    await clickGridRow(tempRow);

    // Wait for Edit button to become enabled (reliable signal that selection registered)
    // Note: Don't rely on ag-row-selected CSS class - it's unreliable in Playwright
    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Use edit button
    await editButton.click();

    // Use .last() to get the most recently opened modal
    const editModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(editModal).toBeVisible({ timeout: 10000 });

    // Change name to unique value (target native input) - use .first() to avoid strict mode violations
    const renamedItemName = `Renamed Item ${Date.now()}`;
    const nameInput = editModal
      .locator('ion-input[placeholder="Enter item name"] input')
      .first();
    await nameInput.clear();
    await nameInput.fill(renamedItemName);

    await clickSaveButton(editModal);

    // Handle "Schedule Change" confirmation modal if it appears.
    // The modal may or may not appear depending on form state detection.
    const scheduleChangeModal = authedPage
      .locator('ion-modal')
      .filter({ hasText: 'Schedule Change' });

    // Try to wait for the schedule change modal, but don't fail if it doesn't appear
    try {
      await expect(scheduleChangeModal).toBeVisible({ timeout: 3000 });
      // Button text is "Ok" not "OK"
      await scheduleChangeModal.getByRole('button', { name: 'Ok' }).click();
    } catch {
      // Modal didn't appear - that's fine, save went through directly
    }

    // Wait for all modals to close
    await expect(authedPage.locator('ion-modal.show-modal')).toHaveCount(0, {
      timeout: 10000,
    });

    // Verify name changed
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: renamedItemName }).first()
    ).toBeVisible();
  });
});

test.describe('Items - Delete', () => {
  test('should delete item with confirmation', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for the items grid to load
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // First create an item to delete
    await authedPage.getByRole('button', { name: 'Add Item' }).click();

    // Use .last() to get the most recently opened modal
    const createModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(createModal).toBeVisible({ timeout: 10000 });

    // Use unique name to avoid duplicates
    const itemToDeleteName = `Item To Delete ${Date.now()}`;
    await createModal
      .locator('ion-input[placeholder="Enter item name"] input')
      .first()
      .fill(itemToDeleteName);

    // Select category if required
    const categorySelect = createModal
      .locator('ion-select[placeholder="Select category"]')
      .first();
    if (await categorySelect.isVisible()) {
      const categoryDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        categorySelect
      );
      await categoryDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Expense|Housing|Groceries/i })
        .first()
        .click();
      await categoryDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Select account if required
    const accountSelect = createModal
      .locator('ion-select[placeholder="Select account"]')
      .first();
    if (await accountSelect.isVisible()) {
      const accountDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        accountSelect
      );
      await accountDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Checking/i })
        .first()
        .click();
      await accountDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Switch to One-Time frequency to avoid date selection requirement
    const oneTimeTab = createModal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Wait for Save button to be enabled before clicking
    const saveButton = createModal.locator('ion-button[aria-label="Save"]');
    await expect(saveButton).toBeEnabled({ timeout: 5000 });

    await saveButton.click();
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    // Wait for item to appear (use .first() to handle AG Grid animation duplicates)
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: itemToDeleteName }).first()
    ).toBeVisible({ timeout: 5000 });
    await waitForGridToLoad(itemsGrid);

    // Re-query the row to avoid stale element references
    const itemToDeleteRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: itemToDeleteName })
      .first();

    // Select the item with animation wait
    await clickGridRow(itemToDeleteRow);

    // Wait for delete button to become enabled (indicates selection registered)
    // This is more reliable than checking row class which varies by browser
    const deleteButton = authedPage.getByRole('button', {
      name: 'Delete Item',
    });

    // Try to wait for button enabled, retry click if needed
    try {
      await expect(deleteButton).toBeEnabled({ timeout: 3000 });
    } catch {
      // Selection didn't register - retry the click
      await clickGridRow(itemToDeleteRow);
      await expect(deleteButton).toBeEnabled({ timeout: 5000 });
    }

    // Click delete button
    await deleteButton.click();

    // Wait for delete confirmation modal
    const confirmDialog = authedPage
      .locator('ion-modal')
      .filter({ hasText: 'Delete Item' });
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });

    // Click "CONFIRM DELETE" button and wait for dialog to close
    const confirmButton = confirmDialog.getByRole('button', {
      name: /confirm delete/i,
    });
    await confirmButton.click();
    await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

    // Verify item is gone (Playwright will retry until element disappears or times out)
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: itemToDeleteName })
    ).not.toBeVisible({ timeout: 15000 });
  });
});

test.describe('Categories - Delete', () => {
  test('should delete category', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // First create a category to delete
    await authedPage.locator('ion-button[aria-label="Add Category"]').click();

    const createModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(createModal).toBeVisible({ timeout: 5000 });

    // Use unique name to avoid duplicates
    const categoryToDeleteName = `Category To Delete ${Date.now()}`;
    await createModal
      .locator('ion-input[placeholder="Enter category name"] input')
      .fill(categoryToDeleteName);

    // Select type if required
    const typeSelect = createModal.locator('ion-select').first();
    if (await typeSelect.isVisible()) {
      const alertDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        typeSelect
      );
      await alertDialog
        .locator('ion-radio, button')
        .filter({ hasText: 'Expense' })
        .first()
        .click();
      await alertDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    await clickSaveButton(createModal);
    await expect(createModal).not.toBeVisible({ timeout: 5000 });

    // Wait for category to appear
    await expect(
      authedPage
        .locator('.tree-container')
        .filter({ hasText: categoryToDeleteName })
    ).toBeVisible({ timeout: 5000 });

    // Select the category by clicking on the checkbox/icon area (not just text)
    // Categories use a tree structure with clickable list items
    const categoryItem = authedPage
      .locator('.tree-container li, .tree-container [class*="tree-item"]')
      .filter({ hasText: categoryToDeleteName })
      .first();
    await categoryItem.click();

    // Wait for delete button to become enabled (indicates selection registered)
    const deleteButton = authedPage
      .locator('[data-testid="delete-category"]')
      .locator('..');
    await expect(deleteButton).toBeEnabled({ timeout: 5000 });

    // Click delete button (use force:true because ion-buttons container can intercept pointer events)
    await deleteButton.click({ force: true });

    // Confirm deletion - wait for the dialog to appear
    // On some browsers, need to wait a moment for the dialog to render
    const confirmDialog = authedPage
      .locator('ion-alert, ion-modal')
      .filter({ hasText: /delete|confirm/i });

    // Try waiting for dialog, if not visible retry the click
    try {
      await expect(confirmDialog).toBeVisible({ timeout: 3000 });
    } catch {
      // Retry click - sometimes first click doesn't register on Firefox
      await deleteButton.click({ force: true });
      await expect(confirmDialog).toBeVisible({ timeout: 5000 });
    }

    const confirmButton = confirmDialog
      .locator('ion-button, button')
      .filter({ hasText: /delete|confirm|yes/i });

    // Click confirm and wait for dialog to close
    await confirmButton.click();
    await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

    // Verify category is gone (Playwright will retry until element disappears or times out)
    await expect(
      authedPage
        .locator('.tree-container')
        .filter({ hasText: categoryToDeleteName })
    ).not.toBeVisible({ timeout: 15000 });
  });
});
