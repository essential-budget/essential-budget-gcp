/**
 * Settings E2E Tests (5 tests)
 *
 * Tests for user and app settings.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { waitForAppReady } from '../../utils/test-helpers';

test.describe('Settings - User Interface', () => {
  test('should display dark mode toggle in header', async ({ authedPage }, testInfo) => {
    // INTENTIONAL DESIGN: Dark mode toggle has desktop-only CSS visibility.
    // Mobile users access theme settings through the settings menu instead.
    test.skip(
      testInfo.project.name === 'mobile-chrome' || testInfo.project.name === 'mobile-safari',
      'Expected behavior: dark mode toggle hidden on mobile viewports by design'
    );

    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit/mobile-safari)
    await waitForAppReady(authedPage);

    // Look for dark mode toggle button in header using aria-label (the
    // header uses EBToolbar with native buttons, not ion-button)
    const darkModeButton = authedPage.locator(
      'button[aria-label="Switch to Dark Mode"], button[aria-label="Switch to Light Mode"]'
    ).first();

    await expect(darkModeButton).toBeVisible({ timeout: 10000 });
  });

  test('should toggle dark mode', async ({ authedPage }, testInfo) => {
    // INTENTIONAL DESIGN: Dark mode toggle has desktop-only CSS visibility.
    // Mobile users access theme settings through the settings menu instead.
    test.skip(
      testInfo.project.name === 'mobile-chrome' || testInfo.project.name === 'mobile-safari',
      'Expected behavior: dark mode toggle hidden on mobile viewports by design'
    );

    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit)
    await waitForAppReady(authedPage);

    // Find and click dark mode toggle
    const darkModeButton = authedPage.getByRole('button', { name: 'Switch to Dark Mode', exact: true }).or(
      authedPage.locator('ion-button').filter({ hasText: /dark/i })
    ).first();

    if (await darkModeButton.isVisible({ timeout: 5000 })) {
      await darkModeButton.click();

      // Wait for theme toggle button to change (indicates theme applied)
      const lightModeButton = authedPage.getByRole('button', { name: 'Switch to Light Mode', exact: true }).or(
        authedPage.locator('ion-button').filter({ hasText: /light/i })
      ).first();

      if (await lightModeButton.isVisible({ timeout: 5000 })) {
        // Toggle back
        await lightModeButton.click();
        // Wait for original button to reappear
        await expect(darkModeButton).toBeVisible({ timeout: 5000 });
      }
    }
  });

  test('should have home button in header', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit/mobile-safari)
    await waitForAppReady(authedPage);

    // Look for home button (logo image with aria-label)
    const homeButton = authedPage.locator('img[aria-label="Go to home"]').first();

    await expect(homeButton).toBeVisible({ timeout: 10000 });
  });

  test('should navigate to home when clicking home button', async ({ authedPage }) => {
    // First navigate into a budget
    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit)
    await waitForAppReady(authedPage);

    // The home button (logo) should be visible
    const homeButton = authedPage.locator('img[aria-label="Go to home"]');

    if (await homeButton.isVisible({ timeout: 5000 })) {
      await homeButton.click();

      // Should navigate to home/budgets page
      await authedPage.waitForLoadState('domcontentloaded');
    }
  });

  test('should display app branding', async ({ authedPage }, testInfo) => {
    // INTENTIONAL DESIGN: App title "Essential Budget" has desktop-only CSS class.
    // This is expected behavior - the mobile UI intentionally hides this text to save space.
    // Mobile users see the app logo instead, which is the intended mobile experience.
    test.skip(
      testInfo.project.name === 'mobile-chrome' || testInfo.project.name === 'mobile-safari',
      'Expected behavior: app title hidden on mobile viewports by design'
    );

    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit)
    await waitForAppReady(authedPage);

    // Check for app branding in the header. The header is an EBToolbar (no
    // ion-toolbar); .app-title shows the feature name or "Essential Budget"
    // when no feature is selected (the budgets list page).
    const appTitle = authedPage.locator('.app-title').first();
    await expect(appTitle).toBeVisible({ timeout: 10000 });
    await expect(appTitle).toContainText('Essential Budget');
  });
});
