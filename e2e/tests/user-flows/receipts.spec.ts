/**
 * Receipt capture flow (receipt plan 1, Phase 2 e2e with stubbed parse).
 *
 * The backend runs with E2E_STUB_PARSE=1: the vision call returns a
 * deterministic Walmart fixture (confident, reconciled -> no review), so
 * this spec exercises the REAL upload -> persist-first -> parse-worker ->
 * SSE pipeline with zero AI spend. The second upload of the same file
 * exercises the duplicate path (fingerprint + phash match -> review).
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect, getFirebaseAuthData } from '../../fixtures/auth.fixture';
import { TEST_USER } from '../../fixtures/test-users';
import { createApiClient, createBudget } from '../../utils/api-factory';
import {
  clickToolbarAction,
  openScanFileChooser,
} from '../../utils/test-helpers';
import { E2E_BACKEND_URL } from '../../fixtures/test-env';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Receipt capture (stubbed parse)', () => {
  test('upload parses to a Walmart row; re-upload is flagged as a duplicate', async ({
    authedPage,
  }) => {
    // A dedicated budget: this spec asserts that its FIRST upload is not a
    // duplicate, which any other spec uploading the same fixture image into a
    // shared budget would break (three of them do, and under fullyParallel it
    // is a coin flip which lands first).
    const client = await createApiClient();
    const budgetId = (await createBudget(client, 'Receipt Capture Sandbox'))
      .id as string;
    await client.dispose();

    await authedPage.goto(`/tracker/budget/${budgetId}/receipts`);

    // Empty state with the capture CTA
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({
      timeout: 10000,
    });

    // --- Upload via file picker (the batch entry point) ---
    const uploadResponsePromise = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/receipts') &&
        response.request().method() === 'POST',
    );
    const fileChooser = await openScanFileChooser(authedPage);
    await fileChooser.setFiles(FIXTURE_IMAGE);

    const uploadResponse = await uploadResponsePromise;
    expect(uploadResponse.status()).toBe(201);
    const firstReceiptId = (await uploadResponse.json()).receipt.id as string;

    // The single-scan auto-open (post-scan clarify flow) jumps straight into
    // the parsed receipt; verify it landed, then return to the list this spec
    // exercises.
    const autoOpenedToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(autoOpenedToolbar).toBeVisible({ timeout: 15000 });
    await authedPage.goBack();
    await expect(autoOpenedToolbar).not.toBeVisible();

    // Parse completion lands via SSE: the row shows the stub fixture's
    // merchant and total. (Processing card may flash by too fast to pin.)
    // :visible scoping: Ionic keeps prior page instances mounted, so
    // unscoped testids match hidden copies too.
    const row = authedPage
      .locator('[data-testid="receipt-row"]:visible')
      .first();
    await expect(row).toContainText('Walmart', { timeout: 15000 });

    // (Removed a stale assertion that a premium user sees a "scans left this month"
    // count. Per the current monetization model, premium receipt scans draw the
    // unified general AI usage budget, not a per-month scan count, so the count line
    // is intentionally hidden for premium (scanQuota.ts: returns null for premium).
    // The scan-quota-count code is obsolete and slated for a separate receipts
    // cleanup. James, 2026-06-23.)
    await expect(row).toContainText('14.93');
    await expect(row).toContainText('3 items');
    // No suggestion engine until Phase 3: saved unattached, no review flag. An
    // unlinked receipt carries NO attachment badge (owner, 2026-08-07): linking
    // is optional, so the list stays quiet until there IS a link, and the badge
    // then names the flow it points at.
    await expect(row.locator('[data-testid="badge-attachment"]')).toHaveCount(
      0,
    );
    await expect(row).not.toContainText('Not linked');
    await expect(row.locator('[data-testid="badge-review"]')).toHaveCount(0);

    // --- The review detail PAGE opens with parsed fields + effective tax rate.
    // Slice 5a turned the cramped review dialog into a full-page route, so a row
    // click navigates to /receipts/:id rather than presenting an ion-modal. ---
    // Rows open via the explicit chevron button (the row body is reserved for
    // swipe/reorder gestures), not a row-body tap.
    await row.getByRole('button', { name: /^Open / }).click();
    const detailToolbar = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(detailToolbar).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="effective-tax-rate"]:visible'),
    ).toContainText('%');
    // Back to the list. The page's Back button calls goBack(); browser-back is
    // the canonical e2e equivalent (see shopping-lists.spec.ts).
    await authedPage.goBack();
    await expect(detailToolbar).not.toBeVisible();

    // --- Re-upload the same file: duplicate -> review queue ---
    const secondUploadPromise = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/receipts') &&
        response.request().method() === 'POST',
    );
    await (await openScanFileChooser(authedPage)).setFiles(FIXTURE_IMAGE);
    const secondUpload = await secondUploadPromise;
    expect(secondUpload.status()).toBe(201);
    const secondUploadJson = (await secondUpload.json()) as {
      receipt: { id: string };
      duplicateWarning?: boolean;
    };
    const secondReceiptId = secondUploadJson.receipt.id;
    expect(secondUploadJson.duplicateWarning).toBe(true);

    // The duplicate still parses ('C'), so the single-scan auto-open fires
    // again; return to the list for the duplicate-badge assertion.
    await expect(autoOpenedToolbar).toBeVisible({ timeout: 15000 });
    await authedPage.goBack();
    await expect(autoOpenedToolbar).not.toBeVisible();

    // The re-upload is detected as a duplicate: its row carries the Possible
    // duplicate badge, driven by the server list's post-parse duplicate_of
    // fingerprint match. (The review chip/badge surfaces were removed - the
    // duplicate badge is the only flag a duplicate row shows.)
    // Active route page: under the cross-project matrix sequence, firefox can
    // briefly keep a cached Ionic page instance mounted that :visible does not
    // suppress, which inflates a global row query. Scoping to the non-hidden
    // outlet page keeps these queries on the live list (a no-op on a single
    // active page, so chromium is unaffected).
    const activePage = authedPage.locator(
      'ion-router-outlet > .ion-page:not(.ion-page-hidden)',
    );
    await expect(
      activePage.locator('[data-testid="badge-duplicate"]:visible').first(),
    ).toBeVisible({ timeout: 15000 });

    // Both receipts created by this spec are visible. Assertions stay scoped
    // by receipt id even on this spec's own budget: the two uploads are the
    // only rows, but id-scoping keeps the failure message specific.
    await expect(
      activePage.locator(
        `[data-testid="receipt-row"][data-receipt-id="${firstReceiptId}"]:visible`,
      ),
    ).toBeVisible();
    await expect(
      activePage.locator(
        `[data-testid="receipt-row"][data-receipt-id="${secondReceiptId}"]:visible`,
      ),
    ).toBeVisible();

    // --- Tax report (D12 allocation) + CSV export download ---
    // Mark the first receipt's first line deductible via the line-items
    // save endpoint, so the report has one deductible line.
    const { idToken } = await getFirebaseAuthData(
      TEST_USER.EMAIL,
      TEST_USER.PASSWORD,
    );
    const headers = { Authorization: `Bearer ${idToken}` };
    const detailResponse = await authedPage.request.get(
      `${E2E_BACKEND_URL}/api/budgets/${budgetId}/receipts/${firstReceiptId}`,
      { headers },
    );
    expect(detailResponse.ok()).toBe(true);
    const detail = (await detailResponse.json()) as {
      receipt: { ver: number };
      lines: Array<{
        line: number;
        raw: string;
        nm?: string;
        tot: number;
        disc?: boolean;
        taxable?: boolean | null;
      }>;
    };
    expect(detail.lines.length).toBeGreaterThan(0);
    const linesUpdate = await authedPage.request.put(
      `${E2E_BACKEND_URL}/api/budgets/${budgetId}/receipts/${firstReceiptId}/lines`,
      {
        headers,
        data: {
          ver: detail.receipt.ver,
          lines: detail.lines.map((line, index) => ({
            line: line.line,
            raw: line.raw,
            ...(line.nm ? { nm: line.nm } : {}),
            tot: line.tot,
            disc: line.disc ?? false,
            taxable: line.taxable ?? null,
            ded: index === 0,
          })),
        },
      },
    );
    expect(linesUpdate.ok()).toBe(true);

    // Open the report: summary reflects the single deductible line. Tax report
    // is a secondary action, so on narrow phones it collapses into the toolbar
    // "More options" menu (the Scan + is pinned and never collapses).
    await clickToolbarAction(authedPage, 'Tax report');
    const taxModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(taxModal).toBeVisible();
    const summary = taxModal.locator('[data-testid="tax-report-summary"]');
    await expect(summary).toBeVisible({ timeout: 10000 });
    await expect(summary).toContainText('Deductible items: 1');

    // CSV export round trip: a real download with the report contents
    const downloadPromise = authedPage.waitForEvent('download');
    await taxModal.getByRole('button', { name: 'CSV', exact: true }).click();
    const download = await downloadPromise;
    const year = new Date().getFullYear();
    expect(download.suggestedFilename()).toBe(`tax-report-${year}.csv`);
    const csv = readFileSync((await download.path()) as string, 'utf8');
    expect(csv).toContain(
      'Date,Merchant,Item,Category,Amount,Allocated Tax,Tax Basis,Total',
    );
    expect(csv).toContain('Walmart');
    await taxModal.getByRole('button', { name: 'Close' }).click();
    await expect(taxModal).not.toBeVisible();
  });
});
