/**
 * Scan receipt control layout in the two event dialogs (R001).
 *
 * The report: in Edit Flow Event, "Scan receipt" sat under the form as a
 * small clear button, indented differently from the fields above it and in
 * smaller type. The control now renders inside the dialog's list as a field
 * row (an ion-item with a start icon and a label), so it inherits the item
 * padding and the item type scale instead of carrying its own.
 *
 * Both hosts are measured: Edit Flow Event (planner) and the Event History
 * dialog (a resolved event), each at the default font size and again at
 * 1.5x (the app's Font Size setting, seeded the way a returning user has it).
 * In each state:
 *   - the control's first content (its start icon) starts on the Name
 *     label's left edge (±1px);
 *   - the control's text is the same size as the Name value (±0.5px);
 * and across the two states both sizes grow by exactly 1.5x (±0.5px).
 *
 * Wrong fixes each fail here: a hardcoded 16px label (does not grow at
 * 1.5x), a fixed margin to nudge the old button into line (the edges part at
 * one of the two scales or in the other dialog), and a screenshot at one
 * scale (nothing is measured at the second).
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import {
  createApiClient,
  createBudgetWithData,
  deleteBudget,
} from '../../utils/api-factory';
import { rootFontSizePx, seedFontScale } from '../../utils/font-scale';
import { captureIfEnabled } from '../../utils/screenshots';
import {
  resolveEvent,
  scrollGridUntilRowVisible,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

const EDGE_TOLERANCE_PX = 1;
const FONT_TOLERANCE_PX = 0.5;
const LARGE_SCALE = 1.5;

/** ISO date `offset` days from today, so the events sit in the forecast. */
function dayFromToday(offset: number): string {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return d.toISOString().slice(0, 10);
}

interface ControlMetrics {
  nameLabelLeft: number;
  scanContentLeft: number;
  nameFontPx: number;
  scanFontPx: number;
}

/**
 * Measure the scan control against the dialog's name field.
 *
 * `nameLabel` is the field label's text ("Name" or "Event Name");
 * `nameValue` selects the element that renders the name itself (the
 * native input in the editor, the read-only text in History).
 */
async function measure(
  modal: Locator,
  nameLabel: string,
  nameValue: string,
): Promise<ControlMetrics> {
  const scan = modal.locator('[data-testid="scan-for-event"]');
  await expect(scan).toBeVisible({ timeout: 10000 });
  await scan.scrollIntoViewIfNeeded();
  // Nothing may still be animating into place when the boxes are read.
  await modal.page().waitForTimeout(300);

  // A required label reads "Name *"; every element of the label starts on
  // the same left edge, so whichever one matches first is the edge.
  const label = modal.getByText(new RegExp(`^${nameLabel}( \\*)?$`)).first();
  const labelBox = await label.boundingBox();
  const iconBox = await scan.locator('ion-icon').first().boundingBox();
  if (!labelBox || !iconBox) {
    throw new Error('name label or scan icon has no layout box');
  }

  const fontPx = (locator: Locator) =>
    locator.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));

  return {
    nameLabelLeft: labelBox.x,
    scanContentLeft: iconBox.x,
    nameFontPx: await fontPx(modal.locator(nameValue).first()),
    // The element that holds the words, whatever wraps them.
    scanFontPx: await fontPx(scan.getByText('Scan receipt').first()),
  };
}

/** Assert the control lines up with, and is sized like, the name field. */
function expectAligned(m: ControlMetrics): void {
  expect(
    Math.abs(m.scanContentLeft - m.nameLabelLeft),
    `scan icon left ${m.scanContentLeft}px vs name label left ${m.nameLabelLeft}px`,
  ).toBeLessThanOrEqual(EDGE_TOLERANCE_PX);
  expect(
    Math.abs(m.scanFontPx - m.nameFontPx),
    `scan text ${m.scanFontPx}px vs name ${m.nameFontPx}px`,
  ).toBeLessThanOrEqual(FONT_TOLERANCE_PX);
}

/** Assert both type sizes grew by the font scale between two states. */
function expectScaled(base: ControlMetrics, large: ControlMetrics): void {
  expect(
    Math.abs(large.nameFontPx - base.nameFontPx * LARGE_SCALE),
    `name ${base.nameFontPx}px at 1x, ${large.nameFontPx}px at ${LARGE_SCALE}x`,
  ).toBeLessThanOrEqual(FONT_TOLERANCE_PX);
  expect(
    Math.abs(large.scanFontPx - base.scanFontPx * LARGE_SCALE),
    `scan text ${base.scanFontPx}px at 1x, ${large.scanFontPx}px at ${LARGE_SCALE}x`,
  ).toBeLessThanOrEqual(FONT_TOLERANCE_PX);
}

