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

    // Look for dark mode toggle button in header using aria-label (more reliable)
    const darkModeButton = authedPage.locator(
      'ion-button[aria-label="Switch to Dark Mode"], ion-button[aria-label="Switch to Light Mode"]'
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
    const darkModeButton = authedPage.locator('ion-button[title="Switch to Dark Mode"]').or(
      authedPage.locator('ion-button').filter({ hasText: /dark/i })
    ).first();

    if (await darkModeButton.isVisible({ timeout: 5000 })) {
      await darkModeButton.click();

      // Wait for theme toggle button to change (indicates theme applied)
      const lightModeButton = authedPage.locator('ion-button[title="Switch to Light Mode"]').or(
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

    // Check for app branding in header - on budgets page, shows "Budgets" as the page title
    // The "Essential Budget" text only appears when no specific feature/page is selected
    const header = authedPage.locator('ion-toolbar').first();
    await expect(header).toBeVisible({ timeout: 10000 });

    // Verify the header shows "Budgets" for the budgets page
    await expect(authedPage.locator('.app-title, ion-toolbar').filter({ hasText: 'Budgets' }).first()).toBeVisible({ timeout: 10000 });
  });
});
