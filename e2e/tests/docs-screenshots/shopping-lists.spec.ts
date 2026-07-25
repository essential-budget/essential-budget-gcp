import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';

const listId = 'c1000000-0000-4000-8000-000000000001';
const listsUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists`;
const listUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`;

async function openList(page: Page): Promise<void> {
  await page.goto(listUrl);
  await waitForAppReady(page);
  await expect(page.getByText('Whole milk')).toBeVisible();
}

test.describe('Shopping list documentation screenshots', () => {
  test('captures the shopping list index', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(listsUrl);
    await waitForAppReady(page);
    await expect(page.getByText('Groceries', { exact: true })).toBeVisible();
    await expect(page.getByText('Costco run', { exact: true })).toBeVisible();
    await expect(page.getByText('Hardware', { exact: true })).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'shopping-lists-index');
  });

  test('captures purchase history autocomplete', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    const input = page.locator('ion-input[aria-label="Add an item"] input');
    await input.fill('a');
    const suggestions = page.locator('.shopping-add-bar__suggestions');
    await expect(suggestions).toBeVisible();
    await expect(suggestions.getByText('Bananas')).toBeVisible();
    await captureDocShot(page, suggestions, 'shopping-lists-autocomplete', {
      preserveState: true,
    });
  });

  test('captures items grouped by aisle', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    await expect(page.getByText('Produce', { exact: true })).toBeVisible();
    await expect(page.getByText('Dairy', { exact: true })).toBeVisible();
    await expect(page.getByText('Bakery', { exact: true })).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'shopping-lists-aisles');
  });

  test('captures the exact basket total', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    await expect(page.getByText('$42.18')).toBeVisible();
    await expect(page.getByText('3 items not yet priced')).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-basket-total',
    );
  });

  test('captures adding items from past receipts', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    await page
      .getByRole('button', { name: 'Add from recipe or receipt' })
      .click();
    const modal = page.locator('ion-modal.show-modal').last();
    await expect(modal.getByText('Add to list', { exact: true })).toBeVisible();
    await modal.locator('ion-segment-button[value="receipts"]').click();
    // The year-of-receipts fixture lists many Neighborhood Market trips;
    // any one of them stages the shot, so take the first.
    const receipt = modal
      .getByRole('checkbox', { name: 'Select Neighborhood Market' })
      .first();
    await expect(receipt).toBeVisible();
    await receipt.click();
    await captureDocShot(page, modal, 'shopping-lists-add-from-receipts');
  });

  test('captures the item assignment dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    await page
      .getByRole('button', {
        name: 'Assign Whole milk to someone',
        exact: true,
      })
      .click();
    const modal = page.locator('ion-modal.show-modal').last();
    await expect(modal.getByText("Who's getting Whole milk?")).toBeVisible();
    await expect(modal.getByText('Me', { exact: true })).toBeVisible();
    await captureDocShot(page, modal, 'shopping-lists-assign-member');
  });
});
