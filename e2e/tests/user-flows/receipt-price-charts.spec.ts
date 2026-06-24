/**
 * Receipt price-analytics capture (Plan 2, Phase 2.0b). The other insights spec
 * drills past the visualizations into the receipt modal, so its end-of-test
 * screenshot never shows the charts cleanly. This spec ENDS on each
 * visualization and crops a clean element shot of it:
 *   - the Price Watch card (per-product sparklines), and
 *   - the product-detail price-over-time chart (a dot per purchase).
 *
 * Output: each crop is saved to this test's Playwright output dir (under the
 * gitignored e2e/test-results tree), plus the auto full-page shot.
 * Seed: INSIGHTS_BUDGET_ID has Milk + Eggs across three months / two stores.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { INSIGHTS_BUDGET_ID } from '../../fixtures/test-users';

const insightsRoute = (budgetId: string) =>
  `/tracker/budget/${budgetId}/reports/charts/insights`;

test.describe('Receipt price-chart captures', () => {
  test('captures the Price Watch sparklines and the price-over-time chart', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto(insightsRoute(INSIGHTS_BUDGET_ID));

    // 1) Price Watch card (per-product sparklines).
    const priceWatch = authedPage.locator(
      '[data-testid="insight-pricewatch"]:visible',
    );
    await expect(priceWatch).toBeVisible({ timeout: 20000 });
    // A product row (each carries its own sparkline) has rendered.
    await expect(
      authedPage.locator('[data-testid="pricewatch-row-milk"]:visible'),
    ).toBeVisible();
    // Let the D3 sparkline paths settle before the shot.
    await authedPage.waitForTimeout(700);
    await priceWatch.screenshot({
      path: testInfo.outputPath('price-watch-sparklines.png'),
    });

    // 2) Drill into the product detail -> price-over-time chart.
    await authedPage
      .locator('[data-testid="pricewatch-row-milk"]:visible')
      .first()
      .click();
    const detail = authedPage.locator(
      '[data-testid="insight-product-detail"]:visible',
    );
    await expect(detail).toBeVisible({ timeout: 10000 });
    const chart = detail.locator('.insight-chart');
    await expect(chart).toBeVisible({ timeout: 10000 });
    // At least one purchase dot has rendered.
    await expect(detail.locator('.insight-chart__dot').first()).toBeVisible();
    // Let the D3 enter-transition settle before the shot.
    await authedPage.waitForTimeout(700);

    await chart.screenshot({
      path: testInfo.outputPath('price-over-time-chart.png'),
    });
    await detail.screenshot({
      path: testInfo.outputPath('product-detail.png'),
    });
  });
});
