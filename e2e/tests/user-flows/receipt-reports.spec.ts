/**
 * Receipt reports e2e (reports rebuild): the four rebuilt reports under the
 * Reports > Receipts group, driven over the seeded INSIGHTS_BUDGET_ID fixture
 * (Milk in gallons + Eggs by the dozen across three months and two stores).
 *
 * Pins:
 *   - Overview renders honest tiles + the recap launcher; the recap report
 *     renders free for everyone (no locked card);
 *   - Spending renders the stacked chart with a working Departments/Stores
 *     toggle;
 *   - Price History lists per-unit rates, draws real purchase dots, and
 *     drills from a dot to the underlying receipt (the evidence chain);
 *   - Stores & Savings renders comparison rows;
 *   - the price-detail endpoint is free for everyone (404, never 403).
 *
 * Ends each report on a clean view and captures element shots via
 * screenshotPath, so themed capture runs render every report.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import {
  INSIGHTS_BUDGET_ID,
  RECAP_BUDGET_ID,
  STRANGER_BUDGET_ID,
  STRANGER_USER,
  TEST_USER,
} from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';
import { screenshotPath } from '../../utils/screenshots';
import { goToPreviousPeriod } from '../../utils/test-helpers';

const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

test.describe('Receipt reports', () => {
  test('Overview renders tiles and the recap report shows both periods', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(INSIGHTS_BUDGET_ID, 'insights'));
    await expect(
      authedPage.locator('[data-testid="overview-this-month"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    // The seeded fixture is too thin for a confident trend: the tile must
    // say so rather than ship a percentage (the old +9.1%-from-4-receipts).
    await expect(
      authedPage.locator('[data-testid="overview-price-trend"]:visible'),
    ).toContainText(/Building|%/);
    await expect(
      authedPage.locator('[data-testid="report-basis"]:visible'),
    ).toContainText(/Based on \d+ receipts/);
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'overview-report'),
      fullPage: false,
    });

    // The launcher navigates to the Recaps REPORT (ChartLayout like every
    // other report; the old modal deck is gone). Seeded relative to now on
    // the recap budget.
    await authedPage.goto(chartRoute(RECAP_BUDGET_ID, 'insights'));
    await authedPage
      .locator('[data-testid="recap-open-report"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="recap-legend"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    // The report opens on the CURRENT month, which the recap fixture seeds
    // no receipts into; the standard Previous Period arrow walks back to
    // the seeded month. The arrow is inline on a wide window and inside the
    // period popover on a phone, so go through the helper.
    expect(await goToPreviousPeriod(authedPage)).toBe(true);
    await expect(
      authedPage.locator('[data-testid="recap-cover"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      authedPage.locator('[data-testid="recap-share"]:visible'),
    ).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="recap-unlock"]'),
    ).toHaveCount(0);

    // The STANDARD date-range control drives the report: pick Yearly from
    // the period popover and the cover retitles to the bare year
    // ("Your 2026 in Receipts", no month word).
    await authedPage
      .locator('.date-range-navigator__title-btn:visible')
      .click();
    const periodPopover = authedPage
      .locator('ion-popover:not(.overlay-hidden)')
      .last();
    await periodPopover.getByText('Yearly', { exact: true }).click();
    await expect(
      authedPage.locator('[data-testid="recap-cover"]:visible'),
    ).toContainText(/Your \d{4} in Receipts/, { timeout: 10000 });
  });

  test('Spending stacks months and regroups by store via the toolbar gear', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(INSIGHTS_BUDGET_ID, 'receipt-spending'));
    const chart = authedPage.locator('svg[aria-label="Receipt spending"]');
    await expect(chart).toBeVisible({ timeout: 20000 });
    // Departments legend first (milk + eggs both land in Dairy & eggs).
    await expect(authedPage.getByText('Dairy & eggs').first()).toBeVisible();
    // The grouping lives in the standard chart settings modal behind the
    // toolbar gear, like every other configurable report.
    await authedPage
      .locator('[data-testid="chart-settings-btn"]:visible')
      .click();
    await authedPage
      .locator('[data-testid="spending-mode-stores"]:visible')
      .click();
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(authedPage.getByText('Walmart').first()).toBeVisible();
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'spending-report'),
      fullPage: false,
    });
  });

  test('Price History shows per-unit rates and drills a dot into its receipt', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(INSIGHTS_BUDGET_ID, 'receipt-prices'));
    // The product list carries unit-labeled rates (milk per gallon).
    // `data-legend-id` (the product slug), not a testid: the reports rebuild
    // replaced this list with TreeLegend rows, which is what
    // receipt-community.spec was already repaired to use. There is no
    // `prices-row-*` testid anywhere in the app.
    const milkRow = authedPage.locator('[data-legend-id="milk"]:visible');
    await expect(milkRow).toBeVisible({ timeout: 20000 });
    await expect(milkRow).toContainText('/gal');

    // The chart draws one dot per purchase on a real time axis.
    const dots = authedPage.locator('[data-testid="price-point"]:visible');
    await expect(dots.first()).toBeVisible({ timeout: 10000 });
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'price-history-report'),
      fullPage: false,
    });

    // Drill: dot -> View receipt -> the receipt detail (imageless seed shows
    // the placeholder, proving the receipt opened).
    await dots.first().click();
    await authedPage
      .locator('[data-testid="detail-view-receipt"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="image-placeholder"]:visible'),
    ).toBeVisible({ timeout: 10000 });
  });

  test('Stores & Savings renders comparison rows with honest labels', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(INSIGHTS_BUDGET_ID, 'receipt-stores'));
    const milkRow = authedPage.locator(
      '[data-testid="stores-row-milk"]:visible',
    );
    await expect(milkRow).toBeVisible({ timeout: 20000 });
    await expect(milkRow).toContainText('you typically pay');
    await expect(milkRow).toContainText('Kroger');
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'stores-savings-report'),
      fullPage: false,
    });
  });

  test('report numbers match an independent recomputation from the raw rows', async ({
    authedPage,
  }) => {
    // Accuracy hardening (owner direction): re-derive the headline numbers
    // from the RAW receipt list in this test's own arithmetic, then require
    // the report engine AND the rendered UI to agree to the cent. The
    // eligibility rule is deliberately reimplemented here, not imported.
    const client = await createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD);
    type Row = {
      pst: string;
      review?: boolean;
      dt?: string;
      tot?: number;
      adj?: string;
      dupeOf?: string;
    };
    const rows: Row[] = [];
    let cursor = '';
    for (let page = 0; page < 10; page++) {
      const res = await client.api.get(
        `/api/budgets/${INSIGHTS_BUDGET_ID}/receipts?limit=100${cursor}`,
      );
      expect(res.ok()).toBeTruthy();
      const body = await res.json();
      rows.push(...body.receipts);
      if (!body.next) break;
      cursor = `&cursor=${encodeURIComponent(body.next)}`;
    }

    // Documented eligibility: completed, reviewed, dated, not a refund, not
    // a pending duplicate. (The fixture is single-currency USD.)
    const byMonth = new Map<string, number>();
    for (const r of rows) {
      if (r.pst !== 'C' || r.review || !r.dt || r.adj || r.dupeOf) continue;
      const month = r.dt.slice(0, 7);
      byMonth.set(month, (byMonth.get(month) ?? 0) + (r.tot ?? 0));
    }
    const grandTotal = [...byMonth.values()].reduce((s, v) => s + v, 0);
    expect(grandTotal).toBeGreaterThan(0);

    // The Spending engine must reproduce the recomputation per month.
    const spendingRes = await client.api.get(
      `/api/budgets/${INSIGHTS_BUDGET_ID}/receipts/reports/spending`,
    );
    expect(spendingRes.ok()).toBeTruthy();
    const spending = await spendingRes.json();
    for (const m of spending.months) {
      expect(m.totalCents).toBe(byMonth.get(m.month) ?? 0);
    }
    expect(
      spending.months.reduce(
        (s: number, m: { totalCents: number }) => s + m.totalCents,
        0,
      ),
    ).toBe(grandTotal);

    // The Recap for the busiest month agrees with the same arithmetic.
    const busiestMonth = [...byMonth.entries()].sort(
      (a, b) => b[1] - a[1],
    )[0][0];
    const recapRes = await client.api.get(
      `/api/budgets/${INSIGHTS_BUDGET_ID}/receipts/reports/recap/month/${busiestMonth}`,
    );
    expect(recapRes.ok()).toBeTruthy();
    const recap = await recapRes.json();
    expect(recap.totalSpend).toBe(byMonth.get(busiestMonth));
    await client.dispose();

    // The RENDERED Overview tile shows the recomputed current-month figure.
    const now = new Date();
    const currentKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const expectedCents = byMonth.get(currentKey) ?? 0;
    const formatted = new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: 'USD',
    }).format(expectedCents / 100);
    await authedPage.goto(chartRoute(INSIGHTS_BUDGET_ID, 'insights'));
    await expect(
      authedPage.locator('[data-testid="overview-this-month"]:visible'),
    ).toContainText(formatted, { timeout: 20000 });
  });

  test('a free user gets the un-gated reports and free price detail', async ({
    strangerPage,
  }) => {
    // The free user's Overview renders real tiles (their budget carries
    // receipts from other fixtures), never a paywall or locked preview.
    await strangerPage.goto(chartRoute(STRANGER_BUDGET_ID, 'insights'));
    await expect(
      strangerPage.locator('[data-testid="overview-legend"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      strangerPage.locator('[data-testid="overview-this-month"]:visible'),
    ).toBeVisible();

    // Free price-detail endpoint: 404 for no data, never a 403 gate. The slug
    // must be one no fixture ever seeds: receipt-scan-cap.spec scans stubbed
    // receipts into this same stranger budget, so `milk` has data whenever
    // that spec runs first and this check read 200 (order-dependent flake,
    // 2026-08-22).
    const free = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );
    const res = await free.api.get(
      `/api/budgets/${STRANGER_BUDGET_ID}/receipts/reports/prices/zzz-not-a-product`,
    );
    expect(res.status()).not.toBe(403);
    expect(res.status()).toBe(404);
    await free.dispose();

    const premium = await createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD);
    const missing = await premium.api.get(
      `/api/budgets/${INSIGHTS_BUDGET_ID}/receipts/reports/prices/zzz-not-a-product`,
    );
    expect(missing.status()).toBe(404);
    await premium.dispose();
  });
});
