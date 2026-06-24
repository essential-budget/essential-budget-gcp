/**
 * Community Prices opt-in toggle e2e (Plan 2.5 incremental model): the
 * account-level "Contribute to Community Prices" toggle on the Settings page,
 * driven through the real UI -> useReceiptSharing -> API -> database round-trip
 * and verified across full page reloads in both directions.
 *
 * Runs as SHARE_TOGGLE_USER, a dedicated user nobody else depends on. Sharing
 * is account-level state, and the parallel community-pipeline specs require
 * testUser sharing ON and stranger OFF, so this spec must not touch either.
 *
 * The "area form" (state/city/ZIP) renders only while sharing is on, so its
 * presence is the user-visible signal of the persisted opt-in state.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { SHARE_TOGGLE_USER } from '../../fixtures/test-users';

const SETTINGS_ROUTE = '/user/settings';

test.describe('Community Prices opt-in', () => {
  test('opting in and out persists through the real pipeline', async ({
    authenticateAs,
  }, testInfo) => {
    // Account-level sharing is shared state on the single e2e DB, so this spec
    // cannot run on multiple browser projects in parallel without self-colliding
    // on SHARE_TOGGLE_USER. Pin it to chromium. The ion-toggle interaction it
    // relies on is exercised cross-browser by the dark-mode and notification
    // toggle specs, and was confirmed once on firefox/webkit/mobile via a
    // serialized run.
    test.skip(
      testInfo.project.name !== 'chromium',
      'Account-level mutation; pinned to chromium (see comment)',
    );

    const { page } = await authenticateAs(
      SHARE_TOGGLE_USER.EMAIL,
      SHARE_TOGGLE_USER.PASSWORD,
      SHARE_TOGGLE_USER.DISPLAY_NAME,
    );

    await page.goto(SETTINGS_ROUTE);
    await expect(
      page.locator('[data-testid="receipt-share-settings"]'),
    ).toBeVisible({ timeout: 20000 });

    const areaForm = page.locator('[data-testid="shared-area-form"]');

    // Seeded with no share settings: starts opted out, so no area form.
    await expect(areaForm).toHaveCount(0);

    // Opt in: the area form appears once the setting flips on.
    await page.locator('[data-testid="share-toggle"]').click();
    await expect(areaForm).toBeVisible({ timeout: 10000 });

    // Reload: the opt-in persisted to the backend and rehydrates as on.
    await page.reload();
    await expect(
      page.locator('[data-testid="receipt-share-settings"]'),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.locator('[data-testid="shared-area-form"]'),
    ).toBeVisible({ timeout: 10000 });

    // Opt back out: the area form disappears, and stays out across a reload.
    await page.locator('[data-testid="share-toggle"]').click();
    await expect(
      page.locator('[data-testid="shared-area-form"]'),
    ).toHaveCount(0);

    await page.reload();
    await expect(
      page.locator('[data-testid="receipt-share-settings"]'),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.locator('[data-testid="shared-area-form"]'),
    ).toHaveCount(0);
  });
});
