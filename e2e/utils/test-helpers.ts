/**
 * E2E Test Helpers
 *
 * Common utilities to avoid race conditions in Playwright tests.
 */

import { expect, Locator, Page } from '@playwright/test';

/**
 * Click a Save button after waiting for it to be enabled.
 * Prevents flaky tests when form validation is async.
 */
export async function clickSaveButton(
  modal: Locator,
  timeout = 5000
): Promise<void> {
  const saveButton = modal.locator('ion-button[aria-label="Save"]');
  await expect(saveButton).toBeEnabled({ timeout });
  await saveButton.click();
}

/**
 * Click an AG Grid row after waiting for animation to complete.
 * AG Grid uses ag-opacity-zero class during row transitions.
 */
export async function clickGridRow(row: Locator, timeout = 5000): Promise<void> {
  // Wait for animation to complete (row exits ag-opacity-zero state)
  await expect(row).not.toHaveClass(/ag-opacity-zero/, { timeout });
  await row.scrollIntoViewIfNeeded();
  await row.click();
}

/**
 * Perform a delete action and wait for the DELETE API call to complete.
 * Use this before checking if an element is gone from the UI.
 */
export async function performDeleteAndWait(
  page: Page,
  clickAction: () => Promise<void>,
  timeout = 10000
): Promise<void> {
  const deletePromise = page.waitForResponse(
    (response) =>
      response.url().includes('/api/') &&
      response.request().method() === 'DELETE',
    { timeout }
  );
  await clickAction();
  await deletePromise;
}
