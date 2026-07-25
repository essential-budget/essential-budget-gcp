import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  clickToolbarAction,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const plannerUrl = (view: 'grid' | 'calendar') =>
  `/tracker/budget/${TEST_BUDGET_ID}/planner/${view}`;

async function openPlannerGrid(page: Page) {
  await page.goto(plannerUrl('grid'));
  await waitForAppReady(page);
  const grid = page
    .locator('.ag-root-wrapper')
    .filter({ visible: true })
    .first();
  await expect(grid).toBeVisible({ timeout: 20000 });
  await waitForGridToLoad(grid);
  return grid;
}

test.describe('Planner and reports documentation screenshots', () => {
  test('captures the rolling planner grid', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openPlannerGrid(page);
    await expect(
      grid
        .locator('.ag-row')
        .filter({ hasText: 'Rent' })
        .locator('svg')
        .first(),
    ).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'planner-grid');
    await captureDocShot(page, page.locator('body'), 'getting-started-planner');
  });

  test('captures the planner calendar', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(plannerUrl('calendar'));
    await waitForAppReady(page);
    const calendar = page
      .locator('.planner-calendar, .fc')
      .filter({ visible: true })
      .first();
    await expect(calendar).toBeVisible({ timeout: 20000 });
    await captureDocShot(page, calendar, 'planner-calendar');
  });

  test('captures the selected event toolbar', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openPlannerGrid(page);
    const row = grid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Groceries' })
      .first();
    await expect(row).toBeVisible();
    await clickGridRow(row);
    // Phone: the secondary actions collapse into "More options"; open it so
    // the menu items show in the shot. Desktop: they render directly in the
    // toolbar, which is the state to capture.
    const more = page
      .getByRole('button', { name: 'More options' })
      .filter({ visible: true })
      .first();
    if (await more.isVisible().catch(() => false)) {
      await more.click();
      await expect(page.getByText('Edit Event', { exact: true })).toBeVisible();
    } else {
      await expect(
        page.getByRole('button', { name: 'Edit Event', exact: true }),
      ).toBeVisible();
    }
    await captureDocShot(page, page.locator('body'), 'planner-toolbar', {
      preserveState: true,
    });
  });

  test('captures the Forecast Period dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openPlannerGrid(page);
    await page.getByRole('button', { name: 'Forecast Period' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('1 Year', { exact: true })).toBeVisible();
    await expect(modal.getByText('5 Years', { exact: true })).toBeVisible();
    await captureDocShot(page, modal, 'planner-forecast-period');
  });

  test('captures editing a Flow event', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openPlannerGrid(page);
    const row = grid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Groceries' })
      .first();
    await clickGridRow(row);
    await clickToolbarAction(page, 'Edit Event');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Edit Flow Event', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'planner-edit-flow-event');
  });

  test('captures Match Transactions input', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openPlannerGrid(page);
    await page.getByRole('button', { name: 'Match Transactions' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Match Transactions', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'matching-input');
  });

  test('captures the Select Report dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/reports/charts/category`,
    );
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Select Report' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Account Balances', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, modal, 'reports-picker');
  });

  test('captures the unresolved expenses report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto(
      `/tracker/budget/${TEST_BUDGET_ID}/reports/charts/unresolved-expenses`,
    );
    await waitForAppReady(page);
    await expect(
      page.getByText('Unresolved Expenses', { exact: true }),
    ).toBeVisible({
      timeout: 20000,
    });
    const chart = page
      .locator('.chart-full-container svg')
      .filter({ visible: true })
      .first();
    await expect(chart).toBeVisible({ timeout: 20000 });
    await expect(
      chart.locator('rect').filter({ visible: true }).first(),
    ).toBeVisible();
    await expect(
      page.getByText("You're all caught up!", { exact: true }),
    ).toHaveCount(0);
    await captureDocShot(page, chart, 'reports-unresolved-expenses');
  });
});
