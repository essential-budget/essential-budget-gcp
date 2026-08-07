/**
 * Receipt reports documentation screenshots (reports rebuild). Captures the
 * receipts.md placeholders from the Family Budget fixture, which carries a
 * full YEAR of seeded receipts (weekly groceries at two stores, fuel, dining
 * out, quarterly clothing; see seedDocScreenshotReceiptYear). The community
 * pipeline runs first so the area medians and the Price History band render
 * live (the docs user shares receipts with a Boise area, and the contributor
 * cohort also buys milk and eggs).
 */

import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';
import { runCommunityPricePipeline } from '../../utils/scheduled-jobs';

const reportRoute = (chartName: string) =>
  `/tracker/budget/${TEST_BUDGET_ID}/reports/charts/${chartName}`;

async function openReport(page: Page, chartName: string): Promise<void> {
  await page.goto(reportRoute(chartName));
  await waitForAppReady(page);
}

test.describe('Receipts page documentation screenshots', () => {
  test('captures the receipts list showcase', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/receipts`);
    await waitForAppReady(page);
    await expect(
      page.locator('[data-testid="receipt-row"]').first(),
    ).toBeVisible({ timeout: 20000 });
    await captureDocShot(page, page.locator('body'), 'receipts-showcase');
  });

  test('captures the line items card in edit mode', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/receipts`);
    await waitForAppReady(page);
    // The newest Neighborhood Market run carries the seeded coupon line, so
    // the capture shows the reduction row the doc describes.
    await page
      .getByRole('button', { name: 'Open Neighborhood Market' })
      .first()
      .click();
    await expect(
      page.locator('[data-testid="receipt-line-items-card"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    await page.getByRole('button', { name: 'Edit receipt' }).click();
    const reductionRow = page
      .locator('[data-testid^="chip-reduction-"]:visible')
      .first();
    await expect(reductionRow).toBeVisible();
    // The reduction row sits at the bottom of a long card. Wheel to the end
    // like a user, then capture WITHOUT re-scrolling (preserveScroll), so the
    // frame shows the reduction row above the Added to Budget footer.
    await page.mouse.move(300, 400);
    await page.mouse.wheel(0, 6000);
    await page.waitForTimeout(400);
    await captureDocShot(
      page,
      page.locator('[data-testid="receipt-line-items-card"]:visible'),
      'receipts-line-items',
      { preserveScroll: true },
    );
  });
});

test.describe('Receipt reports documentation screenshots', () => {
  test.beforeAll(async () => {
    await runCommunityPricePipeline();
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
    // The product list is a TreeLegend; rows carry data-legend-id, not testids.
    const milkRow = page.locator('[data-legend-id="milk"]:visible');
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
    // Show the variant tree in the shot: expand milk's receipt-name variants
    // (the chevron is the row's first cell; expanding does not change the
    // selection, so the chart still covers the whole product).
    await milkRow.locator('div').first().click();
    await expect(page.getByText('Milk Whole Gallon').first()).toBeVisible();
    // Selecting a row auto-scrolls the panel to it; bring the stats (and the
    // product search field above the list) back into the frame so the shot
    // matches its alt text, which names Latest and Best.
    await page
      .locator('.rr-stat-grid:visible')
      .first()
      .scrollIntoViewIfNeeded();
    await page.waitForTimeout(200);
    // Park the mouse: content can shift after selection, and a hover-styled
    // row under the stranded pointer reads as a second selection in the shot.
    await page.mouse.move(4, 4);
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
    // Pin the capture to deterministic data: the newest cohort week's milk
    // median is $3.78/gal (seed formula: 350 + 7 weeks * 4 cents). The
    // contribution/rollup crons can race this capture and publish short of
    // the newest week, which flips the row's savings basis between the
    // light and dark variants; re-run the pipeline until the newest week
    // is the one published.
    for (let attempt = 0; ; attempt++) {
      const published = await milkRow
        .getByText('Your area $3.78/gal')
        .isVisible()
        .catch(() => false);
      if (published) break;
      if (attempt >= 4) {
        await expect(milkRow).toContainText('Your area $3.78/gal');
      }
      await runCommunityPricePipeline();
      await page.reload();
      await waitForAppReady(page);
      await expect(milkRow).toBeVisible({ timeout: 20000 });
    }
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
    // Park the mouse so no row is hover-styled in the capture.
    await page.mouse.move(4, 4);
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
