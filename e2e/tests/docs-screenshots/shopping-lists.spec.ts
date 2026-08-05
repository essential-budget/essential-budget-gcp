import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';

const listId = 'c1000000-0000-4000-8000-000000000001';
/** The seeded post-shop list. It is ARCHIVED, so the index's Active tab cannot
 * reach it; the capture deep-links to the list URL instead of tapping through. */
const closeoutListId = 'c1000000-0000-4000-8000-000000000004';
const listsUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists`;
const listUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`;
const closeoutUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${closeoutListId}`;

async function openList(page: Page): Promise<void> {
  await page.goto(listUrl);
  await waitForAppReady(page);
  await expect(page.getByText('Whole milk')).toBeVisible();
}

test.describe('Shopping list documentation screenshots', () => {
  // Its own capture of the shared More screen; recipes.spec.ts captures the same
  // screen under its own manifest id, since each doc carries its own image.
  test('captures the budget More screen', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/more`);
    await waitForAppReady(page);
    await expect(page.getByText('Receipts', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Shopping Lists', { exact: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText('Recipes', { exact: true }).first(),
    ).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-more-entry',
    );
  });

  test('captures the receipt close-out banner', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(closeoutUrl);
    await waitForAppReady(page);
    // The seeded close-out: 6 matched items, planned $40.18, paid $42.93.
    await expect(
      page.getByText('Your receipt checked off 6 items'),
    ).toBeVisible();
    await expect(
      page.getByText('You planned about $40.18; the receipt comes to $42.93.'),
    ).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-close-out',
    );
  });

  test('captures the list intelligence cards', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    // Both cards self-gate, so their presence is the assertion: Due to rebuy
    // needs a lapsed cadence and Budget forecast needs a mapped product, and
    // `seedDocScreenshotListInsights` is what supplies each.
    await expect(page.getByText('Due to rebuy')).toBeVisible();
    await expect(page.getByText('Budget forecast')).toBeVisible();
    await expect(page.getByText('Olive oil')).toBeVisible();
    // Scroll the trip plan off the top so the two cards own the frame.
    await page
      .getByText('Due to rebuy')
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(150);
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-insights',
      {
        preserveScroll: true,
      },
    );
  });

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
    // Scroll the trip plan off the top, otherwise this frames the identical
    // viewport as `shopping-lists-trip-plan` and the two images are the same
    // picture. Scrolling to the end also brings Bakery and "Checked off" into
    // the phone frame, which is what this entry is meant to show.
    await page
      .getByText('Checked off', { exact: true })
      .scrollIntoViewIfNeeded();
    await captureDocShot(page, page.locator('body'), 'shopping-lists-aisles', {
      preserveScroll: true,
    });
  });

  test('captures the exact basket total', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openList(page);
    await expect(page.getByText('$42.18')).toBeVisible();
    await expect(page.getByText('3 items not yet priced')).toBeVisible();
    // The bar is pinned in the footer, so an unscrolled frame here would be the
    // same picture as `shopping-lists-trip-plan`. Scrolling the trip plan off
    // the top leaves the bar under ordinary rows, which is what this shows.
    // Align a section divider to the TOP of the frame: landing mid-section
    // leaves the previous aisle's sticky header overlapping the row beneath it,
    // which photographs as a rendering glitch.
    await page
      .getByText('Dairy', { exact: true })
      .evaluate((el) => el.scrollIntoView({ block: 'start' }));
    await page.waitForTimeout(150);
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-basket-total',
      { preserveScroll: true },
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

  test('captures the trip plan and the store-grouped list', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await openList(page);

    // Both plans state a real total from the year-of-receipts fixture.
    const onestop = page.getByRole('button', { name: /One stop/ });
    const split = page.getByRole('button', { name: /stops/ });
    await expect(onestop).toBeVisible();
    await expect(split).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-trip-plan',
    );

    // Choosing the split trip regroups the list under the stores.
    await split.click();
    await expect(split).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText('Value Mart', { exact: true })).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'shopping-lists-store-groups',
      { preserveState: true },
    );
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
