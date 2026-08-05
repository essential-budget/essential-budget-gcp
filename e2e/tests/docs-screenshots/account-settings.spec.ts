import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  scrollGridUntilRowVisible,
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

  test('captures notification settings', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#notifications');
    await card.getByRole('button', { name: 'Notification Settings' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const alertsHeader = modal.getByText('Alerts by type', { exact: true });
    await expect(alertsHeader).toBeVisible();
    // Anchor the Alerts by type section to the top of the frame so the
    // per-type toggle rows are what the shot shows.
    await modal.evaluate((el) => {
      const header = Array.from(el.querySelectorAll('ion-list-header')).find(
        (h) => h.textContent?.includes('Alerts by type'),
      );
      header?.scrollIntoView({ block: 'start' });
    });
    await captureDocShot(page, modal, 'notifications-settings', {
      preserveScroll: true,
    });
    // Second frame: the Bill reminders timing controls at the end of the
    // dialog. Scroll to the LAST row (Delivery time); anchoring on Frequency
    // no-ops when it already peeks over the bottom edge, which photographed
    // the same Alerts-by-type frame twice.
    await modal.evaluate((el) => {
      const rows = Array.from(el.querySelectorAll('ion-item'));
      const last = rows.find((r) => r.textContent?.includes('Delivery time'));
      last?.scrollIntoView({ block: 'end' });
    });
    await expect(
      modal.getByText('Show past-due bills', { exact: true }),
    ).toBeVisible();
    await expect(
      modal.getByText('Delivery time', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'notifications-bill-settings', {
      preserveScroll: true,
    });
  });

  test('captures the account menu', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Menu' }).click();
    await expect(page.getByText('Profile', { exact: true })).toBeVisible();
    // The five User rows are what the docs section describes; they sit below
    // the fold, so bring that section (and the Company rows after it) into
    // the frame before shooting.
    await page.getByText('Sign Out', { exact: true }).scrollIntoViewIfNeeded();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'account-menu', {
      preserveState: true,
      preserveScroll: true,
    });
  });

  test('captures the billing page', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/billing');
    await waitForAppReady(page);
    await expect(
      page.getByText('Subscription Status', { exact: true }),
    ).toBeVisible();
    // The docs fixture seeds a real active Paddle subscription (not the e2e
    // manual override), so the paid-state rows must render.
    await expect(page.getByText('Premium Plan', { exact: true })).toBeVisible();
    await expect(page.getByText('$11.99 per month')).toBeVisible();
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
    // Select a top row so Create Backup, Open Budget, and Edit Budget render
    // enabled the way the docs section describes them.
    const row = await scrollGridUntilRowVisible(grid, "Jordan's Personal");
    await clickGridRow(row);
    await expect(grid.locator('.ag-row-selected')).toHaveCount(1);
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'account-budget-toolbar');
  });

  test('captures the backup dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, "Jordan's Personal");
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Create Backup' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Backup Options', { exact: true }),
    ).toBeVisible();
    // D-001: balances never leave in a backup; the dialog says so in place
    // of the removed Include-account-balances toggle.
    await expect(
      modal.getByText(/Account balances are not included in backups/),
    ).toBeVisible();
    await expect(
      modal.getByText('Select Flows', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'account-backup-dialog');
  });

  test('captures the restore dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    await page.getByRole('button', { name: 'Restore' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Drop your backup file here')).toBeVisible();
    await captureDocShot(page, modal, 'account-restore-dialog');
  });

  test('captures the clear local data card', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openSettings(page);
    const card = page.locator('#clear-data');
    await card.scrollIntoViewIfNeeded();
    await expect(
      card.getByRole('button', { name: 'Clear Local Data' }),
    ).toBeVisible();
    await captureDocShot(page, card, 'account-clear-local-data');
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
