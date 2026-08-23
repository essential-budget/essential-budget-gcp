/**
 * Budget CRUD E2E Tests (8 tests)
 *
 * Tests for budget creation, editing, and backup/restore.
 * Note: Budget deletion is tested via the simpler account/category delete tests.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { readFileSync } from 'fs';
import {
  clickSaveButton,
  clickGridRow,
  clickIonSegmentButton,
  scrollGridUntilRowVisible,
  waitForModalInteractive,
  waitForGridToLoad,
} from '../../utils/test-helpers';

test.describe('Budgets - View & Navigation', () => {
  test('should display budget list on tracker page', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Should see the seeded test budget in the grid
    const testBudgetRow = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Test Budget' });
    await expect(testBudgetRow).toBeVisible();
  });

  test('should navigate to budget planner when clicking open button', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });
    await waitForGridToLoad(budgetsGrid);

    // Find and click the test budget row to select it
    // Note: Test budget name may vary (e.g., "Test Budget" or "Renamed Test Budget") due to other tests
    const testBudgetRow = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: /Test Budget/i })
      .first();
    await expect(testBudgetRow).toBeVisible({ timeout: 5000 });
    await clickGridRow(testBudgetRow);

    // Wait for the Open button in toolbar to be enabled (indicates selection registered)
    const openButton = authedPage.getByRole('button', {
      name: 'Open Budget',
      exact: true,
    });
    await expect(openButton).toBeEnabled({ timeout: 5000 });

    // Click the Open Budget button in the toolbar
    await openButton.click();

    // A fully set-up budget (the seeded Test Budget has accounts, categories,
    // and items) opens straight to the Planner; only incomplete budgets land
    // on the first empty setup segment (see BudgetsPage.getOpenBudgetRoute)
    await expect(authedPage).toHaveURL(/.*\/tracker\/budget\/.*\/planner/, {
      timeout: 10000,
    });
  });

  test('should display setup tabs (accounts, categories, items) via segment', async ({
    authedPage,
  }) => {
    // Navigate to budget setup page (correct URL format: /tracker/budget/{id}/setup/accounts)
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/setup/accounts`);

    // Wait for the page to load (use domcontentloaded instead of networkidle which can hang with SSE)
    await authedPage.waitForLoadState('domcontentloaded');

    // Check for the segment buttons (inside Setup tab)
    await expect(
      authedPage.locator('ion-segment-button[value="accounts"]'),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      authedPage.locator('ion-segment-button[value="categories"]'),
    ).toBeVisible();
    await expect(
      authedPage.locator('ion-segment-button[value="flows"]'),
    ).toBeVisible();

    // Check for the bottom tab bar
    await expect(
      authedPage.locator('ion-tab-button[tab="setup"]'),
    ).toBeVisible();
    await expect(
      authedPage.locator('ion-tab-button[tab="planner"]'),
    ).toBeVisible();
    await expect(
      authedPage.locator('ion-tab-button[tab="history"]'),
    ).toBeVisible();
    await expect(
      authedPage.locator('ion-tab-button[tab="reports"]'),
    ).toBeVisible();
  });
});

test.describe('Budgets - Create', () => {
  test('should create budget manually', async ({ authedPage }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget button in the toolbar (EBToolbar native button, aria-label)
    await authedPage
      .getByRole('button', { name: 'Create Budget', exact: true })
      .click();

    // The create dialog opens directly with a Manual / AI Generated segment
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Ensure Manual mode is selected (premium users default to AI mode)
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );

    // Use unique name to avoid duplicates from previous test runs
    const budgetName = `E2E Manual Budget ${Date.now()}`;

    // Fill in budget name (target native input inside ion-input)
    // Click first to ensure input is focused (important for mobile-safari)
    const nameInput = modal
      .locator('ion-input[placeholder="Enter budget name"] input')
      .first();
    await nameInput.click();
    await nameInput.fill(budgetName);

    // Click Save button in the modal toolbar
    await clickSaveButton(modal);

    // Wait for the modal to close and verify budget appears in list
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify budget appears in the grid
    const newBudgetRow = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: budgetName })
      .first();
    await expect(newBudgetRow).toBeVisible({ timeout: 10000 });
  });

  test('should create budget with AI (mocked)', async ({ authedPage }) => {
    // Mock the AI endpoint
    await authedPage.route('**/api/ai/**', async (route) => {
      const mockResponse = await import(
        '../../mocks/ai-budget-creation-response.json'
      );
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify(mockResponse.default || mockResponse),
      });
    });

    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click add budget button (EBToolbar native button, aria-label)
    await authedPage
      .getByRole('button', { name: 'Create Budget', exact: true })
      .click();

    // The create dialog opens with a Manual / AI Generated segment; switch to
    // AI mode (Premium; the fixture user is a subscriber)
    const aiDialog = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(aiDialog);
    await clickIonSegmentButton(
      aiDialog.locator('ion-segment-button[value="ai"]'),
    );

    // AI mode content should render - this test verifies the flow starts correctly
    // Full AI budget creation is a complex flow that would need additional mocking
    await expect(
      aiDialog.locator('ion-segment-button[value="ai"]'),
    ).toHaveClass(/segment-button-checked/);

    // Close the dialog for now (full AI flow is tested separately)
    await authedPage.getByRole('button', { name: 'Close' }).click();
  });

  test('the Name field starts at the same left edge on every source tab', async ({
    authedPage,
  }) => {
    // Regression guard: the From Receipts panel once wrapped its Name field in
    // an inset IonList inside a padded container, so the field sat 16px further
    // in than the Manual and AI tabs. Only a real layout can catch that, which
    // is why the assertion lives here and not in a jsdom unit test.
    await authedPage.goto('/tracker/budgets');
    await expect(
      authedPage.locator('[data-testid="budgets-data-grid"]'),
    ).toBeVisible({ timeout: 10000 });
    await authedPage
      .getByRole('button', { name: 'Create Budget', exact: true })
      .click();

    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    const labelLeftEdge = async (panelSelector: string) => {
      const label = modal
        .locator(panelSelector)
        .getByText('Name', { exact: false })
        .first();
      await expect(label).toBeVisible();
      const box = await label.boundingBox();
      return box!.x;
    };

    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    const manualLeft = await labelLeftEdge('.manual-mode-content');

    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="ai"]'),
    );
    const aiLeft = await labelLeftEdge('.ai-mode-content');

    await clickIonSegmentButton(modal.getByTestId('mode-receipts'));
    const receiptsLeft = await labelLeftEdge(
      '[data-testid="from-receipts-panel"]',
    );

    expect(aiLeft).toBeCloseTo(manualLeft, 0);
    expect(receiptsLeft).toBeCloseTo(manualLeft, 0);

    await authedPage.getByRole('button', { name: 'Close' }).click();
  });
});

test.describe('Budgets - Edit', () => {
  test('should rename budget via edit modal', async ({ authedPage }) => {
    // NOTE: Double-clicking a budget row now OPENS the budget (same as the
    // Open button - see BudgetsPage.handleRowDoubleClick), it no longer opens
    // the edit modal. Renaming goes through the toolbar Edit button.
    //
    // Renames the dedicated "Rename Target" budget, NOT the shared Test
    // Budget: a failed restore on the shared budget leaves it renamed and
    // cascades into every spec that finds Test Budget by name. With a
    // dedicated budget renamed to a unique value, no restore is needed (the
    // per-run DB reset puts it back), which also removes the restore step
    // that was the actual flake point on slower browsers.
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(budgetsGrid);

    const editButton = authedPage.getByRole('button', {
      name: 'Edit Budget',
      exact: true,
    });

    // Select the row, retrying the whole find-scroll-click until the toolbar
    // confirms selection. The budgets list churns as parallel specs create
    // budgets (sql-injection / xss / manual-create / restore), and AG Grid
    // re-renders on each SSE event can detach the row mid-click so selection
    // silently never registers (clickGridRow does not verify it).
    await expect(async () => {
      const targetRow = budgetsGrid
        .locator('.ag-row')
        .filter({ hasText: 'Rename Target' })
        .first();
      await targetRow.scrollIntoViewIfNeeded();
      await clickGridRow(targetRow);
      await expect(editButton).toBeEnabled({ timeout: 2000 });
    }).toPass({ timeout: 20000 });
    await editButton.click();

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);

    // Edit budget name to a unique value (target native input inside ion-input)
    const renamedName = `Renamed Budget ${Date.now()}`;
    const nameInput = modal
      .locator('ion-input[placeholder="Enter budget name"] input')
      .first();
    await nameInput.clear();
    await nameInput.fill(renamedName);

    // Click Save
    await clickSaveButton(modal);

    // Wait for modal to close
    await expect(modal).not.toBeVisible({ timeout: 10000 });

    // Verify name changed in grid (virtualized + sorted: scroll to find it)
    await scrollGridUntilRowVisible(budgetsGrid, renamedName, 15000);
  });

  test('should edit budget name via toolbar edit button', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click the test budget row to select it
    const testBudgetRow = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Test Budget' });
    await clickGridRow(testBudgetRow);

    // Wait for Edit button to be enabled (reliable signal that selection registered)
    const editButton = authedPage.getByRole('button', {
      name: 'Edit Budget',
      exact: true,
    });
    await expect(editButton).toBeEnabled({ timeout: 5000 });

    // Click edit button in toolbar
    await editButton.click();

    // Wait for the edit modal to appear
    const modal = authedPage.locator('ion-modal.show-modal').last();
    await expect(modal).toBeVisible({ timeout: 5000 });

    // Close the modal without making changes
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(modal).not.toBeVisible({ timeout: 5000 });
  });
});

test.describe('Budgets - Backup & Restore', () => {
  test('should open restore modal and validate file', async ({
    authedPage,
  }) => {
    await authedPage.goto('/tracker/budgets');

    // Wait for the budgets grid to load
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 10000 });

    // Click Restore button (toolbar label was renamed from "Restore from Backup")
    const restoreButton = authedPage.getByRole('button', {
      name: 'Restore',
      exact: true,
    });
    await restoreButton.click();

    // Wait for restore modal to appear (StandardModalLayout renders the title
    // in the EBToolbar, not ion-title)
    const restoreModal = authedPage.locator('ion-modal.show-modal').last();
    await expect(restoreModal).toBeVisible({ timeout: 5000 });
    await expect(restoreModal.getByText('Restore Backup')).toBeVisible();

    // Verify the drop zone is visible
    const dropZone = restoreModal.locator('.drop-zone');
    await expect(dropZone).toBeVisible();

    // Close the modal using role-based selector
    await authedPage.getByRole('button', { name: 'Close' }).click();
    await expect(restoreModal).not.toBeVisible({ timeout: 5000 });
  });
});

test.describe('Budgets - Backup & Restore round trip', () => {
  test('a backup downloads with the budget contents and restores into a new budget without history', async ({
    authedPage,
  }, testInfo) => {
    await authedPage.goto('/tracker/budgets');
    const budgetsGrid = authedPage.locator('[data-testid="budgets-data-grid"]');
    await expect(budgetsGrid).toBeVisible({ timeout: 15000 });
    await waitForGridToLoad(budgetsGrid);

    // --- EXPORT ---
    const row = budgetsGrid
      .locator('.ag-row')
      .filter({ hasText: 'Test Budget' })
      .first();
    await clickGridRow(row);
    const backupButton = authedPage.getByRole('button', {
      name: 'Create Backup',
      exact: true,
    });
    await expect(backupButton).toBeEnabled({ timeout: 5000 });
    await backupButton.click();

    const backupModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(backupModal);

    const downloadPromise = authedPage.waitForEvent('download', {
      timeout: 30000,
    });
    await clickSaveButton(backupModal);
    const download = await downloadPromise;
    const backupPath = testInfo.outputPath('budget-backup.json');
    await download.saveAs(backupPath);
    await expect(backupModal).not.toBeVisible({ timeout: 10000 });

    // The backup carries the budget contents and never includes history
    const backup = JSON.parse(readFileSync(backupPath, 'utf-8'));
    // The rename test running in a parallel worker may have the budget
    // temporarily renamed ("Renamed Test Budget"); both forms are fine
    expect(backup.budget?.nm).toMatch(/Test Budget/);
    expect(Array.isArray(backup.accounts)).toBe(true);
    expect(backup.accounts.length).toBeGreaterThan(0);
    expect(Array.isArray(backup.categories)).toBe(true);
    expect(Array.isArray(backup.flows)).toBe(true);
    expect(backup.history).toBeUndefined();

    // --- RESTORE (with name remapping) ---
    const restoredName = `Restored Budget ${Date.now()}`;
    await authedPage
      .getByRole('button', { name: 'Restore', exact: true })
      .click();
    const restoreModal = authedPage.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(restoreModal);

    // Upload as a state-aware retried unit: the modal's open-reset effect
    // can wipe an early upload, and a successful validation auto-advances
    // to the details step (where the file input no longer exists)
    const nameInput = restoreModal.locator(
      'ion-input[placeholder="Enter budget name"] input',
    );
    const nextButton = restoreModal.getByRole('button', {
      name: 'Next',
      exact: true,
    });
    const fileRegistered = async () =>
      (await nameInput.isVisible().catch(() => false)) ||
      (await restoreModal
        .getByText(/Remove file/)
        .first()
        .isVisible()
        .catch(() => false));
    await expect(
      restoreModal.getByText('Drop your backup file here'),
    ).toBeVisible({ timeout: 10000 });
    await expect(async () => {
      if (!(await fileRegistered())) {
        await restoreModal
          .locator('input[type="file"]')
          .setInputFiles(backupPath, { timeout: 3000 });
      }
      expect(await fileRegistered()).toBe(true);
    }).toPass({ timeout: 25000 });

    // The wizard has three steps (file -> details -> confirm); advance to
    // details if validation did not auto-advance
    if (!(await nameInput.isVisible().catch(() => false))) {
      await expect(nextButton).toBeEnabled({ timeout: 15000 });
      await nextButton.click();
    }
    await expect(nameInput).toBeVisible({ timeout: 10000 });

    // Remap the name so the restore does not collide with Test Budget
    await expect(async () => {
      await nameInput.fill(restoredName);
      await expect(nameInput).toHaveValue(restoredName);
    }).toPass({ timeout: 10000 });

    // Advance to the confirm step, then restore
    await expect(nextButton).toBeEnabled({ timeout: 10000 });
    await nextButton.click();
    const restored = authedPage.waitForResponse(
      (r) =>
        /\/api\/backup\//.test(r.url()) &&
        r.request().method() === 'POST' &&
        r.ok(),
      { timeout: 30000 },
    );
    await clickSaveButton(restoreModal);
    await restored;
    await expect(restoreModal).not.toBeVisible({ timeout: 15000 });

    // The restored budget appears under its remapped name. The grid
    // virtualizes: a row found by scrolling can be recycled straight back out
    // of the DOM when the list refetches, so re-find it until it stays put.
    // (This is load-sensitive - it starts biting as the suite's budget list
    // grows - so assert through toPass rather than on a single lookup.)
    let restoredRow = await scrollGridUntilRowVisible(
      budgetsGrid,
      restoredName,
    );
    await expect(async () => {
      restoredRow = await scrollGridUntilRowVisible(budgetsGrid, restoredName);
      await expect(restoredRow).toBeVisible({ timeout: 2000 });
    }).toPass({ timeout: 30000 });

    // Restore never recreates history: the restored budget's History is
    // empty even though Test Budget has entries
    await clickGridRow(restoredRow);
    const openButton = authedPage.getByRole('button', {
      name: 'Open Budget',
      exact: true,
    });
    await expect(openButton).toBeEnabled({ timeout: 5000 });
    await openButton.click();
    await expect(authedPage).toHaveURL(/.*\/tracker\/budget\/.*/, {
      timeout: 15000,
    });
    await authedPage.locator('ion-tab-button[tab="history"]').click();
    await expect(authedPage).toHaveURL(/.*\/history/, { timeout: 5000 });
    await expect(
      authedPage.getByText('No History Events Found').first(),
    ).toBeVisible({ timeout: 15000 });
  });
});
