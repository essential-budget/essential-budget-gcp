/**
 * Receipt reports documentation screenshots (reports rebuild). Captures the
 * receipts.md placeholders from the Family Budget fixture, which carries a
 * full YEAR of seeded receipts (weekly groceries at two stores, fuel, dining
 * out, quarterly clothing; see seedDocScreenshotReceiptYear). The community
 * pipeline runs first so the area medians and the Price History band render
 * live (the docs user shares receipts with a Boise area, and the contributor
 * cohort also buys milk and eggs).
 */

import { expect, request, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { E2E_CRON_AUTH_TOKEN } from '../../fixtures/test-env';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';

const BACKEND_URL = 'http://localhost:3000';
const reportRoute = (chartName: string) =>
  `/tracker/budget/${TEST_BUDGET_ID}/reports/charts/${chartName}`;

/** Publish the community pool (idempotent) so area prices render. */
async function runCommunityPipeline(): Promise<void> {
  const cron = await request.newContext({
    baseURL: BACKEND_URL,
    extraHTTPHeaders: { 'X-Cron-Auth': E2E_CRON_AUTH_TOKEN },
  });
  expect(
    (await cron.post('/cron/receipt-price-contribution')).ok(),
  ).toBeTruthy();
  expect((await cron.post('/cron/receipt-price-rollup')).ok()).toBeTruthy();
  await cron.dispose();
}

async function openReport(page: Page, chartName: string): Promise<void> {
  await page.goto(reportRoute(chartName));
  await waitForAppReady(page);
}

test.describe('Receipt reports documentation screenshots', () => {
  test.beforeAll(async () => {
    await runCommunityPipeline();
  });

  test('captures the Overview report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'insights');
    await expect(
      page.locator('[data-testid="overview-this-month"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      page.locator('[data-testid="report-basis"]:visible'),
    ).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'receipts-overview-report',
    );
  });

  test('captures the Spending report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'receipt-spending');
    await expect(
      page.locator('svg[aria-label="Receipt spending"]'),
    ).toBeVisible({ timeout: 20000 });
    await expect(page.getByText('Dairy & eggs').first()).toBeVisible();
    await captureDocShot(
      page,
      page.locator('body'),
      'receipts-spending-report',
    );
  });

  test('captures the Price History report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'receipt-prices');
    // The placeholder shows milk; the default selection is the largest-spend
    // product (fuel, with a year of fill-ups), so select milk explicitly.
    const milkRow = page.locator('[data-testid="prices-row-milk"]:visible');
    await expect(milkRow).toBeVisible({ timeout: 20000 });
    await milkRow.click();
    await expect(
      page.locator('[data-testid="price-point"]:visible').first(),
    ).toBeVisible({ timeout: 10000 });
    // The area band publishes from the seeded cohort; wait for it so the
    // captured chart shows the shaded typical-range band.
    await expect(
      page.locator('[data-testid="price-community-band"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    await captureDocShot(
      page,
      page.locator('body'),
      'receipts-price-history-report',
    );
  });

  test('captures the Stores & Savings report and the area row', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await openReport(page, 'receipt-stores');
    const milkRow = page.locator('[data-testid="stores-row-milk"]:visible');
    await expect(milkRow).toBeVisible({ timeout: 20000 });
    await expect(milkRow).toContainText('Your area', { timeout: 15000 });
    await captureDocShot(
      page,
      page.locator('body'),
      'receipts-stores-savings-report',
    );
    await captureDocShot(page, milkRow, 'receipts-stores-area-active', {
      preserveState: true,
    });
  });

  test('captures the Area Prices report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'receipt-area');
    const milkRow = page.locator('[data-testid="area-row-milk"]:visible');
    await expect(milkRow).toBeVisible({ timeout: 20000 });
    await milkRow.click();
    await expect(
      page.locator('[data-testid="area-median-line"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    // Clicking the milk row scrolls the panel; bring the area summary back
    // into view so the capture leads with it.
    await page
      .locator('[data-testid="area-summary"]:visible')
      .scrollIntoViewIfNeeded();
    await page.waitForTimeout(300);
    await captureDocShot(page, page.locator('body'), 'receipts-area-report');
  });

  test('captures the Recaps report on its yearly period', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await openReport(page, 'receipt-recap');
    await expect(
      page.locator('[data-testid="recap-cover"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    // Switch the standard date-range control to Yearly so the capture shows
    // the annual edition.
    await page.locator('.date-range-navigator__title-btn:visible').click();
    const periodPopover = page
      .locator('ion-popover:not(.overlay-hidden)')
      .last();
    await periodPopover.getByText('Yearly', { exact: true }).click();
    await expect(
      page.locator('[data-testid="recap-cover"]:visible'),
    ).toContainText(/Your \d{4} in Receipts/, { timeout: 10000 });
    await page.waitForTimeout(400);
    await captureDocShot(page, page.locator('body'), 'receipts-year-recap');
  });
});
