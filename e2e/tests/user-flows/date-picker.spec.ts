/**
 * Date picker stays open while browsing months and years (R008, D-119).
 *
 * The report: on Add Flow's Start date, scrolling the month or year wheel
 * closed the calendar before a day could be picked. Ionic's datetime has no
 * Done/Cancel buttons here, so every wheel change "confirms" and emits
 * `ionChange`; the picker committed and closed on each one. It now ignores
 * `ionChange` while the month/year wheels are open (Ionic's
 * `month-year-picker-open` host class) and still commits a day tap at once.
 *
 * Driven through the real Ionic component, with a mouse wheel on chromium
 * and a touch scroll (CDP `Input.synthesizeScrollGesture`) on mobile-chrome:
 *   - scrolling the month and year wheels emits `ionChange` (counted on the
 *     element, so the test cannot pass without the wheels having moved) and
 *     the calendar stays open with the form's Start date unchanged;
 *   - closing the wheels and tapping a day closes the calendar with that day;
 *   - browsing and then closing by the backdrop leaves the field on the
 *     original date, and reopening shows the original month;
 *   - on Edit Flow Event, an ordinary day tap on Pay On still commits and
 *     closes.
 *
 * Nothing is saved: the Add Flow dialog is never saved, and the Pay On test
 * uses its own budget, deleted afterward.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import {
  createApiClient,
  createBudgetWithData,
  deleteBudget,
} from '../../utils/api-factory';
import {
  clickIonSelectAndWaitForDialog,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** The day of the month the Add Flow schedule is set to repeat on. */
const REPEAT_DAY = 15;

/** Add Flow -> expand its schedule -> Recurring on the 15th -> Start date. */
async function openAddFlowStartDate(
  page: Page,
): Promise<{ flowDialog: Locator; field: Locator }> {
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);
  const itemsGrid = page.locator('[data-testid="items-data-grid"]');
  await expect(itemsGrid).toBeVisible({ timeout: 10000 });
  await waitForGridToLoad(itemsGrid);

  await page.getByRole('button', { name: 'Add Flow' }).click();
  // Not `.last()` alone: the calendar is also a shown modal once it opens.
  const flowDialog = page
    .locator('ion-modal.show-modal:not(.ion-datetime-button-overlay)')
    .last();
  await waitForModalInteractive(flowDialog);

  // Add Flow expands its one schedule by itself, just after opening
  // (FlowEditModal); clicking the header too would race it closed.
  const panel = flowDialog.locator('ion-accordion').first();
  await expect(panel).toHaveClass(/accordion-expanded/);
  const recurring = flowDialog.locator('ion-segment-button[value="every"]');
  await expect(recurring).toBeVisible();
  await recurring.click();
  await expect(recurring).toHaveClass(/segment-button-checked/);

  const alert = await clickIonSelectAndWaitForDialog(
    page,
    flowDialog.locator('ion-select[aria-label="Date of the month selection"]'),
  );
  await alert.getByRole('checkbox', { name: '15th', exact: true }).click();
  await alert.getByRole('button', { name: 'OK' }).click();
  await expect(alert).toBeHidden();

  const field = flowDialog
    .locator('ion-item')
    .filter({ hasText: 'Start date' })
    .locator('ion-datetime-button');
  await expect(field).toBeVisible();
  return { flowDialog, field };
}

/** The calendar dialog a date field opens, and the datetime inside it. */
function calendar(page: Page): { overlay: Locator; datetime: Locator } {
  const overlay = page.locator(
    'ion-modal.ion-datetime-button-overlay.show-modal',
  );
  return { overlay, datetime: overlay.locator('ion-datetime') };
}

/**
 * The field's own datetime, found through the id the field button points at.
 * It stays mounted inside the closed calendar (`keepContentsMounted`), so it
 * can be read after the calendar closes, when `calendar()` finds nothing.
 */
async function fieldDatetime(page: Page, field: Locator): Promise<Locator> {
  const id = await field.getAttribute('datetime');
  if (!id) throw new Error('date field has no datetime id');
  return page.locator(`ion-datetime[id="${id}"]`);
}

async function openCalendar(page: Page, field: Locator) {
  await field.locator('#date-button').click();
  const { overlay, datetime } = calendar(page);
  await waitForModalInteractive(overlay);
  await expect(datetime).toHaveClass(/datetime-ready/);
  return { overlay, datetime };
}

/** Count `ionChange` events the datetime emits from now on. */
async function countIonChange(
  datetime: Locator,
): Promise<() => Promise<number>> {
  await datetime.evaluate((el) => {
    const host = el as HTMLElement & { __r008Changes?: number };
    host.__r008Changes = 0;
    host.addEventListener('ionChange', () => {
      host.__r008Changes = (host.__r008Changes ?? 0) + 1;
    });
  });
  return () =>
    datetime.evaluate(
      (el) =>
        (el as HTMLElement & { __r008Changes?: number }).__r008Changes ?? 0,
    );
}

