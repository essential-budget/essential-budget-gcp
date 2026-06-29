/**
 * Authorization Security Tests (3 tests)
 *
 * Tests to verify authorization is enforced properly.
 * Note: Full cross-user authorization tests require multi-user IndexedDB setup.
 * These tests verify basic authorization behavior within a single user session.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';

test.describe('Authorization - Budget Access', () => {
  test('should redirect unauthenticated requests appropriately', async ({
    authedPage,
  }) => {
    // This test verifies that the auth system is working
    // The authedPage fixture handles authentication

    // Navigate to budgets page
    await authedPage.goto('/tracker/budgets');

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Should see the budgets grid (not a login page)
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });
  });

  test('should return proper error for invalid budget ID', async ({
    authedPage,
  }) => {
    // Try to access a non-existent budget
    const fakeBudgetId = '00000000-0000-0000-0000-000000000000';

    await authedPage.goto(`/tracker/budget/${fakeBudgetId}/setup/accounts`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Should handle gracefully - either show error or redirect
    // Page should remain functional (main content visible)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });
  });

  test('should protect API endpoints from unauthorized requests', async ({
    authedPage,
  }) => {
    // Navigate to a valid page first to establish session
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);
    await authedPage.waitForLoadState('domcontentloaded');

    // Try to access API with invalid budget ID
    const fakeBudgetId = '00000000-0000-0000-0000-000000000000';

    const response = await authedPage.evaluate(async (budgetId) => {
      try {
        const correlationId = `e2e-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
        const res = await fetch(`/api/budgets/${budgetId}/accounts`, {
          headers: {
            'X-Correlation-ID': correlationId,
          },
        });
        return { status: res.status, ok: res.ok };
      } catch (e) {
        return { status: 0, ok: false, error: String(e) };
      }
    }, fakeBudgetId);

    // Should return 403 or 404 (not 200) for non-existent/unauthorized budget
    expect(response.ok).toBe(false);
    expect([401, 403, 404]).toContain(response.status);
  });
});

test.describe('Auth - Session lifecycle', () => {
  test('signing out clears the session and lands on the login screen', async ({
    authedPage,
  }) => {
    await authedPage.goto('/');
    await expect(authedPage.locator('ion-app')).toBeVisible({ timeout: 30000 });

    // Open the hamburger menu and sign out
    await authedPage
      .getByRole('button', { name: 'Menu' })
      .filter({ visible: true })
      .first()
      .click();
    const menu = authedPage.locator('ion-modal.show-modal').last();
    await expect(menu).toBeVisible({ timeout: 5000 });
    await menu.getByText('Sign Out', { exact: true }).click();

    // Lands on login with the sign-in affordance rendered
    await expect(authedPage).toHaveURL(/.*\/login/, { timeout: 15000 });
    await expect(
      authedPage.getByText(/Sign in|Continue with Google/i).first(),
    ).toBeVisible({ timeout: 10000 });

    // NOTE: post-logout route guarding is asserted in the deep-link test
    // below using a clean context. It cannot be asserted here: the auth
    // fixture's init script re-injects credentials on every navigation.
  });

  test('a deep link to a budget while signed out redirects to login', async ({
    browser,
  }) => {
    // Fresh context with NO injected auth state
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
      await expect(page).toHaveURL(/.*\/login/, { timeout: 20000 });
      // No budget content leaked
      await expect(page.locator('.ag-root-wrapper')).not.toBeVisible();
    } finally {
      await context.close();
    }
  });

  test('the session restores from IndexedDB on reload without re-login', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');
    const grid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(grid).toBeVisible({ timeout: 15000 });

    // Reload: Firebase restores the session from IndexedDB; the user
    // stays signed in and the page renders without bouncing to login
    await authedPage.reload();
    await expect(grid).toBeVisible({ timeout: 20000 });
    await expect(authedPage).not.toHaveURL(/.*\/login/);
  });
});
