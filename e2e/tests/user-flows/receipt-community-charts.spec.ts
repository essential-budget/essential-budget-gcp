/**
 * Community Insights chart captures (Plan 2.5 correction). Each of the four
 * community charts is its own report under the Receipts group; this spec ENDS on
 * each one and crops a clean element + full-layout shot, so a capture run
 * renders every chart at the run's viewport (e.g. test:e2e:screenshots on a
 * phone, or test:e2e:receipt-themes on desktop + Medieval):
 *   - You vs your area (over-time band + your dots + the gap tint),
 *   - Savings Finder (overpay bubbles),
 *   - Store cheat-sheet (per-store heatmap),
 *   - Basket vs area (annualized waterfall).
 *
 * Output: each crop is saved via screenshotPath() to the organized, gitignored
 * e2e/screenshots/<project>/<suite>/ tree. Seed: COMMUNITY_BUDGET_ID has
 * testUser as an eligible viewer over an 8-week milk+bread series at 3 stores;
 * the cron jobs publish the rollups the charts read.
 */

import { request } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import { COMMUNITY_BUDGET_ID } from '../../fixtures/test-users';
import { E2E_CRON_AUTH_TOKEN } from '../../fixtures/test-env';
import { screenshotPath } from '../../utils/screenshots';

const BACKEND_URL = 'http://localhost:3000';
const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

/** Stage + publish the seeded community facts (idempotent), so the charts read
 * real rollups. */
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

test.describe.serial('Community Insights chart captures', () => {
  test.beforeAll(async () => {
    await runCommunityPipeline();
  });

  test('captures all four community charts', async ({
    authedPage,
  }, testInfo) => {
    const settle = 900; // let the D3 enter-transitions finish before the shot
    // The full report layout (toolbar + legend title + chart), so the title
    // position + the toolbar gear menu (no inline segments) are verifiable.
    const layout = authedPage.locator('.page-layout');

    // 1) You vs your area (over time).
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-trend'));
    const trend = authedPage.locator(
      'svg[aria-label="Your price vs your area over time"]',
    );
    await expect(trend).toBeVisible({ timeout: 20000 });
    await expect(
      authedPage.locator('[data-testid="community-trend-legend"]:visible'),
    ).toBeVisible();
    await authedPage.waitForTimeout(settle);
    await trend.screenshot({
      path: screenshotPath(testInfo, 'you-vs-area.png'),
    });
    await layout.screenshot({
      path: screenshotPath(testInfo, 'you-vs-area-layout.png'),
    });

    // 2) Savings Finder (bubbles).
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-savings'));
    const savings = authedPage.locator(
      'svg[aria-label="Where you overpay vs your area"]',
    );
    await expect(savings).toBeVisible({ timeout: 20000 });
    await authedPage.waitForTimeout(settle);
    await savings.screenshot({
      path: screenshotPath(testInfo, 'savings-finder.png'),
    });
    await layout.screenshot({
      path: screenshotPath(testInfo, 'savings-finder-layout.png'),
    });

    // 3) Store cheat-sheet (heatmap).
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-stores'));
    const stores = authedPage.locator(
      'svg[aria-label="Cheapest store per product"]',
    );
    await expect(stores).toBeVisible({ timeout: 20000 });
    await authedPage.waitForTimeout(settle);
    await stores.screenshot({
      path: screenshotPath(testInfo, 'store-cheat-sheet.png'),
    });
    await layout.screenshot({
      path: screenshotPath(testInfo, 'store-cheat-sheet-layout.png'),
    });

    // 4) Basket vs area (waterfall).
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-basket'));
    const basket = authedPage.locator(
      'svg[aria-label="Your basket vs your area, annualized"]',
    );
    await expect(basket).toBeVisible({ timeout: 20000 });
    await expect(
      authedPage.locator('[data-testid="basket-net"]:visible'),
    ).toBeVisible();
    await authedPage.waitForTimeout(settle);
    await basket.screenshot({
      path: screenshotPath(testInfo, 'basket-waterfall.png'),
    });
    await layout.screenshot({
      path: screenshotPath(testInfo, 'basket-waterfall-layout.png'),
    });
  });
});
