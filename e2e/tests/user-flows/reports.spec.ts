/**
 * Charts/Reports E2E tests (overhaul plan Phase C item 5).
 *
 * The seeded Test Budget has items, schedules, and history, so every chart
 * has data; the Stranger Budget (no items) provides the no-data state.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID, STRANGER_BUDGET_ID } from '../../fixtures/test-users';
import { waitForModalInteractive } from '../../utils/test-helpers';
import type { Page } from '@playwright/test';

async function openReports(page: Page, budgetId: string): Promise<void> {
  await page.goto(`/tracker/budget/${budgetId}/reports`);
  await expect(page.locator('ion-tab-button[tab="reports"]')).toHaveClass(
    /tab-selected/,
    { timeout: 15000 },
  );
}

/** Switch charts via the chart selector modal. */
async function selectChart(page: Page, chartName: string): Promise<void> {
  // One toolbar per responsive layout: target the visible instance
  await page
    .locator('[data-testid="chart-select-btn"]')
    .filter({ visible: true })
    .first()
    .click();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  await modal
    .locator('ion-item')
    .filter({ hasText: chartName })
    .first()
    .click();
  await expect(modal).not.toBeVisible({ timeout: 5000 });
}

test.describe('Reports', () => {
  test('charts render with data and survive switching', async ({
    authedPage,
  }) => {
    await openReports(authedPage, TEST_BUDGET_ID);

    // The default chart renders an SVG
    const chartSvg = authedPage
      .locator('.chart-full-container svg')
      .filter({ visible: true })
      .first();
    await expect(chartSvg).toBeVisible({ timeout: 20000 });

    // Walk through each chart type; every one must render without dying
    for (const chart of [
      'All Expenses by Category',
      'Bar Chart',
      'Flow Diagram',
      'Account Balances',
      'Unresolved Expenses',
    ]) {
      await selectChart(authedPage, chart);
      await expect(
        authedPage
          .locator('.chart-full-container svg')
          .filter({ visible: true })
          .first(),
      ).toBeVisible({ timeout: 20000 });
    }
  });

  test('period navigation re-renders the chart', async ({ authedPage }) => {
    await openReports(authedPage, TEST_BUDGET_ID);
    const chartSvg = authedPage
      .locator('.chart-full-container svg')
      .filter({ visible: true })
      .first();
    await expect(chartSvg).toBeVisible({ timeout: 20000 });

    // Navigate one period back and return to today; the chart stays alive.
    // Some charts disable period navigation (e.g. at the history limit) -
    // only exercise it when enabled.
    const prev = authedPage
      .getByRole('button', { name: /Previous Period/i })
      .filter({ visible: true })
      .first();
    if (await prev.isEnabled().catch(() => false)) {
      await prev.click();
      await expect(chartSvg).toBeVisible({ timeout: 15000 });
      const goToday = authedPage.getByText('Go to Today').first();
      if (await goToday.isVisible().catch(() => false)) {
        await goToday.click();
      }
      await expect(chartSvg).toBeVisible({ timeout: 15000 });
    } else {
      // Some charts have no period navigation; the assertion is that the
      // page did not crash
      await expect(chartSvg).toBeVisible();
    }
  });

  test('a budget without items shows the no-data state', async ({
    strangerPage,
  }) => {
    await openReports(strangerPage, STRANGER_BUDGET_ID);
    await expect(
      strangerPage
        .locator('.charts-empty-state')
        .filter({ visible: true })
        .first(),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      strangerPage.getByText('No Data Available').first(),
    ).toBeVisible();
  });
});
