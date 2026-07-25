import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { BAN_TARGET_USER, STRANGER_USER } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  clickIonSegmentButton,
  clickIonSelectAndWaitForDialog,
  scrollGridUntilRowVisible,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const SHARED_BUDGET_CAPTURE_HEIGHT = 875;

async function openDocsBudgetEdit(
  page: Page,
  budgetName: string,
): Promise<Locator> {
  await page.goto('/tracker/budgets');
  await waitForAppReady(page);
  const grid = page.getByTestId('budgets-data-grid');
  await expect(grid).toBeVisible();
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, budgetName);
  await clickGridRow(row);
  const edit = page.getByRole('button', { name: 'Edit Budget', exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  return modal;
}

test.describe('Budgets and sharing documentation screenshots', () => {
  test('captures the budgets list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    await expect(grid.getByText('Family Budget')).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'budgets-list');
  });

  test('captures the Create Budget dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Create Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    await modal
      .locator('ion-input[placeholder="Enter budget name"] input')
      .fill('Beach House');
    await captureDocShot(page, modal, 'budgets-create-dialog');
  });

  test('captures shared budget collaborators', async ({ authedPage }) => {
    const page = authedPage as Page;
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('Documentation capture needs a viewport');
    await page.setViewportSize({
      width: viewport.width,
      height: SHARED_BUDGET_CAPTURE_HEIGHT,
    });
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    // Under DOCS_SCREENSHOTS=1 these resolve to the user-presentable
    // fixture identities (sam@example.com / riley@example.com).
    await expect(modal.getByText(STRANGER_USER.EMAIL)).toBeVisible();
    await expect(modal.getByText(BAN_TARGET_USER.EMAIL)).toBeVisible();
    await captureDocShot(page, modal, 'budgets-edit-shared');
    await captureDocShot(page, modal, 'sharing-collaborators');
  });

  test('captures adding a collaborator', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    await modal.getByRole('button', { name: 'Add new share' }).click();
    await modal
      .locator('.add-share-email-input input')
      .fill('alex@example.com');
    await captureDocShot(page, modal, 'sharing-add-collaborator');
  });

  test('captures budget deletion confirmation', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Road Trip 2026');
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Delete Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'budgets-delete-last-owner');
  });

  test('captures the Access Level selector', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Road Trip 2026');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await expect(dialog.getByText('Private', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Shared', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Public', { exact: true })).toBeVisible();
    const publicOption = dialog
      .locator('button')
      .filter({ hasText: /^Public$/ });
    await publicOption.click();
    await expect(publicOption).toHaveAttribute('aria-checked', 'true');
    await captureDocShot(page, dialog, 'public-budgets-access-level');
  });

  test('captures the Make Budget Public confirmation', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Road Trip 2026');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await dialog
      .locator('button')
      .filter({ hasText: /^Public$/ })
      .click();
    await dialog.locator('button').filter({ hasText: /^OK$/ }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText(/Make Budget Public/)).toBeVisible();
    await captureDocShot(page, alert, 'public-budgets-make-public');
  });
});
