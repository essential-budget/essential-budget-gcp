/**
 * Error log staging: provoke ONE real error toast end to end without
 * touching anything in the database.
 *
 * The in-app error log records every danger toast the signed-in user sees
 * (docs/core-platform/features/error-log/client-log.md). The cheapest real one
 * to provoke is a failed budget rename: the Edit Budget dialog saves through
 * `requestOrThrow`, and `StandardModalLayout` turns the rejection into a
 * danger toast carrying the server's message. A 400 whose JSON body is a
 * short message is exactly what the API client surfaces as that toast text (a
 * 500 always reads "Server error. Please try again later." with nothing to
 * bound), so the PUT is answered with one and the budget is never changed.
 *
 * Only the PUT is intercepted; every other method on `/api/budgets/<id>`
 * falls through to the real backend, so the GETs the page makes afterwards
 * cannot raise a second toast and the log holds exactly one entry.
 *
 * The injected message carries a quoted name long enough that the toast
 * bounds it (`boundToastMessage`: a quoted name is cut with an ellipsis once
 * the whole line passes the toast's maximum), which is what the error log's
 * detail dialog exists to show in full.
 */

import { expect, type Locator, type Page } from '@playwright/test';
import { clickSaveButton, openBudgetEditDialog } from './test-helpers';

/** The quoted name inside the injected message: long enough to be bounded. */
export const INJECTED_BUDGET_NAME =
  'Our family budget for the whole of next year';

/**
 * The FULL message the injected 400 carries, and therefore the full toast
 * text the log records: the app's own duplicate-name wording, so the staged
 * error reads like one the app really raises.
 */
export const INJECTED_ERROR_MESSAGE = `A budget named "${INJECTED_BUDGET_NAME}" already exists in your list`;

/**
 * What the one-line toast shows: the quoted name cut with an ellipsis. The
 * exact cut point depends on the toast's maximum; the spec asserts the shape
 * (the message's head, an ellipsis, the message's tail) rather than the
 * count, so a retuned maximum does not turn this into a false failure.
 */
export const BOUNDED_ERROR_PATTERN =
  /^A budget named "Our [^"]*…" already exists in your list$/;

/**
 * Answer every PUT to `/api/budgets/<id>` with a 400 carrying
 * `INJECTED_ERROR_MESSAGE`; let everything else through to the real backend.
 */
export async function failBudgetRenames(page: Page): Promise<void> {
  // `*` never crosses a path segment, so this matches `/api/budgets/<id>` and
  // not `/api/budgets/<id>/accounts` or the bare list route.
  await page.route('**/api/budgets/*', async (route) => {
    if (route.request().method() !== 'PUT') {
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 400,
      json: { error: INJECTED_ERROR_MESSAGE },
    });
  });
}

/**
 * Provoke the staged error: open the Edit Budget dialog for `budgetName`,
 * rename it, save into the intercepted PUT, and return the dialog and the
 * danger toast once the toast is on screen. Leaves the Edit Budget dialog
 * open (its form is dirty, so closing it asks to discard; see
 * `dismissBudgetEditDialog`).
 */
export async function provokeBudgetRenameError(
  page: Page,
  budgetName: string | RegExp,
): Promise<{ modal: Locator; toast: Locator }> {
  await failBudgetRenames(page);
  const modal = await openBudgetEditDialog(page, budgetName);
  const nameInput = modal
    .locator('ion-input[placeholder="Enter budget name"] input')
    .first();
  await nameInput.clear();
  await nameInput.fill(`Renamed ${Date.now()}`);
  await clickSaveButton(modal);
  const toast = page.locator('ion-toast');
  await expect(toast).toBeVisible({ timeout: 15000 });
  return { modal, toast };
}

/**
 * Close the (dirty) Edit Budget dialog left open by a failed save, confirming
 * the "Discard changes?" prompt, and wait for the dialog to leave the screen.
 */
export async function dismissBudgetEditDialog(
  page: Page,
  modal: Locator,
): Promise<void> {
  await modal.getByRole('button', { name: 'Close', exact: true }).click();
  // The renamed form is dirty, so the layout asks before discarding.
  const discard = page.getByRole('button', { name: 'Discard changes' });
  await discard
    .waitFor({ state: 'visible', timeout: 3000 })
    .then(() => discard.click())
    .catch(() => undefined);
  await expect(modal).not.toBeVisible({ timeout: 10000 });
}

/**
 * Open the bell's Notifications dialog on the CURRENT page and return its
 * modal locator. Deliberately no navigation first (unlike the user-flow
 * notifications spec's own opener, which starts with `page.goto('/')`): a
 * reload would empty the in-memory error log this helper exists to inspect.
 */
export async function openNotificationsDialog(page: Page): Promise<Locator> {
  await page
    .getByRole('button', { name: 'Notifications' })
    .filter({ visible: true })
    .first()
    .click();
  const panel = page.locator('ion-modal.notification-panel-modal.show-modal');
  await expect(panel).toBeVisible({ timeout: 10000 });
  return panel;
}
