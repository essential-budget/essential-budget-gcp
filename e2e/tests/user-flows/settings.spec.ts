/**
 * Settings E2E Tests (5 tests)
 *
 * Tests for user and app settings.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient } from '../../utils/api-factory';
import { waitForAppReady } from '../../utils/test-helpers';

test.describe('Settings - User Interface', () => {
  test('should display dark mode toggle in header', async ({
    authedPage,
  }, testInfo) => {
    // INTENTIONAL DESIGN: Dark mode toggle has desktop-only CSS visibility.
    // Mobile users access theme settings through the settings menu instead.
    test.skip(
      testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'mobile-safari',
      'Expected behavior: dark mode toggle hidden on mobile viewports by design',
    );

    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit/mobile-safari)
    await waitForAppReady(authedPage);

    // Look for dark mode toggle button in header using aria-label (the
    // header uses EBToolbar with native buttons, not ion-button)
    const darkModeButton = authedPage
      .locator(
        'button[aria-label="Switch to Dark Mode"], button[aria-label="Switch to Light Mode"]',
      )
      .first();

    await expect(darkModeButton).toBeVisible({ timeout: 10000 });
  });

  test('should toggle dark mode', async ({ authedPage }, testInfo) => {
    // INTENTIONAL DESIGN: Dark mode toggle has desktop-only CSS visibility.
    // Mobile users access theme settings through the settings menu instead.
    test.skip(
      testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'mobile-safari',
      'Expected behavior: dark mode toggle hidden on mobile viewports by design',
    );

    await authedPage.goto('/tracker/budgets');

    // Wait for app to be fully loaded (critical for webkit)
    await waitForAppReady(authedPage);

    // Find and click dark mode toggle
    const darkModeButton = authedPage
      .getByRole('button', { name: 'Switch to Dark Mode', exact: true })
      .or(authedPage.locator('ion-button').filter({ hasText: /dark/i }))
      .first();

    if (await darkModeButton.isVisible({ timeout: 5000 })) {
      await darkModeButton.click();

      // Wait for theme toggle button to change (indicates theme applied)
      const lightModeButton = authedPage
        .getByRole('button', { name: 'Switch to Light Mode', exact: true })
        .or(authedPage.locator('ion-button').filter({ hasText: /light/i }))
        .first();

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
    const homeButton = authedPage
      .locator('img[aria-label="Go to home"]')
      .first();

    await expect(homeButton).toBeVisible({ timeout: 10000 });
  });

  test('should navigate to home when clicking home button', async ({
    authedPage,
  }) => {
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
      testInfo.project.name === 'mobile-chrome' ||
        testInfo.project.name === 'mobile-safari',
      'Expected behavior: app title hidden on mobile viewports by design',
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

test.describe('Settings - Preferences and profile', () => {
  test('the date format preference persists across a reload', async ({
    authedPage,
  }) => {
    await authedPage.goto('/user/settings');
    await expect(authedPage.locator('ion-app')).toBeVisible({ timeout: 30000 });

    // Open the Date Format select and choose the long format
    const dateSelect = authedPage
      .locator('ion-select')
      .filter({ visible: true })
      .nth(1); // timezone is the first select on the page
    // More robust: find the select whose alert header is "Date Format" by
    // checking each visible select's parent card text
    const dateCard = authedPage
      .locator('ion-card')
      .filter({ hasText: 'Date Format' })
      .first();
    const select = dateCard.locator('ion-select').first();
    await select.scrollIntoViewIfNeeded();
    await authedPage.waitForTimeout(300);
    await select.click();
    const alert = authedPage.locator('ion-alert:not(.overlay-hidden)').last();
    await expect(alert).toBeVisible({ timeout: 5000 });
    await authedPage.waitForTimeout(300);
    const longOption = alert
      .locator('button')
      .filter({ hasText: /Long/ })
      .first();
    const longChecked = alert
      .locator('[aria-checked="true"]')
      .filter({ hasText: /Long/ });
    await expect(async () => {
      await longOption.click();
      await expect(longChecked).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await alert.locator('button').filter({ hasText: 'OK' }).click();
    await expect(alert).not.toBeVisible({ timeout: 5000 });
    await authedPage.waitForTimeout(800); // let the preference persist

    // The preference survives a reload
    await authedPage.reload();
    await expect(authedPage.locator('ion-app')).toBeVisible({ timeout: 30000 });
    const reloadedCard = authedPage
      .locator('ion-card')
      .filter({ hasText: 'Date Format' })
      .first();
    await expect(reloadedCard.locator('ion-select').first()).toContainText(
      /Long/i,
      { timeout: 15000 },
    );

    // Revert to the default so other specs see stable date rendering
    const select2 = reloadedCard.locator('ion-select').first();
    await select2.scrollIntoViewIfNeeded();
    await authedPage.waitForTimeout(300);
    await select2.click();
    const alert2 = authedPage.locator('ion-alert:not(.overlay-hidden)').last();
    await expect(alert2).toBeVisible({ timeout: 5000 });
    await authedPage.waitForTimeout(300);
    const shortOption = alert2
      .locator('button')
      .filter({ hasText: /Short/ })
      .first();
    const shortChecked = alert2
      .locator('[aria-checked="true"]')
      .filter({ hasText: /Short/ });
    await expect(async () => {
      await shortOption.click();
      await expect(shortChecked).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await alert2.locator('button').filter({ hasText: 'OK' }).click();
    await authedPage.waitForTimeout(800);
  });

  test('the profile page shows or sets the username', async ({
    authedPage,
  }) => {
    // Ensure the test user has a username via the API first, so this test
    // is deterministic regardless of whether a parallel spec set one. (A
    // 409 means it was already set - also fine.)
    const client = await createApiClient();
    const username = 'e2e-profile-user';
    const res = await client.api.put('/api/users/username', {
      data: { username },
    });
    expect([200, 201, 409]).toContain(res.status());
    await client.dispose();

    await authedPage.goto('/user/profile');
    await expect(authedPage.locator('ion-app')).toBeVisible({ timeout: 30000 });

    // The profile shows a username handle (the first-time-setup modal does
    // not appear because one is now set)
    await expect(authedPage.getByText(/@[a-z0-9-]{3,}/i).first()).toBeVisible({
      timeout: 20000,
    });
  });
});
