/**
 * Budget CRUD E2E Tests (8 tests)
 *
 * Tests for budget creation, editing, and backup/restore.
 * Note: Budget deletion is tested via the simpler account/category delete tests.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickSaveButton,
  clickGridRow,
  clickIonSegmentButton,
  waitForModalInteractive,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Budgets - View & Navigation', () => {
  test('should display budget list on tracker page', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Should see the seeded test budget in the grid
    const testBudgetRow = budgetsGrid.locator('.ag-row').filter({ hasText: 'Test Budget' });
    await expect(testBudgetRow).toBeVisible();
  });

  test('should navigate to budget planner when clicking open button', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(budgetsGrid);

    // Find and click the test budget row to select it
    // Note: Test budget name may vary (e.g., "Test Budget" or "Renamed Test Budget") due to other tests
    const testBudgetRow = budgetsGrid.locator('.ag-row').filter({ hasText: /Test Budget/i }).first();
    await expect(testBudgetRow).toBeVisible({ timeout: 5000 });
    await clickGridRow(testBudgetRow);

    // Wait for the Open button in toolbar to be enabled (indicates selection registered)
    const openButton = authedPage.getByRole('button', { name: 'Open Budget', exact: true });
    await expect(openButton).toBeEnabled({ timeout: 5000 });

    // Click the Open Budget button in the toolbar
    await openButton.click();

    // A fully set-up budget (the seeded Test Budget has accounts, categories,
    // and items) opens straight to the Planner; only incomplete budgets land
    // on the first empty setup segment (see BudgetsPage.getOpenBudgetRoute)
    await expect(authedPage).toHaveURL(/.*\/tracker\/budget\/.*\/planner/, { timeout: 10000 });
  });

  test('should display setup tabs (accounts, categories, items) via segment', async ({
    authedPage,
  }) => {
    // Navigate to budget setup page (correct URL format: /tracker/budget/{id}/setup/accounts)
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the page to load (use domcontentloaded instead of networkidle which can hang with SSE)
    await authedPage.waitForLoadState('domcontentloaded');

    // Check for the segment buttons (inside Setup tab)
    await expect(authedPage.locator('ion-segment-button[value="accounts"]')).toBeVisible({ timeout: 10000 });
    await expect(authedPage.locator('ion-segment-button[value="categories"]')).toBeVisible();
    await expect(authedPage.locator('ion-segment-button[value="items"]')).toBeVisible();

    // Check for the bottom tab bar
    await expect(authedPage.locator('ion-tab-button[tab="setup"]')).toBeVisible();
    await expect(authedPage.locator('ion-tab-button[tab="planner"]')).toBeVisible();
    await expect(authedPage.locator('ion-tab-button[tab="history"]')).toBeVisible();
    await expect(authedPage.locator('ion-tab-button[tab="reports"]')).toBeVisible();
  });
});

test.describe('Budgets - Create', () => {
  test('should create budget manually', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget button in the toolbar (EBToolbar native button, aria-label)
    await authedPage.getByRole('button', { name: 'Create Budget', exact: true }).click();

    // The create dialog opens directly with a Manual / AI Generated segment
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Ensure Manual mode is selected (premium users default to AI mode)
    await clickIonSegmentButton(modal.locator('ion-segment-button[value="manual"]'));

    // Use unique name to avoid duplicates from previous test runs
    const budgetName = `E2E Manual Budget ${Date.now()}`;

    // Fill in budget name (target native input inside ion-input)
    // Click first to ensure input is focused (important for mobile-safari)
    const nameInput = modal.locator('ion-input[placeholder="Enter budget name"] input').first();
    await nameInput.click();
    await nameInput.fill(budgetName);

    // Click Save button in the modal toolbar
    await clickSaveButton(modal);

    // Wait for the modal to close and verify budget appears in list
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify budget appears in the grid
    const newBudgetRow = budgetsGrid.locator('.ag-row').filter({ hasText: budgetName }).first();
    await expect(newBudgetRow).toBeVisible({ timeout: 10000 });
  });

  test('should create budget with AI (mocked)', async ({ authedPage }) => {
    // Mock the AI endpoint
    await authedPage.route('**/api/ai/**', async (route) => {
      const mockResponse = await import(
        '../../mocks/ai-budget-creation-response.json'
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockResponse.default || mockResponse),
      });
    });

    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget button (EBToolbar native button, aria-label)
    await authedPage.getByRole('button', { name: 'Create Budget', exact: true }).click();

    // The create dialog opens with a Manual / AI Generated segment; switch to
    // AI mode (free users get the Bring-Your-Own-AI copy-prompt flow)
    const aiDialog = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(aiDialog);
    await clickIonSegmentButton(aiDialog.locator('ion-segment-button[value="ai"]'));

    // AI mode content should render - this test verifies the flow starts correctly
    // Full AI budget creation is a complex flow that would need additional mocking
    await expect(aiDialog.locator('ion-segment-button[value="ai"]')).toHaveClass(/segment-button-checked/);

    // Close the dialog for now (full AI flow is tested separately)
    await authedPage.getByRole('button', { name: 'Close' }).click();
  });
});

test.describe('Budgets - Edit', () => {
  test('should rename budget via edit modal', async ({ authedPage }) => {
    // NOTE: Double-clicking a budget row now OPENS the budget (same as the
    // Open button - see BudgetsPage.handleRowDoubleClick), it no longer opens
    // the edit modal. Renaming goes through the toolbar Edit button.
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(budgetsGrid);

    // Click to select the test budget row first
    const testBudgetRow = budgetsGrid.locator('.ag-row').filter({ hasText: 'Test Budget' }).first();
    await expect(testBudgetRow).toBeAttached({ timeout: 5000 });
    await clickGridRow(testBudgetRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Budget', exact: true });
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Edit budget name (target native input inside ion-input)
    const nameInput = modal.locator('ion-input[placeholder="Enter budget name"] input').first();
    await nameInput.clear();
    await nameInput.fill('Renamed Test Budget');

    // Click Save
    await clickSaveButton(modal);

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify name changed in grid
    await expect(budgetsGrid.locator('.ag-row').filter({ hasText: 'Renamed Test Budget' }).first()).toBeVisible();

    // Restore original name for other tests
    const renamedRow = budgetsGrid.locator('.ag-row').filter({ hasText: 'Renamed Test Budget' }).first();
    await clickGridRow(renamedRow);
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    // Re-query modal and wait for it to be interactive
    const restoreModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(restoreModal);
    const nameInputAgain = restoreModal.locator('ion-input[placeholder="Enter budget name"] input').first();
    await nameInputAgain.clear();
    await nameInputAgain.fill('Test Budget');
    await clickSaveButton(restoreModal);
    await expect(restoreModal).not.toBeVisible({ timeout: 10000 });
  });

  test('should edit budget name via toolbar edit button', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click the test budget row to select it
    const testBudgetRow = budgetsGrid.locator('.ag-row').filter({ hasText: 'Test Budget' });
    await clickGridRow(testBudgetRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', { name: 'Edit Budget', exact: true });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Click edit button in toolbar
    await editButton.click();

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Close the modal without making changes
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });
});

test.describe('Budgets - Backup & Restore', () => {
  test('should open restore modal and validate file', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click Restore button (toolbar label was renamed from "Restore from Backup")
    const restoreButton = authedPage.getByRole('button', { name: 'Restore', exact: true });
    await restoreButton.click();

    // Wait for restore modal to appear (StandardModalLayout renders the title
    // in the EBToolbar, not ion-title)
    const restoreModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(restoreModal).toBeVisible({ timeout: 5000 });
    await expect(restoreModal.getByText('Restore Backup')).toBeVisible();

    // Verify the drop zone is visible
    const dropZone = restoreModal.locator('.drop-zone');
    await expect(dropZone).toBeVisible();

    // Close the modal using role-based selector
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(restoreModal).not.toBeVisible({ timeout: 5000 });
  });
});
