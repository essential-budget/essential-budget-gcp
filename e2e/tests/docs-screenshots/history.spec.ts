import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/**
 * Read-only History captures. Both states come from the seeded rows, so this
 * file mutates nothing and is safe to run beside the other docs specs. The
 * undoable states need an event resolved first and live in
 * planner-reports.spec.ts alongside the resolve that produces them.
 */

async function openHistoryGrid(page: Page) {
  await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/history`);
  await waitForAppReady(page);
  const grid = page
    .locator('.ag-root-wrapper')
    .filter({ visible: true })
    .first();
  await expect(grid).toBeVisible({ timeout: 20000 });
  await waitForGridToLoad(grid);
  return grid;
}

test.describe('History documentation screenshots', () => {
  test('captures the History grid and toolbar', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openHistoryGrid(page);
    // The seeded rows are both Resolved, so the Action column has content and
    // the grid is not showing its empty state.
    await expect(
      grid.locator('.ag-row:not(.header-row)').filter({ hasText: 'Resolved' }),
    ).not.toHaveCount(0);
    await captureDocShot(page, page.locator('body'), 'history-grid-toolbar');
  });

  test('captures the blocked-undo reason', async ({ authedPage }) => {
    const page = authedPage as Page;
    const grid = await openHistoryGrid(page);
    // seed-e2e-data writes its two history rows with no schedule hash, which
    // is exactly the state that cannot be reversed, so the dialog shows the
    // Cannot undo line instead of the undo button.
    const row = grid
      .locator('.ag-row:not(.header-row)')
      .filter({ hasText: 'Rent' })
      .filter({ hasText: '$1,500.00' })
      .first();
    await expect(row).toBeVisible({ timeout: 20000 });
    await clickGridRow(row);

    const undoButton = page
      .getByRole('button', { name: 'Undo Action' })
      .filter({ visible: true })
      .first();
    await expect(undoButton).toBeDisabled({ timeout: 20000 });

    await page.getByRole('button', { name: 'View History Item' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Event History', { exact: true }),
    ).toBeVisible();
    // The eligibility check runs after the dialog opens; wait for it to land
    // rather than photographing the "Checking undo eligibility..." spinner.
    await expect(modal.getByText('Cannot undo:')).toBeVisible({
      timeout: 20000,
    });
    await captureDocShot(page, modal, 'history-cannot-undo', {
      preserveState: true,
    });
  });
});
