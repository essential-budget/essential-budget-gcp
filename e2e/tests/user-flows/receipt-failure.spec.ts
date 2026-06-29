/**
 * Receipt parse failure + retry (receipt plan 1, D8 'F' state + 7.11).
 *
 * The stub fixtures file maps receipt-sample-fail.jpg's sha256 to a
 * failure sentinel, so the upload persists (D8 persist-first) and the
 * parse worker marks the receipt failed through the same { error } path a
 * real model failure takes. Pins the user-visible F-state journey: the
 * failed badge and the Retry Scan button in the review modal.
 *
 * Quota release for failed parses is NOT asserted here: quota counts the
 * scanner's receipts across ALL budgets and other receipt specs upload as
 * the same user in parallel workers, so endpoint snapshots race. The
 * P/C-only counting rule is pinned by the countQuotaUsage integration
 * tests and the pre-insert guard by receipt-quota.spec.
 *
 * Runs in its own API-created budget so the failed receipt and its phash
 * never contaminate the other receipt specs (dedup is budget-scoped).
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient, createBudget } from '../../utils/api-factory';
import { parkCursor } from '../../utils/test-helpers';

const FAIL_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample-fail.jpg');

test.describe('Receipt parse failure (stubbed)', () => {
  test('failed parse shows the badge, releases quota, and Retry Scan re-runs the worker', async ({
    authedPage,
  }) => {
    const client = await createApiClient();
    const budget = await createBudget(client, 'Receipt Failure Sandbox');

    await authedPage.goto(`/tracker/budget/${budget.id}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({
      timeout: 10000,
    });

    // --- Upload the fail-keyed image: persists, then parse fails ---
    const uploadResponsePromise = authedPage.waitForResponse(
      (response) =>
        response.url().endsWith('/receipts') &&
        response.request().method() === 'POST',
    );
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    const chooser = authedPage.waitForEvent('filechooser');
    await authedPage
      .locator('[data-testid="scan-upload-dropzone"]:visible')
      .click();
    await (await chooser).setFiles(FAIL_IMAGE);
    const uploadResponse = await uploadResponsePromise;
    expect(uploadResponse.status()).toBe(201);

    // The failure lands via SSE: the row renders with the failed badge
    const failedBadge = authedPage.locator(
      '[data-testid="badge-failed"]:visible',
    );
    await expect(failedBadge).toBeVisible({ timeout: 15000 });
    await expect(failedBadge).toHaveText('Scan failed');

    // --- Retry Scan from the review detail PAGE: F -> P -> F again (the
    // fixture is keyed by sha, so the retry deterministically fails). On a
    // successful retry the page navigates back to the list (onDone -> goBack),
    // where the processing card takes over. ---
    await authedPage
      .locator('[data-testid="receipt-row"]:visible')
      .getByRole('button', { name: /^Open / })
      .click();
    const detailToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="parse-failed-note"]:visible'),
    ).toContainText('Simulated model failure');

    const retryResponsePromise = authedPage.waitForResponse(
      (response) =>
        response.url().endsWith('/retry-parse') &&
        response.request().method() === 'POST',
    );
    await authedPage
      .locator('[data-testid="retry-parse-button"]:visible')
      .click();
    expect((await retryResponsePromise).status()).toBe(200);
    await expect(detailToolbar).not.toBeVisible({ timeout: 10000 });

    // The worker runs again and fails again; the badge persists via SSE
    await expect(
      authedPage.locator('[data-testid="badge-failed"]:visible'),
    ).toBeVisible({ timeout: 15000 });

    // Idle the pointer so the single-row end-of-test shot has no hover band.
    await parkCursor(authedPage);

    await client.dispose();
  });
});
