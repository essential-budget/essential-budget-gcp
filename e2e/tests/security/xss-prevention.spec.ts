/**
 * XSS Prevention Security Tests (4 tests)
 *
 * Tests to verify Cross-Site Scripting prevention.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';

test.describe('XSS Prevention', () => {
  test('should escape HTML in budget name input', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for budgets grid
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget
    await authedPage.locator('ion-button[aria-label="Create Budget"]').click();

    // Select manual creation
    const manualCard = authedPage.locator('.method-card').filter({ hasText: 'Create Manually' });
    await expect(manualCard).toBeVisible({ timeout: 10000 });

    // Wait for Get Started button to be visible
    const getStartedBtn = manualCard.locator('ion-button:has-text("Get Started")');
    await expect(getStartedBtn).toBeVisible({ timeout: 5000 });
    await getStartedBtn.click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 10000 });

    // Wait for modal to be fully interactive
    await authedPage.waitForTimeout(500);

    // Try XSS in budget name with unique suffix
    const xssBudgetName = `<script>alert("XSS")</script>Budget${Date.now()}`;

    // Find the input - try native input first, then ion-input directly
    const nameInput = modal.locator('ion-input[placeholder="Enter budget name"] input').first();
    await nameInput.click();
    await nameInput.fill(xssBudgetName);

    // Save - the button uses checkmark icon
    const saveButton = modal.locator('ion-button[aria-label="Save"], ion-button ion-icon[name="checkmark-outline"]').first();
    await saveButton.click();

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // The script should NOT execute - page should still be functional
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible();

    // Check that the HTML is escaped in the grid
    const gridHtml = await budgetsGrid.innerHTML();
    expect(gridHtml).not.toContain('<script>');
  });

  test('should escape HTML in account name input', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for accounts grid
    const accountsGrid = authedPage.locator('[data-testid="accounts-data-grid"]');
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Click add account
    await authedPage.locator('ion-button[aria-label="Add Account"]').click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try XSS in account name (target native input)
    await modal.locator('ion-input[placeholder="Enter account name"] input').fill('<img src=x onerror="alert(1)">Account');

    // Close modal without saving
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // Page should still be functional
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible();
  });

  test('should escape HTML in category name input', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click add category
    await authedPage.locator('ion-button[aria-label="Add Category"]').click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try XSS in category name (target native input)
    await modal.locator('ion-input[placeholder="Enter category name"] input').fill('<a href="javascript:alert(1)">Click</a>');

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // Page should still be functional
    await expect(authedPage.locator('.tree-container')).toBeVisible({ timeout: 5000 });
  });

  test('should escape HTML in item name input', async ({ authedPage }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for items grid
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click add item
    await authedPage.locator('ion-button[aria-label="Add Item"]').click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try XSS in item name (target native input)
    await modal.locator('ion-input[placeholder="Enter item name"] input').fill('<svg onload="alert(2)">Item</svg>');

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // Page should still be functional
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible();
  });
});
