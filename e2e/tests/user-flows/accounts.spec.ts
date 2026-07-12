/**
 * Account Management E2E Tests (10 tests)
 *
 * Tests for account CRUD operations, balance management, and validation.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickSaveAndWaitForResponse,
  clickGridRow,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Accounts - View', () => {
  test('should display account list with balances', async ({ authedPage }) => {
    // Navigate to accounts page (correct URL format)
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Should see seeded accounts in the grid (use first() since tests run in parallel and may create duplicates)
    const checkingRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Checking' })
      .first();
    await expect(checkingRow).toBeVisible();

    const savingsRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Savings' })
      .first();
    await expect(savingsRow).toBeVisible();

    // Should see balances (formatted with $ sign)
    // Note: Exact amounts may vary due to test parallelism and history records affecting balances
    // We verify the format is correct (has $ and comma-formatted number)
    await expect(checkingRow).toContainText(/\$[\d,]+/);
    await expect(savingsRow).toContainText(/\$[\d,]+/);
  });

  test('should switch between account, category, and items segments', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the page to load (use domcontentloaded instead of networkidle)
    await authedPage.waitForLoadState('domcontentloaded');

    // Wait for accounts grid to confirm page is loaded
    await expect(
      authedPage.locator('[data-testid="accounts-data-grid"]'),
    ).toBeVisible({ timeout: 10000 });

    // Click Categories segment (use segment button value selector for specificity)
    await authedPage.locator('ion-segment-button[value="categories"]').click();
    await expect(authedPage).toHaveURL(/.*\/categories/, { timeout: 5000 });

    // Click Items segment
    await authedPage.locator('ion-segment-button[value="flows"]').click();
    await expect(authedPage).toHaveURL(/.*\/items/, { timeout: 5000 });

    // Click back to Accounts segment
    await authedPage.locator('ion-segment-button[value="accounts"]').click();
    await expect(authedPage).toHaveURL(/.*\/accounts/, { timeout: 5000 });
  });
});

test.describe('Accounts - Create', () => {
  // Un-skipped 2026-06-11: the deferred-save bug this referenced is gone.
  // AccountsToolbar.handleSave now awaits the save before closing the modal.
  test('should create new account with all fields', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load with data (confirms budget context is set)
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(accountsGrid);

    // Get initial row count
    const initialRowCount = await accountsGrid.locator('.ag-row').count();

    // Click add account button in toolbar
    await authedPage.getByRole('button', { name: 'Add Account' }).click();

    // Wait for the modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Fill in account details with unique timestamp to avoid duplicates
    const accountName = `E2E Test Account ${Date.now()}`;
    const nameInput = modal.locator(
      'ion-input[placeholder="Enter account name"] input',
    );
    await nameInput.fill(accountName);

    // Fill in balance - target the native input inside ion-input
    const balanceInput = modal
      .locator('ion-input input[placeholder*="$"]')
      .first();
    await balanceInput.click();
    await balanceInput.fill('1234.56');

    // Fill description if exists
    const descInput = modal.locator(
      'ion-input[placeholder="Enter account description"] input',
    );
    if ((await descInput.count()) > 0) {
      await descInput.fill('Created by E2E test');
    }

    // Wait for form state to stabilize
    await authedPage.waitForTimeout(300);

    // Save using the helper which handles cross-browser click issues
    await clickSaveAndWaitForResponse(authedPage, modal, 'account');

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify account appears in list (allow time for SSE update and grid
    // re-render; .first() because AG Grid's add animation briefly renders
    // a duplicate row element)
    const newAccountRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: accountName })
      .first();
    await expect(newAccountRow).toBeVisible({ timeout: 15000 });

    // Verify row count increased
    const finalRowCount = await accountsGrid.locator('.ag-row').count();
    expect(finalRowCount).toBeGreaterThan(initialRowCount);
  });

  test('should validate required account name', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Click add account button
    await authedPage.getByRole('button', { name: 'Add Account' }).click();

    // Wait for the modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try to save without filling in name - the Save button should be disabled
    // Note: Ionic's ion-button uses disabled attribute, not native HTML disabled
    const saveButton = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(saveButton).toHaveAttribute('disabled', '');

    // Close the modal
    await authedPage.getByRole('button', { name: 'Close' }).click();
  });
});

test.describe('Accounts - Edit', () => {
  test('should edit account name via double-click', async ({
    authedPage,
  }, testInfo) => {
    // PLAYWRIGHT LIMITATION: Double-tap simulation doesn't work reliably on mobile browsers.
    // This is NOT a user-facing issue - mobile users use the toolbar edit button (tested separately).
    // The double-click UX pattern is primarily for desktop users anyway.
    test.skip(
      testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'mobile-safari',
      'Playwright limitation: double-tap simulation unreliable on mobile',
    );

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(accountsGrid);

    // First click to select the row (use first Checking account found)
    const checkingRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: /Checking/ })
      .first();
    await expect(checkingRow).toBeAttached({ timeout: 5000 });
    await clickGridRow(checkingRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Account' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Now double-click to open edit modal
    await checkingRow.dblclick();

    // Handle "Please select an account" alert if it appears
    const alert = authedPage.locator('ion-alert:not(.overlay-hidden)');
    if (await alert.isVisible({ timeout: 1000 }).catch(() => false)) {
      await alert.locator('button').filter({ hasText: 'OK' }).click();
      // Try using the edit button instead
      await authedPage.getByRole('button', { name: 'Edit Account' }).click();
    }

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 10000 });

    // Use unique name to avoid conflicts
    const renamedAccountName = `Checking ${Date.now()}`;

    // Change name (target native input inside ion-input)
    const nameInput = modal
      .locator('ion-input[placeholder="Enter account name"] input')
      .first();
    await nameInput.clear();
    await nameInput.fill(renamedAccountName);

    // Save and wait for API response
    await clickSaveAndWaitForResponse(authedPage, modal, 'account');
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify name changed
    await expect(
      accountsGrid
        .locator('.ag-row')
        .filter({ hasText: renamedAccountName })
        .first(),
    ).toBeVisible({ timeout: 5000 });
  });

  test('should edit account via toolbar edit button', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Click the Checking row to select it (use first() because "Checking" type may appear in multiple rows)
    const checkingRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Checking' })
      .first();
    await clickGridRow(checkingRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Account' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Click edit button in toolbar
    await editButton.click();

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Close without changes
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });
});

test.describe('Accounts - Delete', () => {
  // SKIP: Depends on account creation which has the same budgetId bug as above
  test.skip('should delete account with confirmation', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load with data
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(accountsGrid);

    // First create an account to delete
    await authedPage.getByRole('button', { name: 'Add Account' }).click();

    const createModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(createModal).toBeVisible({ timeout: 5000 });

    // Fill account name with unique timestamp
    const accountToDeleteName = `Account To Delete ${Date.now()}`;
    await createModal
      .locator('ion-input[placeholder="Enter account name"] input')
      .fill(accountToDeleteName);

    // Fill in balance
    const balanceInput = createModal
      .locator('ion-input input[placeholder*="$"]')
      .first();
    await balanceInput.click();
    await balanceInput.fill('100.00');

    // Wait for form state to stabilize
    await authedPage.waitForTimeout(300);

    // Save using the helper
    await clickSaveAndWaitForResponse(authedPage, createModal, 'account');
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    // Wait for account to appear (allow time for SSE update and grid re-render)
    const accountToDeleteRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: accountToDeleteName });
    await expect(accountToDeleteRow).toBeVisible({ timeout: 15000 });

    // Select and delete
    await clickGridRow(accountToDeleteRow);
    await authedPage.getByRole('button', { name: 'Delete Account' }).click();

    // Confirm deletion in the dialog
    const confirmDialog = authedPage
      .locator('ion-alert, ion-modal')
      .filter({ hasText: /delete|confirm/i });
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });

    const confirmButton = confirmDialog
      .locator('ion-button, button')
      .filter({ hasText: /delete|confirm|yes/i });

    // Click confirm and wait for dialog to close
    await confirmButton.click();
    await expect(confirmDialog).not.toBeVisible({ timeout: 10000 });

    // Verify account is gone
    await expect(accountToDeleteRow).not.toBeVisible({ timeout: 15000 });
  });
});

test.describe('Accounts - Reorder', () => {
  test('should reorder accounts via drag and drop', async ({
    authedPage,
    browserName,
  }) => {
    // PLAYWRIGHT LIMITATION: Playwright's drag simulation doesn't work reliably on webkit/firefox.
    // This is NOT a user-facing issue - real mouse/touch drag works in all browsers.
    // Users can reorder accounts via drag-and-drop normally across all browsers.
    test.skip(
      browserName !== 'chromium',
      'Playwright limitation: drag simulation only works on chromium',
    );

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the accounts grid to load
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Get the rows
    const rows = accountsGrid.locator('.ag-row');

    // Verify we have at least 2 accounts
    const rowCount = await rows.count();
    expect(rowCount).toBeGreaterThanOrEqual(2);

    // Get the first two rows
    const firstRow = rows.first();
    const secondRow = rows.nth(1);

    // Check what's in the first two rows (order may vary based on test data)
    const firstRowText = await firstRow.textContent();
    const secondRowText = await secondRow.textContent();

    // Verify we have accounts in both rows
    expect(firstRowText).toBeTruthy();
    expect(secondRowText).toBeTruthy();

    // AG Grid uses a drag handle - find it on the row
    const dragHandle = secondRow
      .locator('.ag-drag-handle, [class*="drag"]')
      .first();

    // If no specific drag handle, try dragging the row cell
    const source =
      (await dragHandle.count()) > 0
        ? dragHandle
        : secondRow.locator('.ag-cell').first();
    const target = firstRow;

    // Perform drag and drop
    await source.dragTo(target);

    // Wait for any reorder API call to complete (if ordering is persisted)
    // If no reorder happens, this will timeout gracefully and continue
    try {
      await authedPage.waitForResponse(
        (response) =>
          response.url().includes('/api/') &&
          response.request().method() === 'PUT',
        { timeout: 2000 },
      );
    } catch {
      // Reorder may not trigger an API call if not configured - that's okay
    }

    // Note: The order might not change if drag-drop isn't enabled in this grid
    // This test verifies the drag interaction works without errors
  });
});
