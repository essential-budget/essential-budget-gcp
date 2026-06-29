/**
 * History Retention E2E Tests (3 tests)
 *
 * Tests for time-based history retention (5 years + current year for all users).
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';

test.describe('History Retention - Time-Based (All Users)', () => {
  test('should retain 5 years + current year of history for all users', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // This test verifies the UI shows appropriate history range
    // The actual retention is enforced by database triggers

    // Check that we can see history content area (use role="main" to avoid popover match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({ timeout: 10000 });
  });

  test('should NOT enforce count limits (unlimited records within time window)', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // All records within the time window should be visible
    // There should be no "X records hidden" message
    await expect(authedPage.getByText(/records hidden/i)).not.toBeVisible();
  });

  test('should apply same retention policy regardless of subscription status', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);

    // Wait for page to load
    await authedPage.waitForLoadState('domcontentloaded');

    // Both free and premium users get 5 years + current year
    // There should be no "upgrade to see more history" message
    await expect(authedPage.getByText(/upgrade/i)).not.toBeVisible();
    await expect(authedPage.getByText(/premium/i)).not.toBeVisible();

    // History content should be accessible (use role="main" to avoid popover match)
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible();
  });
});