/** The datetime's own current value (it moves with the wheels). */
function datetimeValue(datetime: Locator): Promise<string | undefined> {
  return datetime.evaluate(
    (el) => (el as HTMLElement & { value?: string }).value ?? undefined,
  );
}

/**
 * Scroll one wheel column down by `rows` rows: a mouse wheel on desktop
 * projects, a touch drag on touch-emulating ones (the reporter's phone).
 */
async function scrollWheelColumn(
  page: Page,
  column: Locator,
  rows: number,
  isMobile: boolean,
) {
  const box = await column.boundingBox();
  if (!box) throw new Error('wheel column has no layout box');
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  // A wheel row is 34px in Ionic 8.
  const distance = rows * 34;
  if (isMobile) {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Input.synthesizeScrollGesture', {
      x,
      y,
      yDistance: -distance,
      gestureSourceType: 'touch',
      speed: 400,
    });
    await cdp.detach();
  } else {
    await page.mouse.move(x, y);
    await page.mouse.wheel(0, distance);
  }
}

/**
 * Scroll a wheel until Ionic reports a change for it. A scroll that lands
 * while the wheels are still animating in moves nothing, so it is retried;
 * each retry scrolls further, which is harmless.
 */
async function scrollUntilChanged(
  page: Page,
  column: Locator,
  changes: () => Promise<number>,
  isMobile: boolean,
) {
  const before = await changes();
  await expect(async () => {
    await scrollWheelColumn(page, column, 3, isMobile);
    // Ionic emits the column's change once the scroll has settled.
    await expect.poll(changes, { timeout: 2000 }).toBeGreaterThan(before);
  }).toPass({ timeout: 12000 });
}

/** Open the month/year wheels and scroll the month, then the year. */
async function browseMonthsAndYears(
  page: Page,
  datetime: Locator,
  changes: () => Promise<number>,
  isMobile: boolean,
) {
  await datetime.locator('[part~="month-year-button"]').click();
  await expect(datetime).toHaveClass(/month-year-picker-open/);
  const month = datetime.locator('ion-picker-column.month-column');
  const year = datetime.locator('ion-picker-column.year-column');
  await expect(month).toBeVisible();
  await expect(year).toBeVisible();
  await scrollUntilChanged(page, month, changes, isMobile);
  await scrollUntilChanged(page, year, changes, isMobile);
}

/** Close the month/year wheels and wait for the calendar grid. */
async function closeMonthsAndYears(datetime: Locator) {
  await datetime.locator('[part~="month-year-button"]').click();
  await expect(datetime).not.toHaveClass(/month-year-picker-open/);
}

/** Tap a day of the month the calendar currently shows. */
async function tapDay(datetime: Locator, day: number) {
  const visible = await datetime.evaluate((el) => {
    const iso = (el as HTMLElement & { value?: string }).value;
    if (!iso) throw new Error('datetime has no value to read the month from');
    const [year, month] = iso.slice(0, 7).split('-').map(Number);
    return { year, month };
  });
  const button = datetime.locator(
    `.calendar-month-grid button.calendar-day:not(.calendar-day-adjacent-day)` +
      `[data-day="${day}"][data-month="${visible.month}"][data-year="${visible.year}"]`,
  );
  await expect(button).toBeVisible();
  await button.click();
  return visible;
}

/** The field button's text, e.g. "Oct 15, 2026". */
function fieldText(field: Locator): Locator {
  return field.locator('#date-button');
}

/** The schedule panel header, which prints the form's Start date. */
function scheduleSummary(flowDialog: Locator): Locator {
  return flowDialog.locator('.schedule-header ion-label').first();
}

function monthYearLabel(datetime: Locator): Locator {
  return datetime.locator('[part~="month-year-button"] #toggle-wrapper');
}

