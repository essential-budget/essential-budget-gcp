/**
 * Electronic receipt (PDF) import, end to end (Plan 4 Milestone A).
 *
 * Two seams:
 *  1. The REAL upload route accepting a PDF document (pdfBase64 + src) through
 *     the running backend: validate, persist with capture_method/is_pdf, store
 *     the original .pdf object, and the stub parse completing to C. Driven at
 *     the wire level so it does not depend on the browser PDF renderer.
 *  2. The capture sheet exposing the renamed "Upload File or PDF" option and
 *     the in-browser import (the client renders the PDF's first page with
 *     pdfjs and sends the document). This pins the client pdfjs seam and runs
 *     on Chromium, the primary signal engine.
 *
 * Uses a dedicated pre-seeded sandbox budget (PDF_IMPORT_BUDGET_ID) rather than
 * the rate-limited create-budget API: the suite is at the monthly budget-create
 * cap on the shared test user (see test-users.ts).
 *
 * The backend runs with E2E_STUB_PARSE=1, so the parse returns the deterministic
 * Walmart fixture regardless of the PDF's contents. Storage assertions read the
 * e2e filesystem driver (RECEIPT_STORAGE_DIR), same host as the backend.
 */

import { resolve } from 'path';
import { readFileSync, existsSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient } from '../../utils/api-factory';
import { PDF_IMPORT_BUDGET_ID } from '../../fixtures/test-users';

const STORAGE_DIR = '/tmp/eb-e2e-receipt-storage';
const FIXTURE_PDF = resolve(__dirname, '../../fixtures/receipt-sample.pdf');
const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');

test.describe('Electronic receipt (PDF) import', () => {
  test('the upload route accepts a PDF document, stores the .pdf, parses to C, and tags capture_method/is_pdf', async () => {
    const client = await createApiClient();

    const pdf = readFileSync(FIXTURE_PDF).toString('base64');
    const renderedFirstPage = readFileSync(FIXTURE_IMAGE).toString('base64');

    const uploadResponse = await client.api.post(
      `/api/budgets/${PDF_IMPORT_BUDGET_ID}/receipts`,
      {
        data: {
          imageBase64: renderedFirstPage, // client-rendered first page (display + dedup)
          mimeType: 'image/jpeg',
          pdfBase64: pdf, // the original document, parsed natively
          src: 'file',
        },
      },
    );
    expect(uploadResponse.status()).toBe(201);
    const { receipt } = await uploadResponse.json();

    // Parse completes via the stub.
    await expect
      .poll(
        async () =>
          (
            await (
              await client.api.get(
                `/api/budgets/${PDF_IMPORT_BUDGET_ID}/receipts/${receipt.id}`,
              )
            ).json()
          ).receipt.pst,
        { timeout: 15000 },
      )
      .toBe('C');

    const detail = await (
      await client.api.get(
        `/api/budgets/${PDF_IMPORT_BUDGET_ID}/receipts/${receipt.id}`,
      )
    ).json();
    expect(detail.receipt.mer).toBe('Walmart');
    expect(detail.receipt.src).toBe('file');
    expect(detail.receipt.pdf).toBe(true);

    // The original PDF document landed in storage alongside the rendered image.
    expect(
      existsSync(
        `${STORAGE_DIR}/receipts/${PDF_IMPORT_BUDGET_ID}/${receipt.id}.pdf`,
      ),
      'PDF object missing from storage',
    ).toBe(true);
    expect(
      existsSync(
        `${STORAGE_DIR}/receipts/${PDF_IMPORT_BUDGET_ID}/${receipt.id}.jpg`,
      ),
    ).toBe(true);

    await client.dispose();
  });

  test('the capture sheet offers "Upload File or PDF" and imports a PDF in the browser', async ({
    authedPage,
    browserName,
  }) => {
    // The in-browser pdfjs render is pinned on Chromium (the primary signal
    // engine); the wire-level coverage above is browser-agnostic.
    test.skip(
      browserName !== 'chromium',
      'PDF in-browser render pinned on Chromium',
    );

    await authedPage.goto(`/tracker/budget/${PDF_IMPORT_BUDGET_ID}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 10000 });

    const uploadResponsePromise = authedPage.waitForResponse(
      (response) =>
        response.url().includes('/receipts') &&
        response.request().method() === 'POST',
    );
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    // On desktop the capture sheet is a dialog whose drop zone IS the
    // "Upload File or PDF" action (click to browse); on the phone drawer the
    // same action is the "Upload File or PDF" button. This spec is Chromium-only.
    const importButton = authedPage.locator(
      '[data-testid="scan-upload-dropzone"]:visible',
    );
    await expect(importButton).toBeVisible();
    const fileChooserPromise = authedPage.waitForEvent('filechooser');
    await importButton.click();
    await (await fileChooserPromise).setFiles(FIXTURE_PDF);

    // The browser renders the PDF's first page (pdfjs) and sends the document.
    const uploadResponse = await uploadResponsePromise;
    expect(uploadResponse.status()).toBe(201);
    const body = uploadResponse.request().postDataJSON();
    expect(typeof body.pdfBase64).toBe('string');
    expect(body.src).toBe('file');

    // The single-scan auto-open jumps into the parsed receipt; return to the
    // list to assert the row.
    const autoOpened = authedPage.locator(
      '[data-testid="receipt-detail-toolbar"]:visible',
    );
    await expect(autoOpened).toBeVisible({ timeout: 15000 });
    await authedPage.goBack();
    await expect(autoOpened).not.toBeVisible();

    // The stubbed parse lands the Walmart fixture.
    const row = authedPage
      .locator('[data-testid="receipt-row"]:visible')
      .first();
    await expect(row).toContainText('Walmart', { timeout: 15000 });
  });
});
