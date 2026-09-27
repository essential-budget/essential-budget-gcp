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

  // --- reports.md ---------------------------------------------------------
  // One capture per report body, plus one settings dialog. All read the seeded
  // Family Budget planner rows, so they run BEFORE the two resolve tests at
  // the bottom of this file.
  const reportRoute = (chartName: string) =>
    `/tracker/budget/${TEST_BUDGET_ID}/reports/charts/${chartName}`;

  /**
   * `title` is the report's own name in the legend header, which only renders
   * once that report is mounted. `legendTotal` is a legend row the report
   * prints only when it found data, so waiting on it means the shot is never
   * taken over an empty frame. Neither assertion reaches into the SVG: the
   * first `svg` inside the chart container is an icon, not the chart.
   */
  async function openReport(
    page: Page,
    chartName: string,
    title: string,
    legendTotal: string,
  ) {
    await page.goto(reportRoute(chartName));
    await waitForAppReady(page);
    await expect(page.getByText(title, { exact: true }).first()).toBeVisible({
      timeout: 20000,
    });
    await expect(page.getByText(legendTotal).first()).toBeVisible({
      timeout: 20000,
    });
  }

  /**
   * Family Budget's pay period is two weeks, which leaves the category and
   * cash-flow reports with almost nothing to draw. Monthly gives them the
   * full set of seeded flows. The period is device-local and each test gets a
   * fresh context, so this does not leak into the other captures.
   */
  async function setPeriodToMonthly(page: Page) {
    await page.getByRole('button', { name: 'Change time period' }).click();
    const popover = page
      .locator('ion-popover')
      .filter({ visible: true })
      .last();
    await expect(popover).toBeVisible();
    await popover.getByText('Monthly', { exact: true }).click();
    await expect(popover).toBeHidden();
  }

  test('captures the Account Balances report', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'account-balance', 'Account Balances', 'Total');
    // Park the pointer clear of the plot: a hover pops a tooltip that reads
    // as part of the chart in the shot.
    await page.mouse.move(0, 0);
    await captureDocShot(
      page,
      page.locator('body'),
      'reports-account-balances',
    );
  });

  test('captures the All Expenses by Category report', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await openReport(
      page,
      'category',
      'All Expenses by Category',
      'Total Expenses',
    );
    await setPeriodToMonthly(page);
    // A hover fills the sunburst's centre, which reads as a selection.
    await page.mouse.move(0, 0);
    await captureDocShot(
      page,
      page.locator('body'),
      'reports-category-sunburst',
    );
  });

  test('captures the Cash Flow Bar Chart', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'cashflow-bars', 'Cash Flow Bar Chart', 'Net Flow');
    await setPeriodToMonthly(page);
    await page.mouse.move(0, 0);
    await captureDocShot(page, page.locator('body'), 'reports-cash-flow-bars');
  });

  test('captures the Cash Flow Diagram', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openReport(page, 'cashflow-sankey', 'Cash Flow Diagram', 'Net Flow');
    await setPeriodToMonthly(page);
    await page.mouse.move(0, 0);
    await captureDocShot(page, page.locator('body'), 'reports-flow-diagram');
  });

  test('captures the Cash Flow Diagram chart settings', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await openReport(page, 'cashflow-sankey', 'Cash Flow Diagram', 'Net Flow');
    // The gear collapses into "More options" on the phone toolbar, so go
    // through the helper rather than assuming it is on the bar.
    await clickToolbarAction(page, 'Chart Settings');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Chart Settings - Cash Flow Diagram', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText('Show inner labels')).toBeVisible();
    await captureDocShot(page, modal, 'reports-chart-settings');
  });

  // --- transactions.md ---------------------------------------------------
  // Every non-transfer event carries the Transactions section; the seeded
  // Groceries flow (seed-e2e-data) also shows the progress bar. Rows are added
  // through the inline form and the dialog is then discarded, so nothing
  // persists and the later tests in this file still see the seeded state.
  test('captures the Transactions section states', async ({ authedPage }) => {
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

    const addTransaction = modal.getByRole('button', {
      name: 'Add transaction',
    });
    await expect(addTransaction).toBeVisible();

    // 1. The empty inline form.
    await addTransaction.click();
    await expect(modal.getByText('Description (optional)')).toBeVisible();
    await captureDocShot(page, modal, 'transactions-add-form', {
      preserveState: true,
    });

    // 2. Two saved rows, so the progress bar and running total have content.
    const fillAndSave = async (amount: string, description: string) => {
      // Amount is the CurrencyInput in the Date/Amount row; description is the
      // full-width input below it.
      await modal
        .locator('.inline-transaction-fields ion-input input')
        .last()
        .fill(amount);
      await modal
        .locator('ion-input.no-underline input')
        .last()
        .fill(description);
      await modal.getByRole('button', { name: 'Save transaction' }).click();
    };
    await fillAndSave('63.41', 'Corner Market');
    await addTransaction.click();
    await expect(modal.getByText('Description (optional)')).toBeVisible();
    await fillAndSave('48.10', 'Farm Stand');

    await expect(modal.getByText('Corner Market')).toBeVisible();
    await expect(modal.getByText('Farm Stand')).toBeVisible();
    await captureDocShot(page, modal, 'transactions-list', {
      preserveState: true,
    });

    // 3. The inline delete confirmation on one row.
    // Rows are newest first, so the second one is the $63.41 Corner Market
    // entry the page's prose and this capture's alt text both name.
    await modal
      .getByRole('button', { name: 'Delete transaction' })
      .nth(1)
      .click();
    await expect(modal.getByText(/^Delete .* transaction\?$/)).toBeVisible();
    await captureDocShot(page, modal, 'transactions-delete-confirmation', {
      preserveState: true,
    });

    // Leave the seeded event untouched for the tests that follow.
    await page.keyboard.press('Escape');
    const discard = page.getByRole('button', { name: 'Discard changes' });
    if (await discard.isVisible().catch(() => false)) {
      await discard.click();
    }
  });

  // --- matching-and-resolving.md ------------------------------------------
  test('captures the match review screen', async ({ authedPage }) => {
    const page = authedPage as Page;
    await openPlannerGrid(page);
    // The dialog takes its budget id from app context, which hydrates after
    // the grid's own data. Without this the request posts an empty budget id
    // and the backend rejects it. The header name is the app-context signal.
    await expect(page.getByText('Family Budget').first()).toBeVisible({
      timeout: 20000,
    });
    await page.getByRole('button', { name: 'Match Transactions' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Dates are derived so the rows land inside the matcher's date tolerance
    // (5 days monthly for Rent, 2 days weekly for Groceries) whenever the
    // suite runs. Neither flow carries a Bank Transaction Merchant Name, so
    // date and amount decide the match.
    const iso = (d: Date) => d.toISOString().slice(0, 10);
    const today = new Date();
    const firstOfMonth = new Date(
      Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1),
    );
    const lastMonday = new Date(today);
    lastMonday.setUTCDate(
      lastMonday.getUTCDate() - ((lastMonday.getUTCDay() + 6) % 7),
    );
    // Rent (due on a single date) matches on date and amount. Groceries is
    // due over a date range, and that matcher ignores amount but requires the
    // description to contain the flow's name, so these carry "GROCERIES".
    const csv = [
      'Date,Description,Amount',
      `${iso(firstOfMonth)},RENT PAYMENT,-1800.00`,
      `${iso(lastMonday)},GROCERIES CORNER MARKET,-63.41`,
      `${iso(lastMonday)},GROCERIES FARM STAND,-48.10`,
    ].join('\n');

    await modal.locator('input[type="file"]').setInputFiles({
      name: 'statement.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from(csv, 'utf-8'),
    });

    // The account picker only populates once the budget's accounts have
    // hydrated, and the request carries the selected budget id, so waiting on
    // it avoids posting before the app context has settled.
    await expect(modal.locator('ion-select').first()).toBeVisible();
    await expect(modal.locator('ion-select').first()).toContainText('Checking');

    await modal.getByRole('button', { name: 'Analyze' }).click();

    const review = page.locator('ion-modal.show-modal').last();
    await expect(
      review.getByText('Review Transaction Matches', { exact: true }),
    ).toBeVisible({ timeout: 60000 });
    await expect(review.getByText('Match Summary')).toBeVisible();
    // Expand the first account card so the matches themselves are in frame.
    await review.locator('ion-card').nth(1).click();
    await captureDocShot(page, review, 'matching-review', {
      preserveState: true,
    });

    await page.keyboard.press('Escape');
    const closeAnyway = page.getByRole('button', { name: 'Close Anyway' });
    if (await closeAnyway.isVisible().catch(() => false)) {
      await closeAnyway.click();
    }
  });

  // Resolves an event, so it runs last: everything above expects the seeded
  // planner rows to still be present.
  test('captures the Undo confirmation dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openPlannerGrid(page);
    await expect(page.getByText('Family Budget').first()).toBeVisible({
      timeout: 20000,
    });
    const row = grid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Rent' })
      .first();
    await clickGridRow(row);
    // Resolve acts on the toolbar's selected event, so the click must land
    // after the selection has actually registered on the row.
    await expect(row).toHaveClass(/ag-row-selected/, { timeout: 10000 });
    // Navigating away immediately cancels the in-flight resolve, so wait for
    // the round trip before leaving the planner.
    const resolved = page.waitForResponse(
      (r) =>
        r.url().includes('/resolve-event') && r.request().method() === 'POST',
      { timeout: 30000 },
    );
    await clickToolbarAction(page, 'Resolve Event');
    expect((await resolved).status()).toBe(200);

    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);
    await waitForAppReady(page);
    const historyGrid = page
      .locator('.ag-root-wrapper')
      .filter({ visible: true })
      .first();
    await expect(historyGrid).toBeVisible({ timeout: 20000 });
    await waitForGridToLoad(historyGrid);
    // seed-e2e-data pre-seeds a resolved Rent row at $1,500.00 with no
    // schedule hash, which is deliberately not undoable. The row resolved
    // above carries the doc fixture's $1,800.00 schedule amount, so match on
    // that to select the undoable one.
    const historyRow = historyGrid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Rent' })
      .filter({ hasText: '$1,800.00' })
      .first();
    await expect(historyRow).toBeVisible({ timeout: 20000 });
    await clickGridRow(historyRow);
    // Undo eligibility is checked asynchronously after selection, so the
    // button starts disabled and enables once that check returns.
    const undoButton = page
      .getByRole('button', { name: 'Undo Action' })
      .filter({ visible: true })
      .first();
    await expect(undoButton).toBeEnabled({ timeout: 20000 });
    // The enabled Undo Action button over a selected row is its own shot on
    // history-and-undo.md; take it before the dialog covers the toolbar.
    await captureDocShot(page, page.locator('body'), 'history-undo-action');
    await undoButton.click();

    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Restore to Planner')).toBeVisible();
    await expect(modal.getByText('Reverse Balance Change')).toBeVisible();
    await captureDocShot(page, modal, 'matching-undo', {
      preserveState: true,
    });
    // Same frame, second home: this is the toggle form of the dialog that
    // history-and-undo.md documents.
    await captureDocShot(page, modal, 'history-undo-balance', {
      preserveState: true,
    });
  });

  // Also resolves an event. Takes the SECOND Groceries occurrence: the first
  // is the one the Transactions captures above open, and a row near the top
  // needs no scrolling, which is what makes the selection stable (a row that
  // has to be scrolled into view can be re-virtualised out from under a
  // positional locator between the click and the assertion).
  test('captures the undo dialog for an event with transactions', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const grid = await openPlannerGrid(page);
    await expect(page.getByText('Family Budget').first()).toBeVisible({
      timeout: 20000,
    });
    const plannerRow = grid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Groceries' })
      .nth(1);
    await clickGridRow(plannerRow);
    await clickToolbarAction(page, 'Edit Event');
    const eventModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(eventModal);

    // One saved transaction is all this needs: the dialog drops the balance
    // toggle whenever the resolved event carried any transaction at all.
    await eventModal.getByRole('button', { name: 'Add transaction' }).click();
    await expect(eventModal.getByText('Description (optional)')).toBeVisible();
    await eventModal
      .locator('.inline-transaction-fields ion-input input')
      .last()
      .fill('25.00');
    await eventModal
      .locator('ion-input.no-underline input')
      .last()
      .fill('Corner Market');
    await eventModal.getByRole('button', { name: 'Save transaction' }).click();
    await expect(eventModal.getByText('Corner Market')).toBeVisible();
    // Transactions only reach the server when the dialog itself is saved.
    const saved = page.waitForResponse(
      (r) => r.url().includes('/changes') && r.request().method() !== 'GET',
      { timeout: 30000 },
    );
    await eventModal.getByRole('button', { name: 'Save' }).click();
    await saved;

    // Saving the dialog leaves the event selected, and the grid toggles
    // selection off when an already selected row is clicked again, so resolve
    // straight from the toolbar rather than re-selecting.
    await expect(
      grid.locator('.ag-row-selected').filter({ hasText: 'Groceries' }).first(),
    ).toBeVisible({ timeout: 10000 });
    const resolved = page.waitForResponse(
      (r) =>
        r.url().includes('/resolve-event') && r.request().method() === 'POST',
      { timeout: 30000 },
    );
    await clickToolbarAction(page, 'Resolve Event');
    expect((await resolved).status()).toBe(200);

    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);
    await waitForAppReady(page);
    const historyGrid = page
      .locator('.ag-root-wrapper')
      .filter({ visible: true })
      .first();
    await expect(historyGrid).toBeVisible({ timeout: 20000 });
    await waitForGridToLoad(historyGrid);
    const historyRow = historyGrid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Groceries' })
      .first();
    await expect(historyRow).toBeVisible({ timeout: 20000 });
    await clickGridRow(historyRow);
    const undoButton = page
      .getByRole('button', { name: 'Undo Action' })
      .filter({ visible: true })
      .first();
    await expect(undoButton).toBeEnabled({ timeout: 20000 });
    await undoButton.click();

    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Restore to Planner')).toBeVisible();
    // Exact: the note under this row also contains "account balance", and
    // getByText matches substrings case-insensitively.
    await expect(
      modal.getByText('Account Balance', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText('Reverse Balance Change')).toHaveCount(0);
    await captureDocShot(page, modal, 'history-undo-transactions', {
      preserveState: true,
    });
  });
});
