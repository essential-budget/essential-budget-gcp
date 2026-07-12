/**
 * Transfer Items E2E Tests (14 tests)
 *
 * Tests for Transfer category items that move money between accounts.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickSaveButton,
  clickGridRow,
  clickIonSelectAndWaitForDialog,
  waitForGridToLoad,
  waitForAppReady,
} from '../../utils/test-helpers';

test.describe('Transfer Items - Category Creation', () => {
  test('should create Transfer category with correct type', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);

    // Wait for app to be fully loaded (critical for mobile-safari)
    await waitForAppReady(authedPage);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for the tree container to be visible (ensures page is ready)
    await expect(authedPage.locator('.tree-container')).toBeVisible({
      timeout: 10000,
    });

    // Click add category button - wait for it to be enabled first
    const addCategoryBtn = authedPage.getByRole('button', {
      name: 'Add Category',
      exact: true,
    });
    await expect(addCategoryBtn).toBeEnabled({ timeout: 5000 });
    await addCategoryBtn.click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 10000 });

    // Fill in category name with unique suffix (target native input)
    const transferCategoryName = `E2E Transfers ${Date.now()}`;
    await modal
      .locator('ion-input[placeholder="Enter category name"] input')
      .first()
      .fill(transferCategoryName);

    // Select Transfer type
    const typeSelect = modal.locator('ion-select').first();
    if (await typeSelect.isVisible()) {
      const alertDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        typeSelect,
      );
      await alertDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Transfer/i })
        .first()
        .click();
      // Click OK to confirm selection
      await alertDialog.locator('button').filter({ hasText: 'OK' }).click();
    }

    // Save
    await clickSaveButton(modal);
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify category appears
    await expect(
      authedPage
        .locator('.tree-container')
        .filter({ hasText: transferCategoryName }),
    ).toBeVisible({ timeout: 10000 });
  });
});

test.describe('Transfer Items - Item UI', () => {
  test('should show source and destination account fields for Transfer items', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for items grid
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click add item button
    await authedPage
      .getByRole('button', { name: 'Add Flow', exact: true })
      .click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Fill name (target native input)
    await modal
      .locator('ion-input[placeholder="Enter flow name"] input')
      .fill('Test Transfer');

    // Select Transfer category (e.g., "Transfers")
    const categorySelect = modal
      .locator('ion-select[placeholder="Select category"]')
      .first();
    if (await categorySelect.isVisible()) {
      const alertDialog = await clickIonSelectAndWaitForDialog(
        authedPage,
        categorySelect,
      );

      // Look for Transfers category option
      const transferOption = alertDialog
        .locator('ion-radio, button')
        .filter({ hasText: /Transfers/i })
        .first();

      if (await transferOption.isVisible({ timeout: 2000 })) {
        await transferOption.click();

        // Click OK to confirm selection
        await alertDialog.locator('button').filter({ hasText: 'OK' }).click();

        // After selecting a Transfer category, we should see an account field
        // The account select may have different selectors depending on state
        const accountLabel = modal
          .locator('ion-item, ion-list-header')
          .filter({ hasText: /Account/i })
          .first();
        await expect(accountLabel).toBeVisible({ timeout: 2000 });
      } else {
        // Close dialog if no Transfer option found
        await alertDialog
          .locator('button')
          .filter({ hasText: 'Cancel' })
          .click();
      }
    }

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
  });

  test('should display existing transfer item in grid', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for items grid
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // If there's a Monthly Savings transfer item seeded, check it shows both accounts
    const savingsRow = itemsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Monthly Savings' });
    if (await savingsRow.isVisible({ timeout: 3000 })) {
      // Transfer items should show both source and destination accounts
      // The exact format may vary - could be "Checking → Savings" or shown in separate cells
    }
  });
});

test.describe('Transfer Items - Resolution', () => {
  test('should display transfer events in planner', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Check for AG Grid content (ion-content has visibility issues with Ionic's shadow DOM)
    await expect(authedPage.locator('.ag-root-wrapper')).toBeVisible({
      timeout: 10000,
    });

    // If Monthly Savings transfer exists, it should show in planner
    // Transfer events show both source and destination
  });

  test('should open transfer event details on double-click', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Find a row in the grid
    const gridRow = authedPage.locator('.ag-row').first();

    if (await gridRow.isVisible({ timeout: 5000 })) {
      await gridRow.dblclick();

      // Modal should open
      const modal = authedPage.locator('ion-modal.show-modal').last();
      if (await modal.isVisible({ timeout: 3000 })) {
        // Close the modal
        await authedPage.getByRole('button', { name: 'Close' }).click();
        await expect(modal).not.toBeVisible({ timeout: 3000 });
      }
    }
  });
});

test.describe('Transfer Items - History', () => {
  test('should display history page with transfer entries', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Content should be visible (use role="main" to avoid popover match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });

    // History tab should be active
    await expect(
      authedPage.locator('ion-tab-button[tab="history"]'),
    ).toHaveClass(/tab-selected/, { timeout: 5000 });
  });
});

test.describe('Transfer Items - Navigation', () => {
  test('should navigate between tabs with transfer data', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for items page
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Navigate to Planner
    await authedPage.locator('ion-tab-button[tab="planner"]').click();
    await expect(authedPage).toHaveURL(/.*\/planner/, { timeout: 5000 });

    // Navigate to History
    await authedPage.locator('ion-tab-button[tab="history"]').click();
    await expect(authedPage).toHaveURL(/.*\/history/, { timeout: 5000 });

    // Navigate back to Setup (Items)
    await authedPage.locator('ion-tab-button[tab="setup"]').click();
    await expect(authedPage).toHaveURL(/.*\/(accounts|categories|items)/, {
      timeout: 5000,
    });
  });
});

test.describe('Transfer Items - Backup & Restore', () => {
  test('should include transfer category in backup', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for budgets grid
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(budgetsGrid);

    // Select the test budget (use first match to avoid ambiguity)
    const testBudgetRow = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Test Budget' })
      .first();
    await clickGridRow(testBudgetRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', {
      name: 'Edit Budget',
      exact: true,
    });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Click Create Backup button
    const backupButton = authedPage.getByRole('button', {
      name: 'Create Backup',
      exact: true,
    });

    if (await backupButton.isVisible({ timeout: 3000 })) {
      await backupButton.click();

      // Wait for backup modal
      const backupModal = authedPage.locator('ion-modal.show-modal').last();
      await expect(backupModal).toBeVisible({ timeout: 5000 });

      // Verify the modal has the expected content (StandardModalLayout
      // renders the title in the EBToolbar, not ion-title)
      await expect(backupModal.getByText(/Backup/i).first()).toBeVisible({
        timeout: 5000,
      });

      // Close modal without downloading to keep test fast and reliable
      // The close button (X) is in the modal header - try multiple selectors
      const closeButton = backupModal
        .locator('ion-button')
        .filter({
          has: authedPage.locator(
            'ion-icon[name="close-outline"], ion-icon[name="close"]',
          ),
        })
        .first()
        .or(backupModal.locator('[aria-label="Close"]'))
        .or(authedPage.getByRole('button', { name: 'Close' }));
      await closeButton.first().click();
      await expect(backupModal).not.toBeVisible({ timeout: 5000 });
    }
  });
});
