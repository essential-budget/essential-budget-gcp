/**
 * Schedules E2E tests (overhaul plan Phase C item 4).
 *
 * Schedule semantics drive everything the planner shows: one-time vs
 * recurring generation, frequency, and end dates. Items are created
 * through the API factory (same validation path as the UI) and the
 * generated events are asserted in the planner; the frequency-edit case
 * goes through the real edit-modal form, since regeneration on frequency
 * change is the riskiest path.
 *
 * Each test creates its own account/category/item in the seeded Test
 * Budget with a unique prefix, and uses the planner's search to scope the
 * grid to its own events.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { SCHEDULE_BUDGET_ID as TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createAccount,
  createCategory,
  createItem,
  FactorySchedule,
} from '../../utils/api-factory';
import {
  clickIonSelectAndWaitForDialog,
  clickToolbarAction,
  expectGridRowAbsent,
  scrollGridUntilRowVisible,
  selectPlannerEventRow,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';
import type { Locator, Page } from '@playwright/test';

/** Create an isolated item with the given schedules in the dedicated
 * Schedule Sandbox budget (serial + isolated; see the note below). */
async function createScheduledItem(
  prefix: string,
  schedules: FactorySchedule[],
): Promise<string> {
  const client = await createApiClient();
  const account = await createAccount(client, TEST_BUDGET_ID, {
    nm: `${prefix} Acct`,
    bal: 100000,
    sort: 1000 + Math.floor(Math.random() * 10000),
  });
  const category = await createCategory(client, TEST_BUDGET_ID, {
    nm: `${prefix} Cat`,
    typ: 'E',
    sort: 1000 + Math.floor(Math.random() * 10000),
  });
  const itemName = `${prefix} Item`;
  await createItem(client, TEST_BUDGET_ID, {
    nm: itemName,
    act: account.id,
    cat: category.id,
    sch: schedules,
  });
  await client.dispose();
  return itemName;
}

/** Open the planner and search it down to the given query. */
async function openPlannerAndSearch(
  page: Page,
  query: string,
): Promise<Locator> {
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
  const grid = page.locator('.ag-root-wrapper').first();
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);

  await page.getByRole('button', { name: 'Search', exact: true }).click();
  const searchInput = page.locator('ion-searchbar input');
  await expect(searchInput).toBeVisible({ timeout: 5000 });
  await searchInput.fill(query);
  // The planner debounces search by ~500ms
  await page.waitForTimeout(800);
  return grid;
}

function daysFromNowIso(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString();
}

/**
 * Row matcher for the Nth occurrence of an item. The occurrence renders as
 * a separate ordinal badge node ("2nd"), so the row's textContent reads
 * "Item2nd" with no space; plain-string hasText can never match it. The
 * suffix guard stops "1st" from matching "10th".
 */
function occurrence(itemName: string, n: number): RegExp {
  return new RegExp(`${itemName}\\s*${n}(?:st|nd|rd|th)(?!\\d)`);
}

// Serial + dedicated budget: see planner-resolve.spec.ts.
test.describe.configure({ mode: 'serial' });

