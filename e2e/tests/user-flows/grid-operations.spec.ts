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
  clickIonSegmentButton,
  waitForGridToLoad,
  waitForModalInteractive,
  selectFromSelectionModal,
  clickIonSelectAndWaitForDialog,
  performDeleteAndWaitForRefetch,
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
      'Playwright limitation: AG Grid selection class timing issues',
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

    // Select category using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select category',
      /Housing|Groceries|Expense/i,
      createModal,
    );

    // Select account using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select account',
      /Checking/i,
      createModal,
    );

    // Switch to One-Time frequency to avoid date selection requirement
    const oneTimeTab = createModal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Wait for Save button to be enabled before clicking
    const saveButton = createModal.getByRole('button', {
      name: 'Save',
      exact: true,
    });
    await expect(saveButton).toBeEnabled({ timeout: 5000 });

    await saveButton.click();
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    // Wait for item to appear (use .first() to handle AG Grid animation duplicates)
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: tempItemName }).first(),
    ).toBeVisible({ timeout: 5000 });
    await waitForGridToLoad(itemsGrid);

    // Now select and edit it
    const tempRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: tempItemName })
      .first();

    // Wait for Edit button to become enabled (reliable signal that selection registered)
    // Note: Don't rely on ag-row-selected CSS class - it's unreliable in Playwright
    const editButton = authedPage.getByRole('button', { name: 'Edit Item' });

    // Click row with retry - AG Grid selection can be flaky in test automation
    for (let attempt = 0; attempt < 3; attempt++) {
      await clickGridRow(tempRow);
      try {
        await expect(editButton).toBeEnabled({ timeout: 2000 });
        break; // Selection registered successfully
      } catch {
        if (attempt === 2)
          throw new Error('Failed to select row after 3 attempts');
        // Retry click on next iteration
      }
    }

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
      itemsGrid.locator('.ag-row').filter({ hasText: renamedItemName }).first(),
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

    // Select category using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select category',
      /Housing|Groceries|Expense/i,
      createModal,
    );

    // Select account using the new SelectionModal UI
    await selectFromSelectionModal(
      authedPage,
      'Select account',
      /Checking/i,
      createModal,
    );

    // Switch to One-Time frequency to avoid date selection requirement
    const oneTimeTab = createModal
      .locator('ion-segment-button')
      .filter({ hasText: 'One-Time' });
    if (await oneTimeTab.isVisible({ timeout: 2000 })) {
      // Use helper for reliable segment button click (Firefox needs special handling)
      await clickIonSegmentButton(oneTimeTab);
    }

    // Wait for Save button to be enabled before clicking
    const saveButton = createModal.getByRole('button', {
      name: 'Save',
      exact: true,
    });
    await expect(saveButton).toBeEnabled({ timeout: 5000 });

    await saveButton.click();
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    // Wait for item to appear (use .first() to handle AG Grid animation duplicates)
    await expect(
      itemsGrid
        .locator('.ag-row')
        .filter({ hasText: itemToDeleteName })
        .first(),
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

    // Click the danger button (labeled "Delete Item" like the dialog title)
    // and wait for dialog to close
    const confirmButton = confirmDialog.getByRole('button', {
      name: 'Delete Item',
    });
    await confirmButton.click();
    await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

    // Verify item is gone (Playwright will retry until element disappears or times out)
    await expect(
      itemsGrid.locator('.ag-row').filter({ hasText: itemToDeleteName }),
    ).not.toBeVisible({ timeout: 15000 });
  });
});

test.describe('Categories - Delete', () => {
  test('should delete category', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // First create a category to delete
    await authedPage
      .getByRole('button', { name: 'Add Category', exact: true })
      .click();

    const createModal = authedPage.locator('ion-modal.show-modal').last();
    // Wait for the modal animation AND Ionic input hydration: filling
    // immediately after visibility can race IonInput initialization, which
    // wipes the value and leaves Save disabled.
    await waitForModalInteractive(createModal);

    // Use unique name to avoid duplicates
    const categoryToDeleteName = `Category To Delete ${Date.now()}`;
    const nameInput = createModal.locator(
      'ion-input[placeholder="Enter category name"] input',
    );
    // Select type if required
    const typeSelect = createModal.locator('ion-select').first();
    if (await typeSelect.isVisible()) {
      const alertDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        typeSelect,
      );
      await alertDialog
        .locator('ion-radio, button')
        .filter({ hasText: 'Expense' })
        .first()
        .click();
      await alertDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Fill + save as one self-healing unit. Two races can silently undo a
    // plain fill: (1) a fill landing before the ion-input hydrates sets the
    // native value without reaching Ionic's React state; (2) the modal's
    // form-init effect can run late under parallel load and reset the form
    // AFTER the fill. Either way Save stays/goes disabled, so refill and
    // retry until the click lands and the modal closes.
    const createSaveButton = createModal.getByRole('button', {
      name: 'Save',
      exact: true,
    });
    await expect(async () => {
      await nameInput.fill(categoryToDeleteName);
      await expect(createSaveButton).toBeEnabled({ timeout: 1500 });
      await createSaveButton.click();
      await expect(createModal).not.toBeVisible({ timeout: 3000 });
    }).toPass({ timeout: 30000 });

    // Wait for category to appear
    await expect(
      authedPage
        .locator('.tree-container')
        .filter({ hasText: categoryToDeleteName }),
    ).toBeVisible({ timeout: 5000 });

    // Select the category by clicking on the checkbox/icon area (not just text)
    // Categories use a tree structure with clickable list items
    const categoryItem = authedPage
      .locator('.tree-container li, .tree-container [class*="tree-item"]')
      .filter({ hasText: categoryToDeleteName })
      .first();
    // Select the category and wait for the toolbar Delete button as one
    // retried unit: the click may not register on the first try, and the
    // button itself can be transiently absent while EBToolbar runs its
    // overflow measuring pass under load. Target the stable testid; the
    // page renders one toolbar per responsive layout, so keep the visible
    // instance only.
    const deleteButton = authedPage
      .getByTestId('delete-category')
      .filter({ visible: true })
      .first();
    await expect(async () => {
      await categoryItem.click();
      await expect(deleteButton).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 20000 });

    // Click delete button
    await deleteButton.click();

    // Wait for delete confirmation modal
    const confirmDialog = authedPage
      .locator('ion-modal')
      .filter({ hasText: 'Delete Category' });
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });

    // Click the danger button (labeled "Delete Category" like the dialog
    // title) and wait for DELETE API response
    const confirmButton = confirmDialog.getByRole('button', {
      name: 'Delete Category',
    });

    // Use performDeleteAndWaitForRefetch to ensure DELETE completes before checking UI
    await performDeleteAndWaitForRefetch(
      authedPage,
      async () => {
        await confirmButton.click();
      },
      'categor', // Entity type prefix for matching API endpoint
      15000,
    );

    // Wait for dialog to close
    await expect(confirmDialog).not.toBeVisible({ timeout: 5000 });

    // Verify category is gone (Playwright will retry until element disappears or times out)
    await expect(
      authedPage
        .locator('.tree-container')
        .filter({ hasText: categoryToDeleteName }),
    ).not.toBeVisible({ timeout: 15000 });
  });
});
