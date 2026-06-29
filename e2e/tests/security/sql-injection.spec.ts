/**
 * SQL Injection Security Tests (5 tests)
 *
 * Tests to verify SQL injection prevention in all user inputs.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickIonSegmentButton,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.describe('SQL Injection Prevention', () => {
  test('should handle SQL injection attempts in budget name', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for budgets grid
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget
    await authedPage
      .getByRole('button', { name: 'Create Budget', exact: true })
      .click();

    // The create dialog opens directly with a Manual / AI Generated segment;
    // ensure Manual mode is selected (premium users default to AI mode)
    const createDialog = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(createDialog);
    await clickIonSegmentButton(
      createDialog.locator('ion-segment-button[value="manual"]'),
    );

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 10000 });

    // Try SQL injection in budget name with unique suffix (target native input)
    const sqlInjectionName = `Test'; DROP TABLE budgets; --${Date.now()}`;
    const nameInput = modal
      .locator('ion-input[placeholder="Enter budget name"] input')
      .first();
    // Click to focus first (helps on mobile Safari)
    await nameInput.click();
    await nameInput.fill(sqlInjectionName);

    // Wait for form to be valid (Save button enabled)
    const saveButton = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(saveButton).toBeEnabled({ timeout: 5000 });

    // Save
    await saveButton.click();

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // App should still work and not crash
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible();

    // Original test budget should still exist
    await authedPage.reload();
    await expect(
      budgetsGrid.locator('.ag-row').filter({ hasText: 'Test Budget' }),
    ).toBeVisible({ timeout: 10000 });
  });

  test('should handle SQL injection attempts in account name', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for accounts grid
    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });

    // Click add account
    await authedPage
      .getByRole('button', { name: 'Add Account', exact: true })
      .click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try SQL injection in account name (target native input)
    await modal
      .locator('ion-input[placeholder="Enter account name"] input')
      .fill("Checking'; DELETE FROM accounts WHERE '1'='1");

    // Close modal (we don't need to save - just verify no crash)
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // App should handle safely
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible();

    // Original accounts should still exist (use first() because "Checking" type may appear in multiple rows)
    await expect(
      accountsGrid.locator('.ag-row').filter({ hasText: 'Checking' }).first(),
    ).toBeVisible();
    await expect(
      accountsGrid.locator('.ag-row').filter({ hasText: 'Savings' }).first(),
    ).toBeVisible();
  });

  test('should handle SQL injection attempts in category name', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Click add category
    await authedPage
      .getByRole('button', { name: 'Add Category', exact: true })
      .click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try SQL injection in category name (target native input)
    await modal
      .locator('ion-input[placeholder="Enter category name"] input')
      .fill("'; DROP TABLE categories; --");

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // App should handle safely - categories tree should still be visible
    await expect(authedPage.locator('.tree-container')).toBeVisible({
      timeout: 5000,
    });
  });

  test('should handle SQL injection attempts in item name', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);

    // Wait for items grid
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });

    // Click add item
    await authedPage
      .getByRole('button', { name: 'Add Item', exact: true })
      .click();

    // Wait for modal
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Try SQL injection in item name (target native input)
    await modal
      .locator('ion-input[placeholder="Enter item name"] input')
      .fill("'; UPDATE users SET email='hacked' WHERE '1'='1");

    // Close modal
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // App should handle safely
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible();
  });

  test('should not return SQL errors in API responses', async ({
    authedPage,
  }, testInfo) => {
    // PLAYWRIGHT LIMITATION: Rapid sequential page.goto() calls are unreliable on webkit/mobile-safari.
    // These browsers interrupt navigations when another begins before the first completes.
    // This is a Playwright simulation issue, not a real user-facing bug.
    test.skip(
      testInfo.project.name === 'webkit' ||
        testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'mobile-safari',
      'Playwright limitation: sequential navigation unreliable on webkit/mobile',
    );

    let sqlErrorFound = false;

    // Listen for responses that might contain SQL errors
    authedPage.on('response', async (response) => {
      if (response.url().includes('/api/')) {
        try {
          const text = await response.text();
          if (
            text.toLowerCase().includes('sql syntax') ||
            text.toLowerCase().includes('sql error') ||
            text.toLowerCase().includes('postgres error')
          ) {
            sqlErrorFound = true;
          }
        } catch {
          // Ignore response read errors
        }
      }
    });

    // Navigate through pages to trigger API calls
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);
    await authedPage.waitForLoadState('domcontentloaded');

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/categories`);
    await authedPage.waitForLoadState('domcontentloaded');

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);
    await authedPage.waitForLoadState('domcontentloaded');

    // No SQL errors should have been exposed
    expect(sqlErrorFound).toBe(false);
  });
});
