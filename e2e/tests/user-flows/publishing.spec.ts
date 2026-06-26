/**
 * Publishing end to end (shopping-list + recipes plan, Phase 6 / slices 6.1c.1 +
 * 6.1c.2; Section 14 - publish + import round trip).
 *
 * OWNER side (6.1c.1): seed a list via the API, open its detail, publish via the
 * PublishSheet (asserting POST .../publish returns 2xx and the public link
 * appears), then open the Published surface (it lists the artifact), and unpublish
 * it (asserting the DELETE call and that the row disappears).
 *
 * CONSUMER side (6.1c.2): publish a list, open its PUBLIC page at /published/:slug
 * (reading the unauthenticated GET /api/published/:slug), see its items, then
 * "Add to my budget" -> pick a budget -> import (asserting POST .../import 2xx) and
 * land on the freshly-cloned list's detail.
 *
 * Selectors target the ACCESSIBLE role + name (`getByRole`), not `ion-*[aria-label]`
 * CSS, because Ionic renders the labelled control inside the web component's
 * shadow DOM (see recipes.spec.ts). Publishing is free (D7), so no premium gate.
 */

import { test, expect, type Page } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.describe('Publishing', () => {
  test('publish a list, see it in Published, then unpublish it', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const stamp = Date.now();
    const listName = `Publish List ${stamp}`;

    // Seed a list (with one item) directly so the test focuses on publishing.
    const client = await createApiClient();
    const listRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
      { data: { nm: listName } },
    );
    const listId = ((await listRes.json()) as { id: string }).id;
    const itemRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items`,
      { data: { nm: 'publish-milk' } },
    );
    expect(itemRes.ok()).toBe(true);

    // --- OPEN the list detail and PUBLISH ---
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`,
    );
    await waitForAppReady(page);

    await page.getByRole('button', { name: 'Publish list' }).click();
    const sheet = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(sheet);

    const publishResp = page.waitForResponse(
      (r) =>
        /\/shopping-lists\/[\w-]+\/publish$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'POST' &&
        r.ok(),
    );
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await publishResp;

    // The result step shows the public link (the sheet stays open).
    await expect(
      sheet.getByRole('textbox', { name: 'Public link' }),
    ).toBeVisible({ timeout: 10000 });
    const link = await sheet
      .getByRole('textbox', { name: 'Public link' })
      .inputValue();
    expect(link).toContain('/published/');

    // --- The owner's published-management surface lives on their profile's
    // "Published" (lists) tab (MyPublishedList, reading the owner-scoped
    // /api/published-by-me), not a budget-scoped route. It requires a profile
    // username, so ensure one, then open the lists tab via the own-profile
    // redirect. Reading the username from the redirect (rather than hardcoding
    // it) keeps this robust if a parallel spec rewrites this shared user's
    // handle; the surface is owner-scoped, so any of our handles shows it. ---
    await client.api.put('/api/users/username', {
      data: { username: 'e2e-publisher' },
    });
    await page.goto('/user/profile');
    await page.waitForURL(/\/profiles\/[^/]+$/, { timeout: 15000 });
    await page.goto(`${new URL(page.url()).pathname}/lists`);
    await waitForAppReady(page);
    await expect(page.getByText(listName)).toBeVisible({ timeout: 10000 });

    // --- UNPUBLISH it (the slide action) ---
    // Open the sliding row's options, then click Unpublish (the repo convention
    // for an IonItemSliding row action; the option is off-screen until opened).
    const sliding = page
      .locator('ion-item-sliding')
      .filter({ hasText: listName })
      .first();
    await sliding.evaluate(async (el) => {
      await (el as unknown as { open: (s: string) => Promise<void> }).open(
        'end',
      );
    });
    await page.waitForTimeout(400); // let the options slide in
    const unpublishResp = page.waitForResponse(
      (r) =>
        /\/published-by-me\/[\w-]+$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'DELETE' &&
        r.ok(),
    );
    await sliding
      .locator('ion-item-option')
      .filter({ hasText: 'Unpublish' })
      .click();
    await unpublishResp;
    await expect(page.getByText(listName)).not.toBeVisible({ timeout: 10000 });

    await client.dispose();
  });

  test('open a published list public page and import it into a budget', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const stamp = Date.now();
    const listName = `Shared List ${stamp}`;

    // Seed + publish a list directly so the test focuses on the consumer flow.
    const client = await createApiClient();
    const listRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
      { data: { nm: listName } },
    );
    const listId = ((await listRes.json()) as { id: string }).id;
    await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items`,
      { data: { nm: 'shared-bread' } },
    );
    const pubRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/publish`,
      { data: {} },
    );
    expect(pubRes.ok()).toBe(true);
    const slug = ((await pubRes.json()) as { slug: string }).slug;

    // --- OPEN the PUBLIC page (reads GET /api/published/:slug) ---
    const publicReadResp = page.waitForResponse(
      (r) =>
        new URL(r.url()).pathname === `/api/published/${slug}` &&
        r.request().method() === 'GET' &&
        r.ok(),
    );
    await page.goto(`/published/${slug}`);
    await waitForAppReady(page);
    await publicReadResp;

    // The snapshot renders: title + the item (items only, no prices, D8).
    await expect(page.getByText(listName)).toBeVisible({ timeout: 10000 });
    await expect(page.getByText('shared-bread')).toBeVisible();

    // --- ADD to my budget -> pick a budget -> import ---
    await page.getByRole('button', { name: 'Add to my budget' }).click();
    const sheet = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(sheet);

    const importResp = page.waitForResponse(
      (r) =>
        /\/budgets\/[\w-]+\/import$/.test(new URL(r.url()).pathname) &&
        r.request().method() === 'POST' &&
        r.ok(),
    );
    await sheet.getByRole('button', { name: 'Save', exact: true }).click();
    await importResp;

    // Lands on the freshly-cloned list's detail (a new list id under shopping-lists).
    await page.waitForURL(
      new RegExp(`/tracker/budget/[\\w-]+/shopping-lists/[\\w-]+$`),
      { timeout: 10000 },
    );
    // The cloned list shows the same item, priced locally afterward (D8).
    await expect(page.getByText('shared-bread')).toBeVisible({
      timeout: 10000,
    });

    await client.dispose();
  });
});
