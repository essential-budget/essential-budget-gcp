/**
 * Mutation pipeline smoke test
 *
 * One fast end-to-end round trip through the REAL mutation pipeline:
 * create (POST), rename (PUT), and delete (DELETE) an account through the
 * UI, asserting each network call succeeds, not just that the optimistic
 * UI updated.
 *
 * Why this exists: PR #470 shipped a bug where ApiClient never executed
 * any non-idempotent request (maxRetries 0 meant zero attempts), so every
 * mutation in the app failed with the optimistic UI briefly masking it.
 * Unit tests missed it because they mock the retry wrapper; the e2e suite
 * was broken at the time. This spec is the cheap gate that catches that
 * entire class of regression.
 *
 * Run via `bun run test:e2e:smoke` (resets DB, boots stack, ~1 min) before
 * merging any PR touching apps/mobile mutation paths or packages/sse-client.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  clickGridRow,
  clickSaveAndWaitForResponse,
  performDeleteAndWaitForRefetch,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.describe('Mutation pipeline smoke', () => {
  test('create, rename, and delete an account through the real pipeline', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    const accountsGrid = authedPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(accountsGrid);

    // --- CREATE (POST) ---
    const accountName = `Smoke Account ${Date.now()}`;
    await authedPage.getByRole('button', { name: 'Add Account' }).click();

    const createModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(createModal);

    const nameInput = createModal.locator(
      'ion-input[placeholder="Enter account name"] input',
    );
    await nameInput.fill(accountName);
    await expect(nameInput).toHaveValue(accountName);

    // Balance is required before Save enables
    const balanceInput = createModal
      .locator('ion-input input[placeholder*="$"]')
      .first();
    await balanceInput.click();
    await balanceInput.fill('1000');

    // Asserts the POST fired AND returned 2xx (not just optimistic UI)
    await clickSaveAndWaitForResponse(authedPage, createModal, 'account');
    await expect(createModal).not.toBeVisible({ timeout: 10000 });

    const createdRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: accountName })
      .first();
    await expect(createdRow).toBeVisible({ timeout: 10000 });

    // --- RENAME (PUT) ---
    const renamedName = `${accountName} Renamed`;
    await clickGridRow(createdRow);

    const editButton = authedPage.getByRole('button', {
      name: 'Edit Account',
      exact: true,
    });
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    const editModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(editModal);

    const editNameInput = editModal.locator(
      'ion-input[placeholder="Enter account name"] input',
    );
    await editNameInput.clear();
    await editNameInput.fill(renamedName);
    await expect(editNameInput).toHaveValue(renamedName);

    await clickSaveAndWaitForResponse(authedPage, editModal, 'account');
    await expect(editModal).not.toBeVisible({ timeout: 10000 });

    const renamedRow = accountsGrid
      .locator('.ag-row')
      .filter({ hasText: renamedName })
      .first();
    await expect(renamedRow).toBeVisible({ timeout: 10000 });

    // --- DELETE (DELETE) ---
    await clickGridRow(renamedRow);

    const deleteButton = authedPage.getByRole('button', {
      name: 'Delete Account',
      exact: true,
    });
    await expect(deleteButton).toBeEnabled({ timeout: 5000 });
    await deleteButton.click();

    const confirmDialog = authedPage
      .locator('ion-modal')
      .filter({ hasText: 'Delete Account' });
    await expect(confirmDialog).toBeVisible({ timeout: 5000 });

    // The danger button is labeled like the dialog title
    const confirmButton = confirmDialog.getByRole('button', {
      name: 'Delete Account',
    });

    // Asserts the DELETE fired AND returned 2xx
    await performDeleteAndWaitForRefetch(
      authedPage,
      async () => {
        await confirmButton.click();
      },
      'account',
      15000,
    );

    await expect(
      accountsGrid.locator('.ag-row').filter({ hasText: renamedName }),
    ).not.toBeVisible({ timeout: 15000 });
  });
});
