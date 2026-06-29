/**
 * Budget sharing and permissions E2E tests (overhaul plan Phase C item 3).
 *
 * Uses the dedicated seeded Sharing Budget so that mutating shares never
 * collides with the authorization spec's assertions about Test Budget.
 * Tests run serially: they walk one budget through invite, accept,
 * permission change, revocation, decline, and public visibility.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { SHARING_BUDGET_ID, STRANGER_USER } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import {
  clickGridRow,
  clickIonSelectAndWaitForDialog,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';
import type { Locator, Page } from '@playwright/test';

test.describe.configure({ mode: 'serial' });

/** Open the Sharing Budget's edit modal from the budgets list. */
async function openSharingBudgetEditModal(page: Page): Promise<Locator> {
  await page.goto('/tracker/budgets');
  const budgetsGrid = page.locator('[data-testid="budgets-data-grid"]');
  await expect(budgetsGrid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(budgetsGrid);
  const row = await scrollGridUntilRowVisible(budgetsGrid, 'Sharing Budget');
  await clickGridRow(row);
  const editButton = page.getByRole('button', {
    name: 'Edit Budget',
    exact: true,
  });
  await expect(editButton).toBeEnabled({ timeout: 5000 });
  await editButton.click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  return modal;
}

/** Pick an option in an ion-select alert, verifying the checked state. */
async function pickAlertOption(
  page: Page,
  select: Locator,
  optionText: string | RegExp,
): Promise<void> {
  const dialog = await clickIonSelectAndWaitForDialog(page, select);
  await page.waitForTimeout(300);
  const option = dialog
    .locator('button')
    .filter({ hasText: optionText })
    .first();
  const checked = dialog
    .locator('[aria-checked="true"]')
    .filter({ hasText: optionText });
  await expect(async () => {
    await option.click();
    await expect(checked).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10000 });
  await dialog.locator('button').filter({ hasText: 'OK' }).click();
  // Dismissal check that survives a follow-up alert opening (e.g. the
  // Make Budget Public confirmation): wait for the OK button to go away
  // rather than asserting on the (possibly multi-element) alert locator
  await expect(
    page
      .locator('ion-alert:not(.overlay-hidden)')
      .locator('button')
      .filter({ hasText: /^OK$/ }),
  ).toHaveCount(0, { timeout: 5000 });
}

/** Send an invite from the open edit modal's sharing section. */
async function sendInvite(
  page: Page,
  modal: Locator,
  email: string,
  permission: 'View Only' | 'Can Edit',
): Promise<void> {
  // Ensure access level is Shared so the sharing section renders. Key the
  // check on the section itself (the select's textContent concatenates its
  // label and value, so text checks lie).
  const addShareButton = modal.getByRole('button', { name: 'Add new share' });
  if (!(await addShareButton.isVisible().catch(() => false))) {
    const accessSelect = modal.locator('.access-level-select');
    await accessSelect.scrollIntoViewIfNeeded();
    await pickAlertOption(page, accessSelect, /^Shared$/);
    await expect(addShareButton).toBeVisible({ timeout: 15000 });
  }

  await addShareButton.click();
  const emailInput = modal.locator('.add-share-email-input input');
  await expect(emailInput).toBeVisible({ timeout: 5000 });
  // Fill-and-verify: a fill landing before the ion-input hydrates sets the
  // native value without reaching the React state
  await expect(async () => {
    await emailInput.fill(email);
    await expect(emailInput).toHaveValue(email);
    await page.waitForTimeout(150);
    await expect(emailInput).toHaveValue(email);
  }).toPass({ timeout: 10000 });

  const permissionSelect = modal.locator('.add-share-row .permission-select');
  await pickAlertOption(page, permissionSelect, permission);

  const sharePromise = page.waitForResponse(
    (r) =>
      /\/api\/budgets\/[^/]+\/share$/.test(r.url().split('?')[0]) &&
      r.request().method() === 'POST' &&
      r.ok(),
    { timeout: 15000 },
  );
  await modal.getByRole('button', { name: 'Save share' }).click();
  await sharePromise;
}

/** Respond to the latest Sharing Budget invite from the notification panel. */
async function respondToInvite(
  page: Page,
  action: 'Accept' | 'Decline',
): Promise<void> {
  await page.goto('/');
  await expect(page.locator('ion-app')).toBeVisible({ timeout: 30000 });
  await page
    .getByRole('button', { name: 'Notifications' })
    .filter({ visible: true })
    .first()
    .click();
  const panel = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(panel);

  const invite = panel
    .locator('.notification-item, ion-item')
    .filter({ hasText: 'Sharing Budget' })
    .filter({ has: page.getByRole('button', { name: action }) })
    .first();
  await expect(invite).toBeVisible({ timeout: 10000 });

  const respondPromise = page.waitForResponse(
    (r) =>
      /\/api\/invites\/[^/]+\/respond/.test(r.url()) &&
      r.request().method() === 'POST' &&
      r.ok(),
    { timeout: 15000 },
  );
  // exact match: 'Decline' must not also match 'Decline & block user'
  await invite.getByRole('button', { name: action, exact: true }).click();
  await respondPromise;
  await page.getByRole('button', { name: 'Close' }).click();
}

test.describe('Budget sharing and permissions', () => {
  test('owner invites with View Only; invitee accepts and gets a read-only budget', async ({
    authedPage,
    strangerPage,
  }) => {
    const modal = await openSharingBudgetEditModal(authedPage);
    await sendInvite(authedPage, modal, STRANGER_USER.EMAIL, 'View Only');
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });

    // Invitee accepts from the notification panel
    await respondToInvite(strangerPage, 'Accept');

    // The budget appears in the invitee's list and opens read-only
    await strangerPage.goto('/tracker/budgets');
    const strangerGrid = strangerPage.locator(
      '[data-testid="budgets-data-grid"]',
    );
    await expect(strangerGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(strangerGrid);
    await scrollGridUntilRowVisible(strangerGrid, 'Sharing Budget');

    await strangerPage.goto(
      `/tracker/budget/${SHARING_BUDGET_ID}/setup/accounts`,
    );
    const accountsGrid = strangerPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 15000 });
    await scrollGridUntilRowVisible(accountsGrid, 'Shared Checking');

    // View permission: all content-mutation toolbar actions are disabled
    await expect(
      strangerPage.getByRole('button', { name: 'Add Account', exact: true }),
    ).toBeDisabled();
    await expect(
      strangerPage.getByRole('button', { name: 'Edit Account', exact: true }),
    ).toBeDisabled();
    await expect(
      strangerPage.getByRole('button', { name: 'Delete Account', exact: true }),
    ).toBeDisabled();
  });

  test('upgrading the share to Can Edit enables content mutations', async ({
    authedPage,
    strangerPage,
  }) => {
    // Owner changes the existing share's permission to Can Edit
    const modal = await openSharingBudgetEditModal(authedPage);
    const shareRow = modal
      .locator('.share-row')
      .filter({ hasText: STRANGER_USER.EMAIL })
      .first();
    await shareRow.scrollIntoViewIfNeeded();
    const updatePromise = authedPage.waitForResponse(
      (r) =>
        /\/api\/budgets\/[^/]+\/share\//.test(r.url()) &&
        ['PATCH', 'PUT'].includes(r.request().method()) &&
        r.ok(),
      { timeout: 15000 },
    );
    await pickAlertOption(
      authedPage,
      shareRow.locator('.permission-select'),
      'Can Edit',
    );
    await updatePromise;
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // The invitee's toolbar enables content mutations (SSE-driven; reload
    // makes the permission read deterministic)
    await strangerPage.goto(
      `/tracker/budget/${SHARING_BUDGET_ID}/setup/accounts`,
    );
    const accountsGrid = strangerPage.locator(
      '[data-testid="accounts-data-grid"]',
    );
    await expect(accountsGrid).toBeVisible({ timeout: 15000 });
    await expect(
      strangerPage.getByRole('button', { name: 'Add Account', exact: true }),
    ).toBeEnabled({ timeout: 10000 });
  });

  test('revoking the share removes the invitee’s access', async ({
    authedPage,
    strangerPage,
  }) => {
    const modal = await openSharingBudgetEditModal(authedPage);
    const shareRow = modal
      .locator('.share-row')
      .filter({ hasText: STRANGER_USER.EMAIL })
      .first();
    await shareRow.scrollIntoViewIfNeeded();

    const revokePromise = authedPage.waitForResponse(
      (r) =>
        /\/api\/budgets\/[^/]+\/share\//.test(r.url()) &&
        r.request().method() === 'DELETE' &&
        r.ok(),
      { timeout: 15000 },
    );
    await shareRow.getByRole('button', { name: 'Remove share' }).click();
    // Confirm the "Revoke Access" alert
    const revokeAlert = authedPage.locator('ion-alert:not(.overlay-hidden)');
    await expect(revokeAlert).toBeVisible({ timeout: 5000 });
    await authedPage.waitForTimeout(300);
    await revokeAlert
      .locator('button')
      .filter({ hasText: /Remove|Revoke/i })
      .last()
      .click();
    await revokePromise;
    await authedPage.getByRole('button', { name: 'Close' }).click();

    // The invitee can no longer load the budget
    await strangerPage.goto(
      `/tracker/budget/${SHARING_BUDGET_ID}/setup/accounts`,
    );
    await expect(
      strangerPage
        .locator('[data-testid="accounts-data-grid"]')
        .locator('.ag-row')
        .filter({ hasText: 'Shared Checking' }),
    ).not.toBeVisible({ timeout: 10000 });
  });

  test('a declined invite grants no access', async ({
    authedPage,
    strangerPage,
  }) => {
    const modal = await openSharingBudgetEditModal(authedPage);
    await sendInvite(authedPage, modal, STRANGER_USER.EMAIL, 'View Only');
    await authedPage.getByRole('button', { name: 'Close' }).click();

    await respondToInvite(strangerPage, 'Decline');

    await strangerPage.goto(
      `/tracker/budget/${SHARING_BUDGET_ID}/setup/accounts`,
    );
    await expect(
      strangerPage
        .locator('[data-testid="accounts-data-grid"]')
        .locator('.ag-row')
        .filter({ hasText: 'Shared Checking' }),
    ).not.toBeVisible({ timeout: 10000 });
  });

  test('a public budget shows masked account names to visitors', async ({
    strangerPage,
  }) => {
    // Arrange the public state through the API: the owner-side dialog
    // ceremony (access-level switching, confirmations) is covered by the
    // invite tests above; this test pins the VISITOR-side contract.
    // Public requires a username and is only reachable from Private.
    const client = await createApiClient();
    const unRes = await client.api.put('/api/users/username', {
      data: { username: 'e2e-sharing-owner' },
    });
    expect([200, 201, 409]).toContain(unRes.status());
    await client.api.post(`/api/budgets/${SHARING_BUDGET_ID}/make-private`);
    const pubRes = await client.api.post(
      `/api/budgets/${SHARING_BUDGET_ID}/make-public`,
    );
    expect(pubRes.ok(), await pubRes.text()).toBe(true);

    try {
      // A different user opens the public view: account names are masked
      // to generic type names; the real name never appears anywhere
      await strangerPage.goto(`/budgets/${SHARING_BUDGET_ID}/public`);
      // First-visit consent interstitial for community content
      const consent = strangerPage.getByRole('button', {
        name: 'I Understand',
      });
      try {
        await consent.click({ timeout: 5000 });
      } catch {
        // Already acknowledged in this context
      }
      await expect(
        strangerPage.getByText('Sharing Budget').first(),
      ).toBeVisible({ timeout: 15000 });

      // The landing page is summary-only; masked content shows after the
      // visitor adds the public budget to their list and opens it
      await strangerPage
        .getByRole('button', { name: 'Add to My Budgets' })
        .click();
      // Confirmation alert: "Add Public Budget" -> "Add Budget"
      const addAlert = strangerPage.locator('ion-alert:not(.overlay-hidden)');
      await expect(addAlert).toBeVisible({ timeout: 5000 });
      await strangerPage.waitForTimeout(300);
      const added = strangerPage.waitForResponse(
        (r) =>
          /add-public/.test(r.url()) &&
          r.request().method() === 'POST' &&
          r.ok(),
        { timeout: 15000 },
      );
      await addAlert
        .locator('button')
        .filter({ hasText: /^Add Budget$/ })
        .click();
      await added;

      // Open the budget's accounts: the name is masked to the generic
      // type ("Checking"), the real name never appears
      await strangerPage.goto(
        `/tracker/budget/${SHARING_BUDGET_ID}/setup/accounts`,
      );
      const accountsGrid = strangerPage.locator(
        '[data-testid="accounts-data-grid"]',
      );
      await expect(accountsGrid).toBeVisible({ timeout: 15000 });
      await scrollGridUntilRowVisible(accountsGrid, /^Checking|Checking\s/);
      await expect(
        accountsGrid.locator('.ag-row').filter({ hasText: 'Shared Checking' }),
      ).not.toBeVisible();
    } finally {
      // Revert so reruns and other specs start from a known state (this
      // also drops the visitor's public-budget access)
      await client.api.post(`/api/budgets/${SHARING_BUDGET_ID}/make-private`);
      await client.dispose();
    }
  });
});
