/**
 * Shopping lists end to end (shopping-list + recipes plan, Phase 2; Section 14).
 *
 * Two specs over the REAL stack:
 *   1. Lifecycle through the UI: create a list, open it, add an item, check it
 *      off, and delete the list - asserting each network call returns 2xx (not
 *      just the optimistic UI), the same guarantee the mutation smoke gate gives
 *      for accounts.
 *   2. Real-time collaboration: a second client (the API, a stand-in collaborator
 *      on the same budget) adds + checks items while the browser sits on the
 *      detail page; the browser must receive them over SSE, and a repeated
 *      check-off must be idempotent (no error, no clobber) - the D15 collaboration
 *      scenario a single-client test cannot show.
 */

import { test, expect, type Page } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import {
  waitForAppReady,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const listsUrl = `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists`;

test.describe('Shopping lists', () => {
  test('create, add, check off, and delete through the UI', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto(listsUrl);
    await waitForAppReady(page);

    // --- CREATE LIST (POST) ---
    const listName = `E2E List ${Date.now()}`;
    await page.getByRole('button', { name: 'New shopping list' }).click();

    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await modal.locator('ion-input input').first().fill(listName);

    const createResp = page.waitForResponse(
      (r) =>
        r.url().includes('/shopping-lists') &&
        r.request().method() === 'POST' &&
        r.ok(),
    );
    await modal.getByRole('button', { name: 'Save', exact: true }).click();
    await createResp;
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // --- OPEN LIST ---
    // Rows open via the explicit chevron button (the row body is reserved for
    // swipe-to-manage / reorder gestures), not a row-body tap.
    await page
      .locator('ion-item')
      .filter({ hasText: listName })
      .first()
      .getByRole('button', { name: `Open ${listName}` })
      .click();
    await expect(
      page.locator('ion-input[aria-label="Add an item"]'),
    ).toBeVisible({ timeout: 10000 });

    // --- ADD ITEM (POST) ---
    await page
      .locator('ion-input[aria-label="Add an item"] input')
      .fill('e2e-milk');
    const addResp = page.waitForResponse(
      (r) =>
        r.url().includes('/items') && r.request().method() === 'POST' && r.ok(),
    );
    await page.getByRole('button', { name: 'Add item' }).click();
    await addResp;
    await expect(page.getByText('e2e-milk')).toBeVisible({ timeout: 10000 });

    // --- CHECK OFF (PUT) ---
    const checkResp = page.waitForResponse(
      (r) =>
        r.url().includes('/items/') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.locator('ion-checkbox[aria-label="Check off e2e-milk"]').click();
    await checkResp;
    await expect(
      page.locator('ion-checkbox[aria-label="Uncheck e2e-milk"]'),
    ).toBeVisible({ timeout: 10000 });

    // --- DELETE LIST (DELETE) ---
    await page.goBack();
    await expect(
      page.locator('ion-item').filter({ hasText: listName }).first(),
    ).toBeVisible({ timeout: 10000 });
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
    const delResp = page.waitForResponse(
      (r) =>
        r.url().includes('/shopping-lists/') &&
        r.request().method() === 'DELETE' &&
        r.ok(),
    );
    await sliding
      .locator('ion-item-option')
      .filter({ hasText: 'Delete' })
      .click();
    await delResp;
    await expect(
      page.locator('ion-item').filter({ hasText: listName }),
    ).not.toBeVisible({ timeout: 10000 });
  });

  test('assign a list item to a member via the picker (7.1b, D12 model C)', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const stamp = Date.now();
    const listName = `E2E Assign ${stamp}`;
    const itemName = `assign-milk-${stamp}`;

    // Seed a list + one item via the API so the test focuses on the assign UI.
    const client = await createApiClient();
    const listRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
      { data: { nm: listName } },
    );
    const listId = ((await listRes.json()) as { id: string }).id;
    const addRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items`,
      { data: { nm: itemName } },
    );
    expect(addRes.ok()).toBe(true);

    // The roster GET must fire (edit-gated assignable-members endpoint).
    const rosterResp = page.waitForResponse(
      (r) =>
        r.url().includes('/assignable-members') &&
        r.request().method() === 'GET' &&
        r.ok(),
    );
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`,
    );
    await waitForAppReady(page);
    await rosterResp;
    await expect(page.getByText(itemName)).toBeVisible({ timeout: 15000 });

    // Open the assignee picker from the row's "Assign" affordance. Exact match:
    // the item name appears in the checkbox's accessible name too, so a partial
    // match collides (strict-mode).
    const assignAffordance = page.getByRole('button', {
      name: `Assign ${itemName} to someone`,
      exact: true,
    });
    await assignAffordance.click();

    // Claim for self (the owner is always in their own roster) -> PUT with asgn.
    const assignResp = page.waitForResponse(
      (r) =>
        r.url().includes('/items/') && r.request().method() === 'PUT' && r.ok(),
    );
    await page.getByRole('button', { name: 'Me', exact: true }).click();
    const put = await assignResp;
    const sent = put.request().postDataJSON() as { asgn?: string };
    expect(sent.asgn, 'assign PUT carries an assignee pgUserId').toBeTruthy();

    // The row affordance now reflects an assignee (no longer the bare "Assign").
    await expect(assignAffordance).toHaveCount(0, { timeout: 10000 });

    await client.dispose();
  });

  test('a collaborator (API) adds + checks items and the browser sees them over SSE', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const stamp = Date.now();
    const listName = `E2E Collab ${stamp}`;
    const itemA = `collab-a-${stamp}`;
    const itemB = `collab-b-${stamp}`;

    // Second client = a collaborator on the same budget. Seed a list + first item.
    const client = await createApiClient();
    const listRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists`,
      { data: { nm: listName } },
    );
    const listId = ((await listRes.json()) as { id: string }).id;
    const itemRes = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items`,
      { data: { nm: itemA } },
    );
    const itemAId = ((await itemRes.json()) as { id: string }).id;

    // Browser opens the detail page and subscribes to SSE.
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/shopping-lists/${listId}`,
    );
    await waitForAppReady(page);
    await expect(page.getByText(itemA)).toBeVisible({ timeout: 15000 });

    // The collaborator adds a second item -> the browser must receive it.
    const addB = await client.api.post(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items`,
      { data: { nm: itemB } },
    );
    expect(addB.ok()).toBe(true);
    await expect(page.getByText(itemB)).toBeVisible({ timeout: 30000 });

    // The collaborator checks item A -> the browser must reflect it.
    const checkA = await client.api.put(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items/${itemAId}`,
      { data: { chk: true } },
    );
    expect(checkA.ok()).toBe(true);
    await expect(
      page.locator(`ion-checkbox[aria-label="Uncheck ${itemA}"]`),
    ).toBeVisible({ timeout: 30000 });

    // Idempotent concurrent check-off: re-checking is a no-op, not an error or
    // a clobber.
    const recheck = await client.api.put(
      `/api/budgets/${TEST_BUDGET_ID}/shopping-lists/${listId}/items/${itemAId}`,
      { data: { chk: true } },
    );
    expect(recheck.ok(), await recheck.text()).toBe(true);
    await expect(
      page.locator(`ion-checkbox[aria-label="Uncheck ${itemA}"]`),
    ).toBeVisible({ timeout: 10000 });

    await client.dispose();
  });
});
