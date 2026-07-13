import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  selectFromSelectionModal,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const setupUrl = (section: 'accounts' | 'categories' | 'items') =>
  `/tracker/budget/${TEST_BUDGET_ID}/setup/${section}`;

async function selectGridRow(
  page: Page,
  gridTestId: string,
  rowText: string,
): Promise<Locator> {
  const grid = page.getByTestId(gridTestId);
  await expect(grid).toBeVisible();
  await waitForGridToLoad(grid);
  const row = grid.locator('.ag-row').filter({ hasText: rowText }).first();
  await expect(row).toBeVisible();
  await clickGridRow(row);
  return row;
}

test.describe('Setup documentation screenshots', () => {
  test('captures account balance editing', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('accounts'));
    await waitForAppReady(page);
    await selectGridRow(page, 'accounts-data-grid', 'Checking');
    await page.getByRole('button', { name: 'Edit Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const balance = modal.locator('ion-input input[placeholder*="$"]');
    await balance.fill('2847.13');
    await captureDocShot(page, balance, 'accounts-balance-edit');
  });

  test('captures account deletion impact', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('accounts'));
    await waitForAppReady(page);
    await selectGridRow(page, 'accounts-data-grid', 'Checking');
    await page.getByRole('button', { name: 'Delete Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal
        .locator('.eb-toolbar-title')
        .filter({ hasText: /^Delete Account$/ }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'accounts-delete-confirmation');
  });

  test('captures the New Category dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('categories'));
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add Category' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .locator('ion-input[placeholder="Enter category name"] input')
      .fill('Pets');
    await captureDocShot(page, modal, 'categories-new-dialog');
  });

  test('captures deleting an in-use category', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('categories'));
    await waitForAppReady(page);
    const category = page
      .locator('.tree-container li, .tree-container [class*="tree-item"]')
      .filter({ hasText: 'Groceries' })
      .first();
    await expect(category).toBeVisible();
    await category.click();
    const deleteButton = page
      .getByTestId('delete-category')
      .filter({ visible: true })
      .first();
    await expect(deleteButton).toBeEnabled();
    await deleteButton.click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'categories-delete-in-use');
  });

  test('captures the Add Flow dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add Flow' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .locator('ion-input[placeholder="Enter flow name"] input')
      .fill('Apartment Rent');
    await selectFromSelectionModal(page, 'Select category', /Housing/i, modal);
    await selectFromSelectionModal(page, 'Select account', /Checking/i, modal);
    await expect(
      modal
        .locator('.selection-trigger')
        .filter({ hasText: 'Housing' })
        .locator('svg.lucide')
        .first(),
    ).toBeVisible();
    await expect(
      modal
        .locator('.selection-trigger')
        .filter({ hasText: 'Checking' })
        .locator('svg.lucide')
        .first(),
    ).toBeVisible();
    await expect(modal.getByText(/already exists/)).toHaveCount(0);
    await captureDocShot(page, modal, 'flows-add-dialog');
  });

  test('captures a recurring Flow schedule', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    await selectGridRow(page, 'items-data-grid', 'Rent');
    await page.getByRole('button', { name: 'Edit Flow' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const schedule = modal.locator('.schedule-header');
    await expect(schedule).toBeVisible();
    await schedule.click();
    const recurring = modal.locator('ion-segment-button[value="every"]');
    await expect(recurring).toHaveClass(/segment-button-checked/);
    const frequency = modal
      .locator('ion-item')
      .filter({ hasText: 'Frequency' })
      .last();
    await expect(frequency).toBeVisible();
    await expect(modal.getByText(/Start date must match/)).toHaveCount(0);
    await captureDocShot(page, frequency, 'flows-recurring-schedule');
  });

  test('captures the Delete Flow dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    await selectGridRow(page, 'items-data-grid', 'Groceries');
    await page.getByRole('button', { name: 'Delete Flow' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.locator('.eb-toolbar-title').filter({ hasText: /^Delete Flow$/ }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'flows-delete-dialog');
  });
});
