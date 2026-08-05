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
  // The More screen is the entry point both recipes.md and shopping-lists.md
  // describe, so each page carries its own capture of it (one manifest id per
  // doc). It is a plain three-row list: Receipts, Shopping Lists, Recipes.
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
    await captureDocShot(page, page.locator('body'), 'recipes-more-entry');
  });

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
    // Amounts on the line, the way a cook writes them: the server parses each
    // line into product + amount + unit, which is what lets the recipe cost a
    // portion rather than a whole package.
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
    // Filling the last line scrolls the modal, leaving Title and Servings above
    // the phone frame; scroll back so the shot shows the form from its top.
    await modal
      .getByRole('textbox', { name: 'Recipe title' })
      .scrollIntoViewIfNeeded();
    await captureDocShot(page, modal, 'recipes-new-form', {
      preserveScroll: true,
    });
  });

  test('captures the recipe cost bar', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'Open Weeknight pasta' }).click();
    const cost = page.getByText('Cost to make').locator('..');
    // Spaghetti prices exactly (1 lb against a per-pound price, $5.62). The
    // "1 cup ground beef" line is cross-dimension and bridges by density
    // (~225 g = ~0.496 lb of a $9.00/lb price, $4.46), so it costs the cup
    // rather than the whole pound but stays labelled approximate. Marinara and
    // the onion are never bought, so they stay unpriced.
    await expect(page.getByText('$10.08')).toBeVisible();
    await expect(page.getByText('$2.52 per serving')).toBeVisible();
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

  test('captures the recipe photo gallery', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'Open Weeknight pasta' }).click();
    // The seed puts three photos on this recipe, the first of them primary, so
    // the deck shows the badge, the arrows, the dots and an "N / 3" counter.
    await expect(page.getByTestId('recipe-photo-carousel')).toBeVisible();
    await expect(page.getByTestId('recipe-photo-counter')).toHaveText('1 / 3');
    await expect(page.getByText('Primary')).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'recipes-gallery');
  });

  test('captures the Add Photos sheet', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openRecipes(page);
    await page.getByRole('button', { name: 'Open Weeknight pasta' }).click();
    await page.getByTestId('recipe-add-photo').click();
    // Two different elements by layout: the phone gets an IonActionSheet
    // drawer, the desktop a dialog with the drag-and-drop area. Match either,
    // so one test captures both projects.
    const sheet = page.locator('ion-action-sheet, ion-modal.show-modal').last();
    await expect(sheet).toBeVisible();
    await expect(sheet.getByText('Take Photo')).toBeVisible();
    // The phone drawer lists "Upload Photos" as a row. The desktop dialog drops
    // it: its drop zone IS the browse action, so a row would duplicate it.
    const dropzone = page.getByTestId('recipe-photo-dropzone');
    if ((await dropzone.count()) > 0) {
      await expect(dropzone.getByText('Drag photos here')).toBeVisible();
    } else {
      await expect(sheet.getByText('Upload Photos')).toBeVisible();
    }
    await captureDocShot(page, sheet, 'recipes-add-photos-sheet');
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