/** Reload at `scale` (init scripts run in order, so the last seed wins). */
async function reloadAtScale(page: Page, scale: number): Promise<void> {
  await seedFontScale(page.context(), scale);
  await page.reload();
  await expect.poll(() => rootFontSizePx(page)).toBe(16 * scale);
}

async function openPlannerEvent(
  page: Page,
  budgetId: string,
  eventName: string,
): Promise<Locator> {
  await page.goto(`/tracker/budget/${budgetId}/planner/grid`);
  const grid = page.locator('.ag-root-wrapper').first();
  await expect(grid).toBeVisible({ timeout: 15000 });
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, eventName);
  await row.dblclick();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  await expect(
    modal.locator('.eb-toolbar-title').filter({ hasText: 'Edit Flow Event' }),
  ).toBeVisible({ timeout: 10000 });
  return modal;
}

async function openHistoryEvent(
  page: Page,
  budgetId: string,
  eventName: string,
): Promise<Locator> {
  await page.goto(`/tracker/budget/${budgetId}/history`);
  const grid = page.locator('.ag-root-wrapper').first();
  await expect(grid).toBeVisible({ timeout: 15000 });
  const row = await scrollGridUntilRowVisible(grid, eventName);
  await row.dblclick();
  const modal = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(modal);
  await expect(modal.getByText('Event Name', { exact: true })).toBeVisible({
    timeout: 10000,
  });
  return modal;
}

test.describe('Scan receipt control layout (R001)', () => {
  test('lines up with the name field and scales with the font size in both event dialogs', async ({
    authedPage,
  }, testInfo) => {
    const prefix = `ScanLayout-${Date.now()}`;
    const client = await createApiClient();
    const { budget } = await createBudgetWithData(client, prefix, [
      {
        nm: `${prefix} Rent`,
        category: 'expense',
        sch: [{ amt: 25000, rep: false, on: dayFromToday(2) }],
      },
      {
        nm: `${prefix} Phone`,
        category: 'expense',
        sch: [{ amt: 5000, rep: false, on: dayFromToday(5) }],
      },
    ]);

    try {
      await seedFontScale(authedPage.context(), 1);

      // Resolve Rent so the Event History dialog has an event to show.
      await authedPage.goto(`/tracker/budget/${budget.id}/planner/grid`);
      const grid = authedPage.locator('.ag-root-wrapper').first();
      await expect(grid).toBeVisible({ timeout: 15000 });
      await waitForGridToLoad(grid);
      await resolveEvent(authedPage, `${prefix} Rent`);

      // --- Edit Flow Event (planner) ---
      const editorName = 'ion-input input';
      let modal = await openPlannerEvent(
        authedPage,
        budget.id,
        `${prefix} Phone`,
      );
      expect(await rootFontSizePx(authedPage)).toBe(16);
      const editorBase = await measure(modal, 'Name', editorName);
      expectAligned(editorBase);
      await captureIfEnabled(authedPage, testInfo, 'editor-1x');

      await reloadAtScale(authedPage, LARGE_SCALE);
      modal = await openPlannerEvent(authedPage, budget.id, `${prefix} Phone`);
      const editorLarge = await measure(modal, 'Name', editorName);
      expectAligned(editorLarge);
      await captureIfEnabled(authedPage, testInfo, 'editor-1.5x');
      expectScaled(editorBase, editorLarge);

      // --- Event History (resolved event) ---
      const historyName = '.item-name ion-text';
      await reloadAtScale(authedPage, 1);
      modal = await openHistoryEvent(authedPage, budget.id, `${prefix} Rent`);
      const historyBase = await measure(modal, 'Event Name', historyName);
      expectAligned(historyBase);
      await captureIfEnabled(authedPage, testInfo, 'history-1x');

      await reloadAtScale(authedPage, LARGE_SCALE);
      modal = await openHistoryEvent(authedPage, budget.id, `${prefix} Rent`);
      const historyLarge = await measure(modal, 'Event Name', historyName);
      expectAligned(historyLarge);
      await captureIfEnabled(authedPage, testInfo, 'history-1.5x');
      expectScaled(historyBase, historyLarge);
    } finally {
      await deleteBudget(client, budget.id);
      await client.dispose();
    }
  });
});
