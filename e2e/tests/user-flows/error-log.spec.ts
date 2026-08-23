/**
 * In-app error log: end to end (milestone 2026-08-22, requirements R1 to R8).
 *
 * A FRESH user (signUpFreshUser + setupAuthentication) so both the device log
 * and the user's own `frontend_errors` rows start empty. The one error is a
 * budget rename whose PUT is intercepted with a 400 carrying a long quoted
 * name (utils/error-log-staging.ts): the dialog's danger toast is the real
 * app path, the message is bounded on the toast and full in the log, and
 * nothing in the database changes.
 *
 * What is asserted here and why:
 *  - R3: with an empty log the bell dialog is exactly today's (the empty
 *    state, no "Errors" section).
 *  - R1/R5: the bounded toast, then the "Errors (1)" section with one row, and
 *    the detail dialog showing the FULL message the toast cut.
 *  - R6: Report Error with a note creates exactly one `user_reported` row for
 *    this user, carrying the note and the full message, read back through
 *    `GET /api/errors` as the same user.
 *  - R7: the button is disabled once reported, a second press sends nothing,
 *    and the read path still shows exactly one reported row.
 *
 * The `GET /api/errors` assertion filters on `user_reported`: a failed budget
 * save ALSO posts an automatic row through the unchanged automatic path
 * (`BudgetTrackerService.handleError` -> `ApiErrorRepository.logError`, D2),
 * so "exactly one row" is only true of the rows this user reported.
 *
 * R2 (the log is per user and per device, never synced) is NOT asserted here:
 * a second browser context has its own memory and storage and would pass
 * even against a store that persisted, so the C.1 unit tests (the store
 * clears on `setErrorLogUser`, nothing is written to storage, no request is
 * made on record) are R2's guard.
 */

import type { Request } from '@playwright/test';
import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import { createApiClient, createBudget } from '../../utils/api-factory';
import {
  BOUNDED_ERROR_PATTERN,
  INJECTED_BUDGET_NAME,
  INJECTED_ERROR_MESSAGE,
  dismissBudgetEditDialog,
  openNotificationsDialog,
  provokeBudgetRenameError,
} from '../../utils/error-log-staging';

interface FrontendErrorRow {
  id: string;
  error_message: string;
  user_note: string | null;
  user_reported: boolean;
}

const NOTE = 'I was renaming the budget from the Budgets page.';

/** A POST to /api/errors whose body is a user report (not an automatic row). */
function isReportPost(request: Request): boolean {
  if (request.method() !== 'POST') return false;
  if (!/\/api\/errors$/.test(new URL(request.url()).pathname)) return false;
  try {
    const body = request.postDataJSON() as { user_reported?: boolean } | null;
    return body?.user_reported === true;
  } catch {
    return false;
  }
}

test.describe('In-app error log', () => {
  test('an error toast is kept in the bell dialog, opens in full, and reports once with a note', async ({
    browser,
  }) => {
    const user = await signUpFreshUser('error-log', 'Error Log User');
    // The first authenticated call creates the PostgreSQL user; the budget
    // gives the rename something to fail on and completes the zero-budget
    // welcome condition so the Budgets page renders directly.
    const client = await createApiClient(user.email, user.password);
    const context = await browser.newContext();
    try {
      await createBudget(client, 'Error Log Budget');
      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();

      // Every report POST this page sends (the automatic path also posts to
      // /api/errors, so reports are told apart by the flag in the body).
      let reportPosts = 0;
      page.on('request', (request) => {
        if (isReportPost(request)) reportPosts += 1;
      });

      // R3: nothing recorded yet, so the bell dialog is exactly today's.
      await page.goto('/tracker/budgets');
      await expect(page.locator('ion-app')).toBeVisible({ timeout: 45_000 });
      let panel = await openNotificationsDialog(page);
      await expect(panel.getByText('No notifications yet')).toBeVisible({
        timeout: 15_000,
      });
      await expect(panel.getByText(/^Errors \(\d+\)$/)).toHaveCount(0);
      await panel.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(panel).not.toBeVisible({ timeout: 10_000 });

      // R1: the failed rename raises the danger toast; R5: bounded on the
      // toast (the quoted name is cut), full in the log.
      const { modal, toast } = await provokeBudgetRenameError(
        page,
        'Error Log Budget',
      );
      // The toast's message element (its close button is a sibling).
      const toastMessage = toast.locator('.toast-message');
      await expect(toastMessage).toHaveText(BOUNDED_ERROR_PATTERN);
      await expect(toastMessage).not.toContainText(INJECTED_BUDGET_NAME);
      await dismissBudgetEditDialog(page, modal);

      // The bell dialog now carries the third section with the one row, and
      // the row carries the whole message (the ellipsis is CSS).
      panel = await openNotificationsDialog(page);
      await expect(panel.getByText('Errors (1)')).toBeVisible({
        timeout: 10_000,
      });
      const rows = panel.getByTestId('error-log-item');
      await expect(rows).toHaveCount(1);
      await expect(rows.first()).toContainText(INJECTED_ERROR_MESSAGE);
      await expect(panel.getByText('No notifications yet')).toHaveCount(0);

      // R5: the detail dialog shows the FULL message the toast cut.
      await rows.first().click();
      const detail = page.locator(
        'ion-modal.error-log-detail-modal.show-modal',
      );
      await expect(detail).toBeVisible({ timeout: 10_000 });
      await expect(detail.getByTestId('error-log-detail-message')).toHaveText(
        INJECTED_ERROR_MESSAGE,
      );

      // R6: a note, then Report Error, then the row is on the server.
      const note = detail.locator('ion-textarea textarea');
      await note.fill(NOTE);
      const reportButton = detail.getByTestId('error-log-report-button');
      await expect(reportButton).toHaveText('Report Error');
      const reported = page.waitForResponse((r) => isReportPost(r.request()), {
        timeout: 15_000,
      });
      await reportButton.click();
      expect((await reported).status()).toBe(201);
      await expect(reportButton).toHaveText(/^Reported /, { timeout: 10_000 });
      // A disabled ion-button host carries aria-disabled (it has no role, so
      // toBeDisabled() cannot see it).
      await expect(reportButton).toHaveAttribute('aria-disabled', 'true');
      await expect(page.getByText('Error reported')).toBeVisible({
        timeout: 10_000,
      });

      const listReported = async (): Promise<FrontendErrorRow[]> => {
        const res = await client.api.get('/api/errors?limit=200');
        const text = await res.text();
        expect(res.ok(), text).toBe(true);
        const body = JSON.parse(text) as { errors: FrontendErrorRow[] };
        return body.errors.filter((row) => row.user_reported);
      };
      const afterFirst = await listReported();
      expect(afterFirst).toHaveLength(1);
      expect(afterFirst[0].error_message).toBe(INJECTED_ERROR_MESSAGE);
      expect(afterFirst[0].user_note).toBe(NOTE);

      // R7: a second press sends nothing (the button is disabled; a forced
      // click proves the handler ignores it too), and the server still holds
      // exactly one reported row.
      await reportButton.click({ force: true });
      await page.waitForTimeout(1000);
      expect(reportPosts).toBe(1);
      const afterSecond = await listReported();
      expect(afterSecond).toHaveLength(1);
      expect(afterSecond[0].id).toBe(afterFirst[0].id);

      // The row in the list now carries the Reported marker.
      await detail.getByRole('button', { name: 'Close', exact: true }).click();
      await expect(detail).not.toBeVisible({ timeout: 10_000 });
      await expect(rows.first()).toContainText('Reported');
    } finally {
      await client.dispose();
      await context.close();
    }
  });
});
