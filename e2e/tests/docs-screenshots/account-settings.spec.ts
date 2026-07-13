import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

async function openSettings(page: Page): Promise<void> {
  await page.goto('/user/settings');
  await waitForAppReady(page);
  await expect(page.getByText('Settings', { exact: true })).toBeVisible();
}

test.describe('Account and settings documentation screenshots', () => {
  test('captures dark mode', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#theme');
    const root = page.locator('html');
    if (!(await root.getAttribute('class'))?.includes('ion-palette-dark')) {
      await card.locator('ion-toggle').click();
    }
    await expect(root).toHaveClass(/ion-palette-dark/);
    await captureDocShot(page, card, 'accessibility-dark-mode');
  });

  test('captures the date format preference', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#date-format');
    await expect(card).toBeVisible();
    await captureDocShot(page, card, 'accessibility-date-format');
  });

  test('captures the empty Linked Accounts card', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#connected-banks');
    await expect(card).toBeVisible();
    await expect(card.getByText('No banks connected')).toBeVisible();
    await captureDocShot(page, card, 'bank-linking-empty');
  });

  test('captures notification settings', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#notifications');
    await card.getByRole('button', { name: 'Notification Settings' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Alerts by type', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'notifications-settings');
  });

  test('captures the account menu', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByText('Profile', { exact: true })).toBeVisible();
    await expect(page.getByText('Billing', { exact: true })).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'account-menu', {
      preserveState: true,
    });
  });

  test('captures the billing page', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/billing');
    await waitForAppReady(page);
    await expect(
      page.getByText('Subscription Status', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'account-billing');
    await captureDocShot(
      page,
      page.locator('body'),
      'subscription-billing-page',
    );
  });

  test('captures the budget toolbar', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    await captureDocShot(page, page.locator('body'), 'account-budget-toolbar');
  });

  test('captures account deletion confirmation', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/billing');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Delete Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByRole('button', { name: 'Delete My Account' }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'account-delete-confirmation');
  });

  test('captures the premium upgrade dialog', async ({ strangerPage }) => {
    const page = strangerPage as Page;
    await page.goto('/user/billing');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Subscribe' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Upgrade to Premium', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'subscription-upgrade-dialog');
  });

  test('captures the icon credit purchase dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/billing');
    await waitForAppReady(page);
    await page.getByRole('button', { name: /Buy|Refill/ }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Purchase Icon Credits', { exact: true }),
    ).toBeVisible();
    const selectedTiers = modal.locator('.tier-item.selected');
    await expect(selectedTiers).toHaveCount(1);
    await expect(selectedTiers).toContainText('100 Icon Credits');
    await captureDocShot(page, modal, 'subscription-icon-credits');
  });
});
