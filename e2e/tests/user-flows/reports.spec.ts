/**
 * Charts/Reports E2E tests (overhaul plan Phase C item 5).
 *
 * The seeded Test Budget has items, schedules, and history, so every chart
 * has data; the Stranger Budget (no items) provides the no-data state.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID, STRANGER_BUDGET_ID } from '../../fixtures/test-users';
import {
  goToPreviousPeriod,
  waitForModalInteractive,
} from '../../utils/test-helpers';
import type { Page } from '@playwright/test';

async function openReports(
  page: Page,
  budgetId: string,
  chartName?: string,
): Promise<void> {
  // Entering via /reports normalizes the URL to whichever chart was selected
  // last (ChartsPage reads it from storage, defaulting to account-balance), so
  // it can land on a receipt report and render no budget chart at all. Tests
  // that assert a specific chart name it here and land deterministically.
  await page.goto(
    chartName
      ? `/tracker/budget/${budgetId}/reports/charts/${chartName}`
      : `/tracker/budget/${budgetId}/reports`,
  );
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
      'Cash Flow Bar Chart',
      'Cash Flow Diagram',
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
    // only exercise it when enabled. The helper also finds the arrow on a
    // phone, where it lives inside the period popover; the old direct locator
    // threw there and quietly took the else branch on every phone project.
    if (await goToPreviousPeriod(authedPage)) {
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

  test('Unresolved Expenses "Go to parent flow" opens the flow editor', async ({
    authedPage,
  }) => {
    // Regression guard for the chart-edit-modal consolidation: before it, the
    // Unresolved Transactions chart routed into a shared modal that was missing
    // the onEditFlow bridge, so "Go to parent flow" was a silent no-op. The
    // shared FlowEventEditModals unit now bakes the bridge in.
    await openReports(authedPage, TEST_BUDGET_ID);
    await selectChart(authedPage, 'Unresolved Expenses');

    const chartSvg = authedPage
      .locator('.chart-full-container svg')
      .filter({ visible: true })
      .first();
    await expect(chartSvg).toBeVisible({ timeout: 20000 });

    // Double-click an expense bar to open the "Edit Flow Event" dialog.
    const bar = chartSvg.locator('rect.bar').first();
    await expect(bar).toBeVisible({ timeout: 20000 });
    await bar.dblclick();

    const eventModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(eventModal);
    await expect(
      eventModal
        .locator('.eb-toolbar-title')
        .filter({ hasText: 'Edit Flow Event' }),
    ).toBeVisible({ timeout: 10000 });

    // "Go to parent flow" must close the event dialog and open the flow editor.
    await eventModal.getByText('Go to parent flow').click();

    const itemModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(itemModal);
    await expect(
      authedPage.getByText('Edit Flow', { exact: true }),
    ).toBeVisible({ timeout: 10000 });
  });

  test('a budget with no structure sends a budget report to the receipts Overview', async ({
    strangerPage,
  }) => {
    // A budget report opened on a budget with no accounts + categories + flows
    // redirects to the receipts Overview rather than rendering the "No Data
    // Available" wall - deliberate (ChartsPage: "lands on the receipts Overview
    // instead of the No Data Available wall"). This test asserted the wall and
    // so had been failing on every project since that change landed. The wall
    // is still live code, reached when a STRUCTURED budget has no events in the
    // selected period, which this fixture budget cannot produce.
    await openReports(strangerPage, STRANGER_BUDGET_ID, 'account-balance');
    await strangerPage.waitForURL(/\/reports\/charts\/insights$/, {
      timeout: 20000,
    });
    await expect(
      strangerPage.locator('[data-testid="overview-this-month"]:visible'),
    ).toBeVisible({ timeout: 20000 });
  });
});
