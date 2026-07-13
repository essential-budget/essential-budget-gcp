import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';

test.describe('Settings documentation screenshots', () => {
  test.beforeEach(async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/settings');
    await waitForAppReady(page);
    await expect(page.getByText('Settings', { exact: true })).toBeVisible();
  });

  test('captures Pacific Time', async ({ authedPage }) => {
    const page = authedPage as Page;
    const card = page.locator('#timezone');
    await expect(card.locator('ion-select')).toHaveJSProperty(
      'value',
      'America/Los_Angeles',
    );
    await captureDocShot(page, card, 'accessibility-timezone');
  });
});
