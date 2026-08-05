import { expect, type Locator, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { BAN_TARGET_USER, STRANGER_USER } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  clickIonSegmentButton,
  clickIonSelectAndWaitForDialog,
  scrollGridUntilRowVisible,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const SHARED_BUDGET_CAPTURE_HEIGHT = 875;

async function openDocsBudgetEdit(
  page: Page,
  budgetName: string,
): Promise<Locator> {
  await page.goto('/tracker/budgets');
  await waitForAppReady(page);
  const grid = page.getByTestId('budgets-data-grid');
  await expect(grid).toBeVisible();
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, budgetName);
  await clickGridRow(row);
  const edit = page.getByRole('button', { name: 'Edit Budget', exact: true });
  await expect(edit).toBeEnabled();
  await edit.click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  return modal;
}

test.describe('Budgets and sharing documentation screenshots', () => {
  test('captures the budgets list', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    await expect(grid.getByText('Family Budget')).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'budgets-list');
  });

  test('captures the Create Budget dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Create Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    await modal
      .locator('ion-input[placeholder="Enter budget name"] input')
      .fill('Beach House');
    await captureDocShot(page, modal, 'budgets-create-dialog');
  });

  test('captures shared budget collaborators', async ({ authedPage }) => {
    const page = authedPage as Page;
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('Documentation capture needs a viewport');
    await page.setViewportSize({
      width: viewport.width,
      height: SHARED_BUDGET_CAPTURE_HEIGHT,
    });
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    // Under DOCS_SCREENSHOTS=1 these resolve to the user-presentable
    // fixture identities (sam@example.com / riley@example.com).
    await expect(modal.getByText(STRANGER_USER.EMAIL)).toBeVisible();
    await expect(modal.getByText(BAN_TARGET_USER.EMAIL)).toBeVisible();
    await captureDocShot(page, modal, 'budgets-edit-shared');
    await captureDocShot(page, modal, 'sharing-collaborators');
  });

  test('captures adding a collaborator', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    await modal.getByRole('button', { name: 'Add new share' }).click();
    // Ionic scroll-assist clones the focused input; scope to the real one or
    // the locator resolves to two elements. Type with real key events:
    // fill() sets the native value without updating the React state behind
    // IonInput, so the field re-renders empty (S10 found the published shot
    // had photographed exactly that). Blur afterwards so the clone overlay
    // is gone and the typed value is what renders.
    const emailInput = modal.locator(
      '.add-share-email-input input:not(.cloned-input)',
    );
    await emailInput.pressSequentially('alex@example.com');
    await expect(emailInput).toHaveValue('alex@example.com');
    await emailInput.blur();
    // The clone must actually be gone, or the shot photographs the clone's
    // stale placeholder instead of the typed value.
    await expect(
      modal.locator('.add-share-email-input input.cloned-input'),
    ).toHaveCount(0);
    await expect(modal.locator('.add-share-email-input input')).toHaveValue(
      'alex@example.com',
    );
    // Typing leaves the narrow phone input scrolled to the caret at the end
    // of the address; photograph it from the start.
    await emailInput.evaluate((el) => {
      el.scrollLeft = 0;
    });
    await captureDocShot(page, modal, 'sharing-add-collaborator');
  });

  test('captures the Promote to Owner confirmation', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    const rileyRow = modal
      .locator('.share-row')
      .filter({ hasText: BAN_TARGET_USER.EMAIL });
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      rileyRow.locator('.permission-select'),
    );
    await dialog
      .locator('button')
      .filter({ hasText: /^Owner$/ })
      .click();
    await dialog.locator('button').filter({ hasText: /^OK$/ }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText('Promote to Owner').first()).toBeVisible();
    await captureDocShot(page, alert, 'sharing-promote-owner');
    await alert
      .locator('button')
      .filter({ hasText: /^Cancel$/ })
      .click();
  });

  test('captures the Make Private confirmation', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await dialog
      .locator('button')
      .filter({ hasText: /^Private$/ })
      .click();
    await dialog.locator('button').filter({ hasText: /^OK$/ }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText('Make Private?')).toBeVisible();
    await captureDocShot(page, alert, 'sharing-make-private');
    await alert
      .locator('button')
      .filter({ hasText: /^Cancel$/ })
      .click();
  });

  test('captures the Make Budget Private confirmation', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Coaching Demo');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await dialog
      .locator('button')
      .filter({ hasText: /^Private$/ })
      .click();
    await dialog.locator('button').filter({ hasText: /^OK$/ }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText('Make Budget Private?')).toBeVisible();
    await captureDocShot(page, alert, 'public-budgets-make-private');
    await alert
      .locator('button')
      .filter({ hasText: /^Cancel$/ })
      .click();
  });

  test('captures the Revoke Access dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    const rileyRow = modal
      .locator('.share-row')
      .filter({ hasText: BAN_TARGET_USER.EMAIL });
    await rileyRow.getByRole('button', { name: 'Remove share' }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText('Revoke Access')).toBeVisible();
    await captureDocShot(page, alert, 'sharing-revoke-access');
    await alert
      .locator('button')
      .filter({ hasText: /^Cancel$/ })
      .click();
  });

  test('captures the Grant Owner Access dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    await modal.getByRole('button', { name: 'Add new share' }).click();
    const emailInput = modal.locator(
      '.add-share-email-input input:not(.cloned-input)',
    );
    await emailInput.pressSequentially('alex@example.com');
    await expect(emailInput).toHaveValue('alex@example.com');
    const permissionDialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.add-share-row .permission-select'),
    );
    await permissionDialog
      .locator('button')
      .filter({ hasText: /^Owner$/ })
      .click();
    await permissionDialog
      .locator('button')
      .filter({ hasText: /^OK$/ })
      .click();
    // The confirmation opens BEFORE any request, so cancelling leaves no
    // trace on the share list.
    await modal.getByRole('button', { name: 'Save share' }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText('Grant Owner Access').first()).toBeVisible();
    await captureDocShot(page, alert, 'sharing-grant-owner-invite');
    await alert
      .locator('button')
      .filter({ hasText: /^Cancel$/ })
      .click();
  });

  test('captures the share list at its limit', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Book Club');
    await expect(modal.getByText('5 of 5')).toBeVisible();
    await expect(
      modal.getByText(/You can share with up to 5 users/),
    ).toBeVisible();
    await captureDocShot(page, modal, 'sharing-invite-limit');
  });

  test('captures the sharing details popover', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Family Budget');
    // InfoPopover is a floating-ui portal, not an ion-popover; its trigger is
    // the info IconButton inside the toggle row.
    await modal
      .locator('.share-visibility-row')
      .getByRole('button', { name: 'More information' })
      .click();
    const popover = page.locator('.info-popover-floating');
    await expect(
      popover.getByText(/Allow all shared users to see the complete list/),
    ).toBeVisible();
    // Target the modal, not the fixed-position portal: scrollIntoView on the
    // floating element dismisses the sheet, and the viewport shot includes
    // the popover either way.
    await captureDocShot(page, modal, 'sharing-details-toggle', {
      preserveScroll: true,
    });
  });

  test('captures the Sharing column details popover', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    // The popover drops below the Family Budget row, which sits near the end
    // of the grid; extra viewport height plus pinning the grid to its bottom
    // keeps both the row and the whole grouped list in frame.
    const viewport = page.viewportSize();
    if (!viewport) throw new Error('Documentation capture needs a viewport');
    await page.setViewportSize({
      width: viewport.width,
      height: viewport.height + 320,
    });
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Family Budget');
    // Center the row so the popover that opens beneath it stays in frame
    // (clicking with the row at the frame edge re-anchors it there).
    await row.evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await expect(row).toBeVisible();
    // The Sharing cell (ShareIconCellRenderer) shows the role label plus an
    // unlabeled chevron; the chevron is the cell's last ion-icon.
    const cell = row.locator('[col-id="share-info"]');
    await cell.locator('ion-icon').last().click();
    const popover = page.locator('ion-popover.share-details-popover');
    await expect(popover.getByText('Owners:')).toBeVisible();
    await expect(popover.getByText('Editors:')).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'sharing-grid-details');
    await page.keyboard.press('Escape');
  });

  test('captures the invitation notification', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/notifications');
    await waitForAppReady(page);
    await expect(page.getByText('Budget Invitation').first()).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Accept' }).first(),
    ).toBeVisible();
    await expect(page.getByText('Decline & block user').first()).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(
      page,
      page.locator('body'),
      'sharing-invite-notification',
    );
  });

  test('captures budget deletion confirmation', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Road Trip 2026');
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Delete Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'budgets-delete-last-owner');
  });

  test('captures the Access Level selector', async ({ authedPage }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Road Trip 2026');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await expect(dialog.getByText('Private', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Shared', { exact: true })).toBeVisible();
    await expect(dialog.getByText('Public', { exact: true })).toBeVisible();
    const publicOption = dialog
      .locator('button')
      .filter({ hasText: /^Public$/ });
    await publicOption.click();
    await expect(publicOption).toHaveAttribute('aria-checked', 'true');
    await captureDocShot(page, dialog, 'public-budgets-access-level');
  });

  test('captures the Make Budget Public confirmation', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const modal = await openDocsBudgetEdit(page, 'Road Trip 2026');
    const dialog = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('.access-level-select'),
    );
    await dialog
      .locator('button')
      .filter({ hasText: /^Public$/ })
      .click();
    await dialog.locator('button').filter({ hasText: /^OK$/ }).click();
    const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
    await waitForModalInteractive(alert);
    await expect(alert.getByText(/Make Budget Public/)).toBeVisible();
    await captureDocShot(page, alert, 'public-budgets-make-public');
  });
});