test.describe('Date picker (R008)', () => {
  test('browsing months and years keeps the Start date calendar open; a day tap then commits and closes', async ({
    authedPage: page,
    isMobile,
  }) => {
    const { flowDialog, field } = await openAddFlowStartDate(page);
    const originalText = (await fieldText(field).textContent())?.trim();
    const originalSummary = (
      await scheduleSummary(flowDialog).textContent()
    )?.trim();
    expect(originalText).toBeTruthy();
    expect(originalSummary).toContain('starting');

    const { overlay, datetime } = await openCalendar(page, field);
    const originalValue = await datetimeValue(datetime);
    const changes = await countIonChange(datetime);

    await browseMonthsAndYears(page, datetime, changes, isMobile);

    // The wheels moved and Ionic emitted for them (so this is not vacuous)...
    await expect.poll(changes).toBeGreaterThanOrEqual(2);
    const browsedValue = await datetimeValue(datetime);
    expect(browsedValue).not.toBe(originalValue);
    // ...but the calendar is still open and the form still holds the old date.
    await expect(overlay).toBeVisible();
    await expect(datetime).toHaveClass(/month-year-picker-open/);
    await expect(scheduleSummary(flowDialog)).toHaveText(originalSummary!);

    await closeMonthsAndYears(datetime);
    await expect(overlay).toBeVisible();
    const picked = await tapDay(datetime, REPEAT_DAY);

    await expect(overlay).toBeHidden();
    const pickedLabel = new Date(
      picked.year,
      picked.month - 1,
      REPEAT_DAY,
    ).toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
    await expect(fieldText(field)).toHaveText(pickedLabel);
    await expect(scheduleSummary(flowDialog)).not.toHaveText(originalSummary!);
    expect(await datetimeValue(await fieldDatetime(page, field))).toContain(
      `${picked.year}-${String(picked.month).padStart(2, '0')}-${REPEAT_DAY}`,
    );
  });

  test('closing the calendar after browsing keeps the original Start date', async ({
    authedPage: page,
    isMobile,
  }) => {
    const { flowDialog, field } = await openAddFlowStartDate(page);
    const originalText = (await fieldText(field).textContent())?.trim();
    const originalSummary = (
      await scheduleSummary(flowDialog).textContent()
    )?.trim();

    let { overlay, datetime } = await openCalendar(page, field);
    const originalValue = await datetimeValue(datetime);
    const originalMonth = (
      await monthYearLabel(datetime).textContent()
    )?.trim();
    const changes = await countIonChange(datetime);

    await browseMonthsAndYears(page, datetime, changes, isMobile);
    await expect.poll(changes).toBeGreaterThanOrEqual(2);
    expect(await datetimeValue(datetime)).not.toBe(originalValue);
    await expect(overlay).toBeVisible();

    // Close by tapping outside the calendar.
    await overlay
      .locator('ion-backdrop')
      .click({ position: { x: 5, y: 5 }, force: true });
    await expect(overlay).toBeHidden();

    await expect(fieldText(field)).toHaveText(originalText!);
    await expect(scheduleSummary(flowDialog)).toHaveText(originalSummary!);
    const closed = await fieldDatetime(page, field);
    await expect.poll(() => datetimeValue(closed)).toBe(originalValue);

    // Reopened, it shows the original month again, not the browsed one.
    ({ overlay, datetime } = await openCalendar(page, field));
    await expect(datetime).not.toHaveClass(/month-year-picker-open/);
    await expect(monthYearLabel(datetime)).toHaveText(originalMonth!);
  });

  test('an ordinary day tap on Pay On commits and closes', async ({
    authedPage: page,
  }) => {
    const prefix = `DatePicker-${Date.now()}`;
    const client = await createApiClient();
    const soon = new Date();
    soon.setDate(soon.getDate() + 3);
    const { budget } = await createBudgetWithData(client, prefix, [
      {
        nm: `${prefix} Phone`,
        category: 'expense',
        sch: [{ amt: 5000, rep: false, on: soon.toISOString().slice(0, 10) }],
      },
    ]);

    try {
      await page.goto(`/tracker/budget/${budget.id}/planner/grid`);
      const grid = page.locator('.ag-root-wrapper').first();
      await expect(grid).toBeVisible({ timeout: 15000 });
      await waitForGridToLoad(grid);
      const row = await scrollGridUntilRowVisible(grid, `${prefix} Phone`);
      await row.dblclick();
      const modal = page
        .locator('ion-modal.show-modal:not(.ion-datetime-button-overlay)')
        .last();
      await waitForModalInteractive(modal);
      await expect(
        modal
          .locator('.eb-toolbar-title')
          .filter({ hasText: 'Edit Flow Event' }),
      ).toBeVisible({ timeout: 10000 });

      const field = modal
        .locator('ion-item')
        .filter({ hasText: 'Pay On' })
        .locator('ion-datetime-button');
      const before = (await fieldText(field).textContent())?.trim();

      const { overlay, datetime } = await openCalendar(page, field);
      // A day in the shown month that is not the current one.
      const day = soon.getDate() === 20 ? 21 : 20;
      const picked = await tapDay(datetime, day);

      await expect(overlay).toBeHidden();
      const expected = new Date(
        picked.year,
        picked.month - 1,
        day,
      ).toLocaleDateString('en-US', {
        month: 'short',
        day: 'numeric',
        year: 'numeric',
      });
      await expect(fieldText(field)).toHaveText(expected);
      expect(expected).not.toBe(before);
      // The event dialog itself stays open for the rest of the edit.
      await expect(modal).toBeVisible();
    } finally {
      await deleteBudget(client, budget.id);
      await client.dispose();
    }
  });
});
