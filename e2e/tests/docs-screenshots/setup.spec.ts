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

  test('captures the New Account dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('accounts'));
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .locator('ion-input[placeholder="Enter account name"] input')
      .fill('Chase Checking');
    await modal.locator('ion-input input[placeholder*="$"]').fill('2847.13');
    await expect(modal.getByText(/already exists/)).toHaveCount(0);
    await captureDocShot(page, modal, 'getting-started-new-account');
  });

  test('captures the Accounts list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('accounts'));
    await waitForAppReady(page);
    const grid = page.getByTestId('accounts-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    await expect(
      grid.locator('.ag-row').filter({ hasText: 'Checking' }).first(),
    ).toBeVisible();
    // Park the pointer: a hovered grid row reads as a selected row.
    await page.mouse.move(2, 2);
    await captureDocShot(page, grid, 'accounts-list-add');
  });

  test('captures the New Account dialog for the accounts page', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('accounts'));
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add Account' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .locator('ion-input[placeholder="Enter account name"] input')
      .fill('Ally Savings');
    await modal.locator('ion-input input[placeholder*="$"]').fill('5200.00');
    await expect(modal.getByText(/already exists/)).toHaveCount(0);
    await captureDocShot(page, modal, 'accounts-new-dialog');
  });

  test('captures the Add Flow dialog for the setup walkthrough', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add Flow' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .locator('ion-input[placeholder="Enter flow name"] input')
      .fill('Monthly Rent');
    await selectFromSelectionModal(page, 'Select category', /Housing/i, modal);
    await selectFromSelectionModal(page, 'Select account', /Checking/i, modal);
    await expect(modal.getByText(/already exists/)).toHaveCount(0);
    await captureDocShot(page, modal, 'getting-started-add-flow');
  });

  test('captures the Categories tree', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('categories'));
    await waitForAppReady(page);
    const tree = page.locator('.tree-container');
    await expect(tree).toBeVisible();
    await expect(tree.getByText('Groceries', { exact: true })).toBeVisible();
    // Park the pointer: a hovered tree row reads as a selected row.
    await page.mouse.move(2, 2);
    await captureDocShot(page, tree, 'categories-list');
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

  test('captures the Flows list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    const grid = page.getByTestId('items-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    await expect(
      grid.locator('.ag-row').filter({ hasText: 'Groceries' }),
    ).toBeVisible();
    // Park the pointer: a hovered grid row reads as a selected row.
    await page.mouse.move(2, 2);
    await captureDocShot(page, grid, 'flows-list');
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

  test('captures the Delete Schedule dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(setupUrl('items'));
    await waitForAppReady(page);
    await selectGridRow(page, 'items-data-grid', 'Rent');
    await page.getByRole('button', { name: 'Edit Flow' }).click();
    const flowModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(flowModal);
    // Rent's schedule carries resolved events, so the delete confirms first.
    // Target the icon button by aria-label: the accordion header's own
    // accessible name ends with "Delete schedule" too, and a role+name lookup
    // matches both.
    await flowModal.locator('button[aria-label="Delete schedule"]').click();
    const dialog = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(dialog);
    await expect(
      dialog
        .locator('.eb-toolbar-title')
        .filter({ hasText: /^Delete Schedule$/ }),
    ).toBeVisible();
    await captureDocShot(page, dialog, 'flows-delete-schedule');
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
