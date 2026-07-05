/**
 * Instant receipt row smoke (async-offload plan Track 2, D12).
 *
 * A scanned receipt must appear as a "Reading receipt" processing row the
 * moment the upload POST returns 201 - NOT after the receipt.created SSE
 * event round-trips (~10s under serving-tier cold starts, the regression this
 * slice fixes). The stubbed parse completes in milliseconds, so to prove the
 * row comes from the HTTP-time optimistic insert (and not a fast SSE-driven
 * list refetch) this spec HOLDS every receipts-list GET while asserting the
 * processing card, then releases them and verifies the real list contains the
 * parsed receipt exactly once (the wholesale refetch replacement is the dedup).
 *
 * Runs in the smoke gate (`bun run test:e2e:smoke`) because the upload path is
 * a mutation path per CLAUDE.md's smoke rule.
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Instant receipt processing row', () => {
  test('the processing row appears at upload time, before any list refetch, with no duplicate after', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/receipts`);

    // Let the initial page-0 list load settle before installing the hold.
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 10000 });

    // Hold every receipts-list GET (queryList: /receipts?...). While held, the
    // ONLY way a row can render is the HTTP-time insert on the upload 201.
    let holdLists = true;
    const heldRoutes: Array<() => void> = [];
    await authedPage.route('**/receipts?*', async (route) => {
      if (holdLists && route.request().method() === 'GET') {
        await new Promise<void>((release) => {
          if (!holdLists) return release();
          heldRoutes.push(release);
        });
      }
      await route.continue().catch(() => {
        // Test teardown may have closed the page; nothing to continue.
      });
    });

    const uploadResponsePromise = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/receipts') &&
        response.request().method() === 'POST',
    );
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    const fileChooserPromise = authedPage.waitForEvent('filechooser');
    await authedPage
      .locator('[data-testid="scan-upload-dropzone"]:visible')
      .click();
    const fileChooser = await fileChooserPromise;
    await fileChooser.setFiles(FIXTURE_IMAGE);

    const uploadResponse = await uploadResponsePromise;
    expect(uploadResponse.status()).toBe(201);

    // The processing card renders while all list refetches are still held:
    // this is the optimistic insert, not SSE liveness.
    await expect(
      authedPage.locator('[data-testid="receipt-processing-card"]:visible'),
    ).toBeVisible({ timeout: 5000 });

    // Release the held refetches: the SSE-driven refetch replaces the paged
    // state wholesale with the server list (which now has the parsed row).
    holdLists = false;
    for (const release of heldRoutes) release();

    // The single-scan auto-open jumps into the parsed receipt; verify it
    // landed, then return to the list.
    const detailToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible({ timeout: 15000 });
    await authedPage.goBack();
    await expect(detailToolbar).not.toBeVisible();

    // Exactly one row for the scan (refetch replacement dedupes the insert),
    // parsed to the stub fixture's merchant, with no processing card left.
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows).toHaveCount(1, { timeout: 15000 });
    await expect(rows.first()).toContainText('Walmart');
    await expect(
      authedPage.locator('[data-testid="receipt-processing-card"]:visible'),
    ).toHaveCount(0);
  });
});
