import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickIonSegmentButton,
  clickGridRow,
  scrollGridUntilRowVisible,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.describe.configure({ mode: 'serial' });

async function selectTheme(page: Page, name: string): Promise<void> {
  await page.goto('/themes');
  await waitForAppReady(page);
  const grid = page
    .locator('.ag-root-wrapper')
    .filter({ visible: true })
    .first();
  await expect(grid).toBeVisible({ timeout: 20000 });
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, name);
  await clickGridRow(row);
}

test.describe('Themes and Discover documentation screenshots', () => {
  test('captures the community consent prompt', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/discover');
    await waitForAppReady(page);
    const consent = page.getByText('Community Content', { exact: true });
    await expect(consent).toBeVisible();
    await captureDocShot(page, consent, 'discover-community-prompt');
    await page.getByRole('button', { name: 'I Understand' }).click();
    await expect(page.getByText('Top Icons', { exact: true })).toBeVisible();
  });

  test('captures the Discover overview', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/discover');
    await waitForAppReady(page);
    await expect(page.getByText('Discover', { exact: true })).toBeVisible();
    const consent = page.getByRole('button', { name: 'I Understand' });
    if (await consent.isVisible().catch(() => false)) await consent.click();
    await expect(page.getByText('Top Icons', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Top Icon Sets', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Top Themes', { exact: true })).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'discover-overview');
  });

  test('captures community themes', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes/community');
    await waitForAppReady(page);
    const grid = page
      .locator('.ag-root-wrapper')
      .filter({ visible: true })
      .first();
    await expect(grid).toBeVisible({ timeout: 20000 });
    await captureDocShot(page, page.locator('body'), 'themes-community');
  });

  test('captures the manual New Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'New Theme' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    await modal
      .locator('input[placeholder="My Theme"]:not(.cloned-input)')
      .fill('Sunset Reading');
    await modal
      .locator('textarea[placeholder*="brief description"]:not(.cloned-input)')
      .fill('Warm colors for relaxed evening planning.');
    await captureDocShot(page, modal, 'themes-new-manual');
  });

  test('captures the Select Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Family Budget');
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Edit Budget' }).click();
    const budgetModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(budgetModal);
    await budgetModal.getByText('Theme', { exact: true }).click();
    const picker = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(picker);
    await expect(
      picker.getByText('Default Theme', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, picker, 'themes-select');
  });

  test('captures publishing a theme', async ({ authedPage }) => {
    const page = authedPage as Page;
    await selectTheme(page, 'Evening Ledger');
    await page.getByRole('button', { name: 'More options' }).click();
    await page.getByText('Publish Theme', { exact: true }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'themes-publish');
  });

  test('captures revoking a theme', async ({ authedPage }) => {
    const page = authedPage as Page;
    await selectTheme(page, 'Evening Ledger');
    await page.getByRole('button', { name: 'More options' }).click();
    await page.getByText('Revoke Theme', { exact: true }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'themes-revoke');
  });
});
