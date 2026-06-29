/**
 * Recipes end to end (shopping-list + recipes plan, Phase 4; Section 14).
 *
 * Three specs over the REAL stack:
 *   1. The recipe lifecycle through the UI: create a recipe with an ingredient,
 *      open it, edit it (add an ingredient + rename), and delete it - asserting
 *      each network call returns 2xx (not just the optimistic UI).
 *   2. Free URL import (D10): the paste-a-link sheet -> POST /recipes/import-url
 *      -> the backend SSRF guard; a blocked URL returns a 4xx and the sheet
 *      stays open (deterministic, no external network).
 *   3. Drag-and-drop add-to-list (D16): the AddToListSheet materializes a recipe
 *      onto a list (POST add-recipes), and the merged ingredient appears.
 *   4. Premium AI scan entry (Phase 8): "Scan a recipe" opens the capture action
 *      sheet (camera / library / PDF). The e2e user is premium (the dev-bypass
 *      flag), so this exercises the premium path's UI WITHOUT firing a real
 *      Gemini call - the actual model parse + gating is covered by the 8.1a
 *      backend route / integration tests and the mobile service / hook unit tests.
 *
 * Selectors target the ACCESSIBLE role + name (`getByRole`), not `ion-*[aria-label]`
 * CSS: Ionic renders the labelled control inside the web component's shadow DOM, so
 * a `ion-input[aria-label="X"] input` / `ion-button[aria-label="X"]` CSS selector
 * does not match, while the a11y role+name does (and is what a screen-reader user
 * sees). Recipes are free (D4), so no premium gate is exercised here.
 */

import { test, expect, type Page } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const recipesUrl = `/tracker/budget/${TEST_BUDGET_ID}/recipes`;

