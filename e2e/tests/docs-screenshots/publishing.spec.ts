import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { BAN_TARGET_USER, TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

// Keep in sync with seed-doc-screenshot-data.ts.
const PASTA_RECIPE_ID = 'b1000000-0000-4000-8000-000000000001';
const GROCERIES_LIST_ID = 'c1000000-0000-4000-8000-000000000001';

const recipeUrl = `/tracker/budget/${TEST_BUDGET_ID}/recipes/${PASTA_RECIPE_ID}`;
const listUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${GROCERIES_LIST_ID}`;

// Publishing is stateful left to right (the recipe must be published before
// its public page, the Published tab, and the import dialogs exist), so the
// whole file is one serial chain sharing the slug the publish step minted.
test.describe('Publishing documentation screenshots', () => {
  test.describe.configure({ mode: 'serial' });

  let slug = '';

  test('captures the publish dialog states and publishes the recipe', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(recipeUrl);
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Publish recipe' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText(/We copy the items only, never your prices/),
    ).toBeVisible();
    await captureDocShot(page, modal, 'publishing-recipe-dialog');

    await modal
      .locator('ion-toggle')
      .filter({ hasText: 'Show a rough total on the public copy' })
      .click();
    const totalInput = modal.locator(
      'input[aria-label="Rough total"]:not(.cloned-input)',
    );
    await totalInput.pressSequentially('24');
    await expect(modal.getByText(/Viewers will see about/)).toBeVisible();
    await totalInput.blur();
    await captureDocShot(page, modal, 'publishing-rough-total');

    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal.getByText(/Your recipe is live/)).toBeVisible();
    const linkInput = modal.locator('input[aria-label="Public link"]');
    const url = await linkInput.inputValue();
    slug = url.split('/published/')[1] ?? '';
    expect(slug.length).toBeGreaterThan(0);
    await captureDocShot(page, modal, 'publishing-result');
    await modal.getByRole('button', { name: 'Close' }).click();
  });

  test('publishes the list and captures the Published tab', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(listUrl);
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Publish list' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal.getByRole('button', { name: 'Save' }).click();
    await expect(modal.getByText(/Your list is live/)).toBeVisible();
    await modal.getByRole('button', { name: 'Close' }).click();

    await page.goto('/profiles/family-demo/lists');
    await waitForAppReady(page);
    await expect(page.getByText('Weeknight pasta')).toBeVisible();
    await expect(page.getByText('Groceries')).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'publishing-list');
  });

  test('captures the public recipe page and the dead-link state', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(`/published/${slug}`);
    await waitForAppReady(page);
    await expect(page.getByText('Shared recipe')).toBeVisible();
    await expect(page.getByText('Serves 4')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Add to my budget' }),
    ).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(
      page,
      page.locator('body'),
      'publishing-public-recipe',
    );

    await page.goto('/published/never-published-000000');
    await expect(page.getByText('Not available')).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'publishing-not-available',
    );
  });

  test('captures the import dialog as a viewer with editable budgets', async ({
    strangerPage,
  }) => {
    const page = strangerPage as Page;
    await page.goto(`/published/${slug}`);
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add to my budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText(/We copy the items only/)).toBeVisible();
    await expect(modal.getByText('Weekend Projects')).toBeVisible();
    await captureDocShot(page, modal, 'publishing-add-recipe');
    await modal.getByRole('button', { name: 'Close' }).click();
  });

  test('captures the import dialog with no editable budget', async ({
    authenticateAs,
  }) => {
    // riley only has View Only access to Family Budget, so no import target.
    const { page } = await authenticateAs(
      BAN_TARGET_USER.EMAIL,
      BAN_TARGET_USER.PASSWORD,
      BAN_TARGET_USER.DISPLAY_NAME,
    );
    await page.goto(`/published/${slug}`);
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Add to my budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText(/You need a budget you can edit/),
    ).toBeVisible();
    await captureDocShot(page, modal, 'publishing-no-budget');
    await modal.getByRole('button', { name: 'Close' }).click();
  });
});
