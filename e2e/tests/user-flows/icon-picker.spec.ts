/**
 * Icon picker: selection feedback, Save, Cancel and grid margins (R007, D-118).
 *
 * The report: in the Select Icon dialog a tapped icon gave no sign it was
 * picked, and the icon grid ran to the screen edges. #400 had nested the
 * dialog's rules under the field that opens it, but Ionic moves a presented
 * modal to `ion-app`, so none of them matched. The rules now key off the
 * modal's own class, `icon-picker-modal`.
 *
 * Every test reaches the picker the deepest way a user can: Add Flow, the
 * Category selector, its Add new button, then the New Category dialog's
 * Category Icon field, so three dialogs are stacked when the picker opens.
 * Nothing is saved to the budget: only the picker's own Save is used, which
 * changes the New Category form and nothing else.
 *
 * Measured in the real browser:
 *   - the grid container's left and right padding are 16px;
 *   - a tapped icon is `aria-pressed=true` and visibly enlarged (a non-`none`
 *     transform), and the previous pick loses both;
 *   - search and keyboard selection (Enter, then Space) mark icons, with a
 *     visible focus outline;
 *   - Save puts the picked icon's name on the Category Icon field; Close
 *     leaves the field on the original icon and reopening highlights it.
 *
 * With CAPTURE_SCREENSHOTS set, the dialog is captured with a pick made, for
 * the visual comparison with the pre-#400 dialog.
 */
import type { Locator, Page } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureIfEnabled } from '../../utils/screenshots';
import {
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** The icon a new category starts with (`useCategoryForm`). */
const DEFAULT_ICON = 'Categories';

interface PickerDialogs {
  /** The New Category dialog, which holds the Category Icon field. */
  categoryDialog: Locator;
  /** The Select Icon dialog. */
  picker: Locator;
}

/** Add Flow -> Select Category -> Add new -> Category Icon. */
async function openPickerFromAddFlow(page: Page): Promise<PickerDialogs> {
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/items`);
  const itemsGrid = page.locator('[data-testid="items-data-grid"]');
  await expect(itemsGrid).toBeVisible({ timeout: 10000 });
  await waitForGridToLoad(itemsGrid);

  await page.getByRole('button', { name: 'Add Flow' }).click();
  const flowDialog = page.locator('ion-modal.show-modal').last();
  await waitForModalInteractive(flowDialog);

  await flowDialog
    .locator('.selection-trigger')
    .filter({ hasText: 'Select category' })
    .click();
  const categorySelect = page
    .locator('ion-modal.show-modal')
    .filter({ hasText: 'Select Category' })
    .last();
  await waitForModalInteractive(categorySelect);

  await categorySelect.getByRole('button', { name: 'Add new' }).click();
  const categoryDialog = page
    .locator('ion-modal.show-modal')
    .filter({ hasText: 'New Category' })
    .last();
  await waitForModalInteractive(categoryDialog);

  const picker = await openPicker(page, categoryDialog);
  return { categoryDialog, picker };
}

async function openPicker(page: Page, categoryDialog: Locator) {
  const field = iconField(categoryDialog);
  await field.scrollIntoViewIfNeeded();
  await field.click();
  const picker = page.locator('ion-modal.icon-picker-modal.show-modal');
  await waitForModalInteractive(picker);
  return picker;
}

function iconField(categoryDialog: Locator): Locator {
  return categoryDialog.getByRole('button', { name: 'Category Icon' });
}

function cell(picker: Locator, name: string): Locator {
  return picker.getByRole('button', { name, exact: true });
}

/** The cell's computed transform once its 0.2s transition has finished. */
async function settledTransform(target: Locator): Promise<string> {
  await target.page().waitForTimeout(300);
  return target.evaluate((el) => getComputedStyle(el).transform);
}

test.describe('Icon picker', () => {
  test('grid has 16px side margins and a tap marks the icon visibly; Save updates the field', async ({
    authedPage,
  }, testInfo) => {
    const { categoryDialog, picker } = await openPickerFromAddFlow(authedPage);

    const grid = picker.locator('.icon-grid-container');
    const padding = await grid.evaluate((el) => {
      const style = getComputedStyle(el);
      return { left: style.paddingLeft, right: style.paddingRight };
    });
    expect(padding).toEqual({ left: '16px', right: '16px' });

    // The saved icon opens marked and enlarged.
    const original = cell(picker, DEFAULT_ICON);
    await expect(original).toHaveAttribute('aria-pressed', 'true');
    expect(await settledTransform(original)).not.toBe('none');

    const car = cell(picker, 'Car');
    await car.scrollIntoViewIfNeeded();
    expect(await settledTransform(car)).toBe('none');
    await car.click();

    await expect(car).toHaveAttribute('aria-pressed', 'true');
    expect(await settledTransform(car)).not.toBe('none');
    // The mark moved: the old pick is plain again.
    await expect(original).toHaveAttribute('aria-pressed', 'false');
    expect(await settledTransform(original)).toBe('none');
    await expect(picker.locator('[aria-pressed="true"]')).toHaveCount(1);

    await captureIfEnabled(authedPage, testInfo, 'select-icon-picked');

    await picker.getByRole('button', { name: 'Save' }).click();
    await expect(picker).toBeHidden();
    await expect(iconField(categoryDialog)).toContainText('Car');
  });

  test('search and keyboard selection mark icons with a focus ring; Save keeps the last one', async ({
    authedPage,
  }) => {
    const { categoryDialog, picker } = await openPickerFromAddFlow(authedPage);

    await picker.locator('ion-searchbar input').fill('Transportation');
    const bus = cell(picker, 'Bus');
    await expect(bus).toBeVisible();
    // The search hides everything outside transportation, the default too.
    await expect(cell(picker, DEFAULT_ICON)).toHaveCount(0);

    await bus.focus();
    await authedPage.keyboard.press('Enter');
    await expect(bus).toHaveAttribute('aria-pressed', 'true');
    expect(await settledTransform(bus)).not.toBe('none');

    // Keyboard focus is visible: a solid outline, not the browser default
    // removed by the button reset.
    const outline = await bus.evaluate((el) => {
      const style = getComputedStyle(el);
      return { style: style.outlineStyle, width: style.outlineWidth };
    });
    expect(outline).toEqual({ style: 'solid', width: '2px' });

    const train = cell(picker, 'Train');
    await train.focus();
    await authedPage.keyboard.press('Space');
    await expect(train).toHaveAttribute('aria-pressed', 'true');
    await expect(bus).toHaveAttribute('aria-pressed', 'false');

    await picker.getByRole('button', { name: 'Save' }).click();
    await expect(picker).toBeHidden();
    await expect(iconField(categoryDialog)).toContainText('Train');
  });

  test('Close after a pick keeps the original icon, and reopening highlights it', async ({
    authedPage,
  }) => {
    const { categoryDialog, picker } = await openPickerFromAddFlow(authedPage);

    const car = cell(picker, 'Car');
    await car.scrollIntoViewIfNeeded();
    await car.click();
    await expect(car).toHaveAttribute('aria-pressed', 'true');

    await picker.getByRole('button', { name: 'Close' }).click();
    await expect(picker).toBeHidden();
    await expect(iconField(categoryDialog)).toContainText(DEFAULT_ICON);
    await expect(iconField(categoryDialog)).not.toContainText('Car');

    const reopened = await openPicker(authedPage, categoryDialog);
    await expect(cell(reopened, DEFAULT_ICON)).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(cell(reopened, 'Car')).toHaveAttribute(
      'aria-pressed',
      'false',
    );
  });
});