test.describe('Schedules', () => {
  test('a one-time schedule generates exactly one event', async ({
    authedPage,
  }) => {
    const prefix = `SchOnce${Date.now()}`;
    const itemName = await createScheduledItem(prefix, [
      { amt: 5500, on: daysFromNowIso(10) },
    ]);

    const grid = await openPlannerAndSearch(authedPage, itemName);

    // The single event exists; one-time events never get a #N suffix and
    // there is no second occurrence
    await scrollGridUntilRowVisible(grid, itemName);
    await expectGridRowAbsent(grid, occurrence(itemName, 2), 8000);
  });

  test('a monthly recurring schedule generates an event per month across the window', async ({
    authedPage,
  }) => {
    const prefix = `SchMonth${Date.now()}`;
    const itemName = await createScheduledItem(prefix, [
      {
        amt: 2500,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: daysFromNowIso(0),
      },
    ]);

    const grid = await openPlannerAndSearch(authedPage, itemName);

    // The 1Y-minimum forecast holds at least 12 monthly occurrences; the
    // 10th proves sustained generation deep into the window. The planner's
    // forecast window settles asynchronously after load, so retry the
    // scroll-from-top until the deep rows are generated.
    await scrollGridUntilRowVisible(grid, occurrence(itemName, 1));
    await expect(async () => {
      await scrollGridUntilRowVisible(grid, occurrence(itemName, 10), 12000);
    }).toPass({ timeout: 45000 });
  });

  test('an end date stops event generation', async ({ authedPage }) => {
    const prefix = `SchEnd${Date.now()}`;
    const itemName = await createScheduledItem(prefix, [
      {
        amt: 2500,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: daysFromNowIso(0),
        hasEnd: true,
        end: daysFromNowIso(70), // at most 3 month-15ths fit in 70 days
      },
    ]);

    const grid = await openPlannerAndSearch(authedPage, itemName);

    // Retry from the top while the forecast window settles
    await expect(async () => {
      await scrollGridUntilRowVisible(grid, occurrence(itemName, 2), 12000);
    }).toPass({ timeout: 45000 });
    // Let generation finish before asserting absence (an absent row during
    // settling would be a false pass)
    await authedPage.waitForTimeout(1500);
    // Without the end date the 1Y window would hold ~12 occurrences
    await expectGridRowAbsent(grid, occurrence(itemName, 4), 8000);
  });

  test('editing the frequency regenerates the events', async ({
    authedPage,
  }) => {
    const prefix = `SchFreq${Date.now()}`;
    const itemName = await createScheduledItem(prefix, [
      {
        amt: 2500,
        rep: true,
        weekly: false,
        evy: 1,
        dts: [15],
        beg: daysFromNowIso(0),
      },
    ]);

    // Monthly: deep occurrences exist (retry while the forecast window
    // settles after load)
    let grid = await openPlannerAndSearch(authedPage, itemName);
    await expect(async () => {
      await scrollGridUntilRowVisible(grid, occurrence(itemName, 10), 12000);
    }).toPass({ timeout: 45000 });

    // Edit the schedule's frequency to Quarterly through the real form
    await selectPlannerEventRow(authedPage, occurrence(itemName, 1));
    await clickToolbarAction(authedPage, 'Edit Event');
    const eventModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(eventModal);
    // The event modal edits the EVENT; the schedule lives on the item -
    // close and go through the item edit modal instead
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(eventModal).not.toBeVisible({ timeout: 5000 });

    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);
    const itemsGrid = authedPage.locator('[data-testid="items-data-grid"]');
    await expect(itemsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(itemsGrid);
    const itemRow = await scrollGridUntilRowVisible(itemsGrid, itemName);
    const { clickGridRow } = await import('../../utils/test-helpers');
    await clickGridRow(itemRow);
    const editButton = authedPage.getByRole('button', { name: 'Edit Flow' });
    await expect(editButton).toBeEnabled({ timeout: 5000 });
    await editButton.click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Expand the schedule accordion and change Frequency to Quarterly
    const accordion = modal.locator('ion-accordion').first();
    await accordion.scrollIntoViewIfNeeded();
    const expanded = await accordion.getAttribute('aria-expanded');
    if (expanded !== 'true') {
      await accordion.locator('ion-item').first().click();
      await authedPage.waitForTimeout(400);
    }
    // The frequency dropdown is the ion-select inside the schedule
    // accordion (aria-label="Frequency" belongs to the One-Time/Recurring
    // segment, not the dropdown)
    const frequencySelect = modal.locator('ion-accordion ion-select').first();
    const alertDialog = await clickIonSelectAndWaitForDialog(
      authedPage,
      frequencySelect,
    );
    await authedPage.waitForTimeout(300);
    const quarterly = alertDialog
      .locator('button')
      .filter({ hasText: 'Quarterly' })
      .first();
    const quarterlyChecked = alertDialog
      .locator('[aria-checked="true"]')
      .filter({ hasText: 'Quarterly' });
    await expect(async () => {
      await quarterly.click();
      await expect(quarterlyChecked).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await alertDialog.locator('button').filter({ hasText: 'OK' }).click();
    await expect(alertDialog).not.toBeVisible({ timeout: 5000 });

    // Changing the frequency clears the day-of-month selection; re-pick
    // the 15th or the form stays invalid
    const dayOfMonthSelect = modal.locator(
      'ion-select[aria-label="Date of the month selection"]',
    );
    const dayDialog = await clickIonSelectAndWaitForDialog(
      authedPage,
      dayOfMonthSelect,
    );
    await authedPage.waitForTimeout(300);
    const day15 = dayDialog
      .locator('button')
      .filter({ hasText: /^15th$/ })
      .first();
    const day15Checked = dayDialog
      .locator('[aria-checked="true"]')
      .filter({ hasText: /^15th$/ });
    await expect(async () => {
      await day15.click();
      await expect(day15Checked).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 10000 });
    await dayDialog.locator('button').filter({ hasText: 'OK' }).click();
    await expect(dayDialog).not.toBeVisible({ timeout: 5000 });

    // Save; a "Schedule Change" confirmation may appear
    const saveButton = modal.getByRole('button', { name: 'Save', exact: true });
    await expect(saveButton).toBeEnabled({ timeout: 5000 });
    await authedPage.waitForTimeout(300);
    await saveButton.click();
    const scheduleChangeModal = authedPage
      .locator('ion-modal')
      .filter({ hasText: 'Schedule Change' });
    try {
      await expect(scheduleChangeModal).toBeVisible({ timeout: 3000 });
      await scheduleChangeModal.getByRole('button', { name: 'Ok' }).click();
    } catch {
      // No confirmation needed - save went through directly
    }
    await expect(authedPage.locator('ion-modal.show-modal')).toHaveCount(0, {
      timeout: 10000,
    });

    // Quarterly: ~4-5 occurrences in the window; #4 exists, #10 cannot
    grid = await openPlannerAndSearch(authedPage, itemName);
    await expect(async () => {
      await scrollGridUntilRowVisible(grid, occurrence(itemName, 4), 12000);
    }).toPass({ timeout: 45000 });
    await authedPage.waitForTimeout(1500);
    await expectGridRowAbsent(grid, occurrence(itemName, 10), 8000);
  });
});
