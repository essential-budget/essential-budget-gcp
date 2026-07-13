import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const recipesUrl = `/tracker/budget/${TEST_BUDGET_ID}/recipes`;

async function openRecipes(page: Page): Promise<void> {
  await page.goto(recipesUrl);
  await waitForAppReady(page);
  await expect(page.getByText('Weeknight pasta')).toBeVisible();
}

test.describe.configure({ mode: 'serial' });

test.describe('Recipe documentation screenshots', () => {
  test('captures the recipe list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await expect(page.getByText('Chili', { exact: true })).toBeVisible();
    await expect(page.getByText('Banana bread', { exact: true })).toBeVisible();
    await expect(page.getByText('4 ingredients')).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'recipes-list');
  });

  test('captures the filled New Recipe form', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'New recipe' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal
      .getByRole('textbox', { name: 'Recipe title' })
      .fill('Weeknight pasta');
    await modal.getByRole('spinbutton', { name: 'Servings' }).fill('4');
    await modal
      .getByRole('textbox', { name: 'Ingredient 1' })
      .fill('1 lb spaghetti');
    await modal.getByRole('button', { name: 'Add ingredient' }).click();
    await modal
      .getByRole('textbox', { name: 'Ingredient 2' })
      .fill('2 cups marinara');
    await modal.getByRole('button', { name: 'Add ingredient' }).click();
    const third = modal
      .getByRole('textbox', { name: 'Ingredient 3' })
      .filter({ visible: true });
    await third.fill('1 lb ground beef');
    await expect(third).toHaveValue('1 lb ground beef');
    await captureDocShot(page, modal, 'recipes-new-form');
  });

  test('captures the recipe cost bar', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'Open Weeknight pasta' }).click();
    const cost = page.getByText('Cost to make').locator('..');
    await expect(page.getByText('$14.62')).toBeVisible();
    await expect(page.getByText('$3.66 per serving')).toBeVisible();
    await expect(
      page.getByText('2 not yet priced, 1 approximate'),
    ).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'recipes-cost-bar');
  });

  test('captures the Import from a link dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page
      .getByRole('button', { name: 'Import from a link' })
      .first()
      .click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    const url = modal.getByRole('textbox', { name: 'Recipe URL' });
    await url.fill('https://example.com/recipe');
    await captureDocShot(page, url, 'recipes-import-url');
  });

  test('captures the Scan a recipe dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'Scan a recipe' }).first().click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Take Photo')).toBeVisible();
    await expect(modal.getByText('Choose from Library')).toBeVisible();
    await expect(modal.getByText('Upload File or PDF')).toBeVisible();
    await captureDocShot(page, modal, 'recipes-scan-sheet');
  });
});
