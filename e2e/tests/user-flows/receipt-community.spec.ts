/**
 * Community prices e2e (reports rebuild): the full contribution -> rollup ->
 * read pipeline, wired through the real cron jobs and HTTP, on a seeded
 * multi-contributor fixture, surfaced where users now see it: the area
 * medians on Stores & Savings and the weekly band on Price History.
 *
 * The fixture (scripts/database/e2e/seed-e2e-data.ts) seeds 21 distinct
 * contributors of `commmilk` in one Boise area (>= k = 20) and only 5 of
 * `commtruffle` (below it), all sharing, with RECOGNIZED units so the
 * basis-normalized contribution pools them per canonical unit. This spec:
 *   - runs the contribution + rollup cron jobs (privileged, cron-authed),
 *   - asserts `commmilk` PUBLISHES (area median present, canonical-rate
 *     converted back to the viewer's display unit) and `commtruffle` stays
 *     SUPPRESSED (k below 20), proving k-anonymity end-to-end,
 *   - asserts the weekly band reaches the Price History detail,
 *   - asserts the UI renders the area data and the honest empty state.
 *
 * Cron jobs need the CRON_AUTH_TOKEN the playwright config injects into the
 * backend; this spec sends the matching header.
 */

import { request } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import {
  COMMUNITY_BUDGET_ID,
  COMMUNITY_EMPTY_BUDGET_ID,
  TEST_USER,
} from '../../fixtures/test-users';
import { E2E_CRON_AUTH_TOKEN } from '../../fixtures/test-env';
import { createApiClient } from '../../utils/api-factory';
import { screenshotPath } from '../../utils/screenshots';

const BACKEND_URL = 'http://localhost:3000';
const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

/** Run the community pipeline jobs (idempotent: rollup upserts, contribution
 * drains the queue), so the seeded facts are staged then published. */
async function runCommunityPipeline(): Promise<void> {
  const cron = await request.newContext({
    baseURL: BACKEND_URL,
    extraHTTPHeaders: { 'X-Cron-Auth': E2E_CRON_AUTH_TOKEN },
  });
  const contrib = await cron.post('/cron/receipt-price-contribution');
  expect(contrib.ok()).toBeTruthy();
  const rollup = await cron.post('/cron/receipt-price-rollup');
  expect(rollup.ok()).toBeTruthy();
  await cron.dispose();
}

test.describe.serial('Community prices pipeline', () => {
  test.beforeAll(async () => {
    await runCommunityPipeline();
  });

  test('publishes a k-passing product and suppresses a below-k product', async () => {
    const client = await createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD);

    // The viewer is eligible (sharing + a recent legit receipt + an area), so
    // the Stores & Savings report carries area medians.
    const storesRes = await client.api.get(
      `/api/budgets/${COMMUNITY_BUDGET_ID}/receipts/reports/stores`,
    );
    expect(storesRes.ok()).toBeTruthy();
    const stores = await storesRes.json();
    expect(stores.communityStatus).toBe('on');
    expect(['N', 'S', 'C', 'P']).toContain(stores.communityLevel);

    // commmilk had 21 distinct contributors -> an area median, converted to
    // the viewer's display unit (per gallon, so in whole-dollar territory,
    // never the raw per-fl-oz canonical rate).
    const milk = stores.rows.find(
      (r: { prod: string }) => r.prod === 'commmilk',
    );
    expect(milk).toBeTruthy();
    expect(milk.areaMedian).toBeGreaterThan(100);

    // commtruffle had 5 contributors -> below k, never published.
    const truffle = stores.rows.find(
      (r: { prod: string }) => r.prod === 'commtruffle',
    );
    if (truffle) {
      expect(truffle.areaMedian).toBeNull();
    }

    // The weekly band reaches the Price History detail for commmilk.
    const detailRes = await client.api.get(
      `/api/budgets/${COMMUNITY_BUDGET_ID}/receipts/reports/prices/commmilk`,
    );
    expect(detailRes.ok()).toBeTruthy();
    const detail = await detailRes.json();
    expect(detail.community).not.toBeNull();
    expect(detail.community.weeks.length).toBeGreaterThanOrEqual(3);

    await client.dispose();
  });

  test('Stores & Savings renders the area comparison for a dense budget', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'receipt-stores'));
    const milkRow = authedPage.locator(
      '[data-testid="stores-row-commmilk"]:visible',
    );
    await expect(milkRow).toBeVisible({ timeout: 15000 });
    await expect(milkRow).toContainText('Your area');
    await expect(
      authedPage.locator('[data-testid="stores-community-note"]:visible'),
    ).toBeVisible();
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'stores-area-comparison'),
      fullPage: false,
    });
  });

  test('Price History draws the area band for a dense budget', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'receipt-prices'));
    await expect(
      authedPage.locator('[data-testid="prices-row-commmilk"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    await authedPage
      .locator('[data-testid="prices-row-commmilk"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="price-community-band"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authedPage.locator('[data-testid="prices-community-note"]:visible'),
    ).toBeVisible();
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'price-history-area-band'),
      fullPage: false,
    });
  });

  test('Area Prices lists published taxonomy products with a weekly band', async ({
    authedPage,
  }, testInfo) => {
    // The community report proper: taxonomy products published for the
    // viewer's area (21 Boise contributors of Whole milk + Eggs), each
    // browsable even when the viewer never bought it.
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'receipt-area'));
    const milkRow = authedPage.locator('[data-testid="area-row-milk"]:visible');
    await expect(milkRow).toBeVisible({ timeout: 15000 });
    // Volume products read per gallon (viewer display unit or class default),
    // never the raw canonical per-fl-oz rate.
    await expect(milkRow).toContainText('/gal');
    await expect(
      authedPage.locator('[data-testid="area-row-eggs"]:visible'),
    ).toBeVisible();
    // The synthetic non-taxonomy cohort product must never leak in.
    await expect(
      authedPage.locator('[data-testid="area-row-commmilk"]'),
    ).toHaveCount(0);
    // Selecting a product draws the weekly band + median line.
    await milkRow.click();
    await expect(
      authedPage.locator('[data-testid="area-median-line"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authedPage.locator('[data-testid="area-note"]:visible'),
    ).toBeVisible();
    await authedPage.waitForTimeout(600);
    await authedPage.screenshot({
      path: screenshotPath(testInfo, 'area-prices-report'),
      fullPage: false,
    });

    // The gear switches the level; Country is always offered once published.
    await authedPage
      .locator('[data-testid="chart-settings-btn"]:visible')
      .click();
    await authedPage.locator('[data-testid="area-level-N"]:visible').click();
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(
      authedPage.locator('[data-testid="area-summary"]:visible'),
    ).toContainText('the country', { timeout: 15000 });
  });

  test('an empty budget shows the honest empty state, never fabricated data', async ({
    authedPage,
  }) => {
    await authedPage.goto(
      chartRoute(COMMUNITY_EMPTY_BUDGET_ID, 'receipt-stores'),
    );
    await expect(
      authedPage.getByText('Buy the same products at two stores', {
        exact: false,
      }),
    ).toBeVisible({ timeout: 15000 });
  });
});
