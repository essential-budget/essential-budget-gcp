/**
 * Instant receipt processing row smoke (async-offload plan Track 2 D12 +
 * instant-upload plan IP1-IP7).
 *
 * A scanned receipt must show its "Reading receipt…" card the INSTANT the image
 * is picked - before the upload POST even responds - and then hand off to the
 * real parsed row with no duplicate. This one spec proves the whole chain end
 * to end (only ONE receipt is uploaded, so it never collides with the other
 * smoke specs on the shared Test Budget):
 *
 *  1. It HOLDS the upload POST. While the POST has not responded, the ONLY thing
 *     that can render a processing card is the client-side placeholder (IP1) -
 *     proof the feedback does NOT wait on the backend.
 *  2. It then releases the POST but keeps every receipts-list GET held. The card
 *     stays visible from the HTTP-time optimistic insert on the 201 (D12), not a
 *     fast SSE-driven list refetch (which is still blocked).
 *  3. Finally it releases the refetches and verifies the list contains the
 *     parsed receipt exactly once (the placeholder + insert handed off, and the
 *     wholesale refetch replacement dedupes).
 *
 * Runs in the smoke gate (`bun run test:e2e:smoke`) because the upload path is a
 * mutation path per CLAUDE.md's smoke rule.
 */

import { resolve } from 'path';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient, createBudget } from '../../utils/api-factory';
import { openScanFileChooser } from '../../utils/test-helpers';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Instant receipt processing row', () => {
  test('the card appears before the upload POST responds, then hands off to one row with no duplicate', async ({
    authedPage,
  }) => {
    // A dedicated budget: this spec asserts an exact row count, so it cannot
    // share a budget with the specs that upload the same fixture image.
    const client = await createApiClient();
    const budgetId = (await createBudget(client, 'Instant Row Sandbox'))
      .id as string;
    await client.dispose();

    await authedPage.goto(`/tracker/budget/${budgetId}/receipts`);

    // Let the initial page-0 list load settle before installing the holds.
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 10000 });

    // Hold the upload POST (POST /api/budgets/<id>/receipts): while held, the
    // ONLY thing that can render a processing card is the client-side
    // placeholder (IP1), not any 201-time insert.
    let holdUpload = true;
    const heldUploads: Array<() => void> = [];
    await authedPage.route('**/api/budgets/*/receipts', async (route) => {
      if (holdUpload && route.request().method() === 'POST') {
        await new Promise<void>((release) => {
          if (!holdUpload) return release();
          heldUploads.push(release);
        });
      }
      await route.continue().catch(() => {
        // Test teardown may have closed the page; nothing to continue.
      });
    });

    // Hold every receipts-list GET (queryList: /receipts?...). While held, the
    // only way a row can render after the 201 is the HTTP-time insert.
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

    const fileChooser = await openScanFileChooser(authedPage);
    await fileChooser.setFiles(FIXTURE_IMAGE);

    // The processing card is visible while the upload POST is still held (it has
    // not responded): this is the client-side placeholder, proof the "Reading
    // receipt…" feedback does NOT wait on the backend.
    await expect(
      authedPage.locator('[data-testid="receipt-processing-card"]:visible'),
    ).toBeVisible({ timeout: 5000 });

    // Release the POST but keep list refetches held: the 201 hands off the
    // placeholder to the real row via the HTTP-time insert (still no SSE
    // refetch, which stays blocked). The card remains visible throughout.
    holdUpload = false;
    for (const release of heldUploads) release();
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

    // Exactly one row for the scan (placeholder + insert handed off, refetch
    // replacement dedupes), parsed to the stub fixture's merchant, with no
    // processing card left.
    const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
    await expect(rows).toHaveCount(1, { timeout: 15000 });
    await expect(rows.first()).toContainText('Walmart');
    await expect(
      authedPage.locator('[data-testid="receipt-processing-card"]:visible'),
    ).toHaveCount(0);
  });
});