test.describe('Recipes', () => {
  test('create, open, edit, and delete a recipe through the UI', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(recipesUrl);
    await waitForAppReady(page);

    // --- CREATE RECIPE (POST recipes, then PUT ingredients) ---
    const title = `E2E Recipe ${Date.now()}`;
    await page.getByRole('button', { name: 'New recipe' }).click();

    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal.getByRole('textbox', { name: 'Recipe title' }).fill(title);
    await modal
      .getByRole('textbox', { name: 'Ingredient 1' })
      .fill('2 cups flour');

    const createResp = page.waitForResponse(
      (r) =>
        /\/recipes$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'POST' &&
        r.ok(),
    );
    const ingResp = page.waitForResponse(
      (r) =>
        r.url().includes('/ingredients') &&
        r.request().method() === 'PUT' &&
        r.ok(),
    );
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await createResp;
    await ingResp;
    await expect(modal).not.toBeVisible({ timeout: 10000 });
    await expect(page.getByText(title)).toBeVisible({ timeout: 10000 });

    // --- OPEN RECIPE ---
    // Rows open via the explicit chevron button (the row body is reserved for
    // the swipe-to-manage gesture), not a row-body tap.
    await page
      .locator('ion-item')
      .filter({ hasText: title })
      .first()
      .getByRole('button', { name: `Open ${title}` })
      .click();
    await expect(page.getByRole('button', { name: 'Edit recipe' })).toBeVisible(
      { timeout: 10000 },
    );
    await expect(page.getByText('flour')).toBeVisible({ timeout: 10000 });

    // --- EDIT RECIPE (rename + add an ingredient: PUT recipe + PUT ingredients) ---
    await page.getByRole('button', { name: 'Edit recipe' }).click();
    const editModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(editModal);
    const newTitle = `${title} edited`;
    await editModal
      .getByRole('textbox', { name: 'Recipe title' })
      .fill(newTitle);
    await editModal.getByRole('button', { name: 'Add ingredient' }).click();
    await editModal
      .getByRole('textbox', { name: 'Ingredient 2' })
      .fill('3 eggs');

    const updateResp = page.waitForResponse(
      (r) =>
        /\/recipes\/[\w-]+$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'PUT' &&
        r.ok(),
    );
    await editModal.getByRole('button', { name: 'Save', exact: true }).click();
    await updateResp;
    await expect(editModal).not.toBeVisible({ timeout: 10000 });
    await expect(page.getByText('eggs')).toBeVisible({ timeout: 10000 });

    // --- DELETE RECIPE (DELETE) ---
    await page.getByRole('button', { name: 'Delete recipe' }).first().click();
    const confirm = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(confirm);
    const delResp = page.waitForResponse(
      (r) =>
        /\/recipes\/[\w-]+$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'DELETE' &&
        r.ok(),
    );
    // The confirm dialog's button is labelled like its title (CLAUDE.md).
    await confirm.getByRole('button', { name: 'Delete recipe' }).click();
    await delResp;
    // Back on the recipes list, the recipe is gone.
    await expect(page.getByText(newTitle)).not.toBeVisible({ timeout: 10000 });
  });

  test('import from a link reaches the API and keeps the sheet open on a bad URL', async ({
    authedPage,
  }) => {
    // Exercises the full free URL-import path (D10) end to end: the paste-a-link
    // sheet -> POST /recipes/import-url -> the backend's SSRF guard. A real
    // external fetch would be flaky, so we use a syntactically-valid URL the
    // client accepts but the server's host block-list rejects (a 4xx). The
    // observable contract: the request is made and the sheet STAYS OPEN for a
    // retry (the modal does not close on failure). No external network needed.
    const page = authedPage as Page;
    await page.goto(recipesUrl);
    await waitForAppReady(page);

    await page
      .getByRole('button', { name: 'Import from a link' })
      .first()
      .click();
    const sheet = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(sheet);

    // A loopback URL is a valid URL (passes the shared schema) but is blocked by
    // the server SSRF guard -> a deterministic 4xx, no real outbound fetch.
    await sheet
      .getByRole('textbox', { name: 'Recipe URL' })
      .fill('http://localhost:1/recipe');

    const importResp = page.waitForResponse(
      (r) =>
        r.url().includes('/recipes/import-url') &&
        r.request().method() === 'POST',
    );
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    const resp = await importResp;
    expect(resp.ok()).toBe(false); // blocked URL -> 4xx
    // The sheet stays open so the user can fix the link and retry.
    await expect(sheet).toBeVisible();
  });

  test('add a recipe onto a list via the add-source sheet (D16)', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const stamp = Date.now();

    // Seed a recipe (with an ingredient) + a target list directly via the API,
    // so the test focuses on the new drag-and-drop sheet, not re-testing create.
    const client = await createApiClient();
    const recipeRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/recipes`,
      { data: { title: `Drop Recipe ${stamp}` } },
    );
    const recipeId = ((await recipeRes.json()) as { id: string }).id;
    const ingRes = await client.api.put(
      `/api/budgets/${TEST_BUDGET_ID}/recipes/${recipeId}/ingredients`,
      { data: { ingredients: [{ nm: 'drop-flour', raw: '2 cups flour' }] } },
    );
    expect(ingRes.ok()).toBe(true);
    const listRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
      { data: { nm: `Drop List ${stamp}` } },
    );
    const listId = ((await listRes.json()) as { id: string }).id;

    // Open the list detail and launch the add-source sheet.
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`,
    );
    await waitForAppReady(page);
    await page
      .getByRole('button', { name: 'Add from recipe or receipt' })
      .click();

    const sheet = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(sheet);
    // The unified surface offers BOTH sources (D16). Ionic segment buttons are
    // exposed as tabs, not buttons.
    await expect(sheet.getByRole('tab', { name: 'Past receipts' })).toBeVisible(
      { timeout: 10000 },
    );

    // Select the recipe and materialize it onto the list (POST add-recipes).
    await sheet
      .getByRole('checkbox', { name: `Select Drop Recipe ${stamp}` })
      .click();
    const addResp = page.waitForResponse(
      (r) =>
        r.url().includes('/add-recipes') &&
        r.request().method() === 'POST' &&
        r.ok(),
    );
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await addResp;
    await expect(sheet).not.toBeVisible({ timeout: 10000 });

    // The materialized ingredient now shows on the list, priced in context.
    await expect(page.getByText('drop-flour')).toBeVisible({ timeout: 10000 });

    await client.dispose();
  });

  test('the premium "Scan a recipe" entry opens the capture sheet (no model call)', async ({
    authedPage,
  }) => {
    // The e2e user is premium (the dev-bypass flag), so "Scan a recipe" opens the
    // capture action sheet rather than the upgrade paywall. We assert the capture
    // options appear and STOP there: actually picking a source would fire a real
    // Gemini call, which the unit + 8.1a integration tests cover deterministically.
    const page = authedPage as Page;
    const stamp = Date.now();

    // Seed one recipe so the toolbar (which holds the Scan entry once a recipe
    // exists) is shown; the entry is also in the empty state.
    const client = await createApiClient();
    const seeded = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/recipes`,
      { data: { title: `Scan Seed ${stamp}` } },
    );
    expect(seeded.ok()).toBe(true);

    await page.goto(recipesUrl);
    await waitForAppReady(page);
    await expect(page.getByText(`Scan Seed ${stamp}`)).toBeVisible({
      timeout: 10000,
    });

    await page.getByRole('button', { name: 'Scan a recipe' }).first().click();

    // The capture action sheet offers the three sources. Ionic renders the action
    // sheet buttons with their text; assert the photo option is present.
    await expect(page.getByText('Take Photo')).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('Choose from Library')).toBeVisible();
    await expect(page.getByText('Upload File or PDF')).toBeVisible();

    await client.dispose();
  });
});
