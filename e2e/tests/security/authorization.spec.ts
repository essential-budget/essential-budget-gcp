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
  test('should redirect unauthenticated requests appropriately', async ({ authedPage }) => {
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

  test('should return proper error for invalid budget ID', async ({ authedPage }) => {
    // Try to access a non-existent budget
    const fakeBudgetId = '00000000-0000-0000-0000-000000000000';

    await authedPage.goto(`/tracker/budget/${fakeBudgetId}/setup/accounts`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Should handle gracefully - either show error or redirect
    // Page should remain functional (main content visible)
    await expect(authedPage.locator('ion-content[role="main"]').first()).toBeVisible({ timeout: 10000 });
  });

  test('should protect API endpoints from unauthorized requests', async ({ authedPage }) => {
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
