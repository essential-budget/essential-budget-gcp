import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickIonSegmentButton,
  clickIonSelectAndWaitForDialog,
  clickGridRow,
  clickToolbarAction,
  parkCursor,
  scrollGridUntilRowVisible,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

test.describe.configure({ mode: 'serial' });

async function selectTheme(page: Page, name: string): Promise<void> {
  await page.goto('/themes');
  await waitForAppReady(page);
  const grid = page
    .locator('.ag-root-wrapper')
    .filter({ visible: true })
    .first();
  await expect(grid).toBeVisible({ timeout: 20000 });
  await waitForGridToLoad(grid);
  const row = await scrollGridUntilRowVisible(grid, name);
  await clickGridRow(row);
}

test.describe('Themes and Discover documentation screenshots', () => {
  test('captures the community consent prompt', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/discover');
    await waitForAppReady(page);
    const consent = page.getByText('Community Content', { exact: true });
    await expect(consent).toBeVisible();
    await captureDocShot(page, consent, 'discover-community-prompt');
    await page.getByRole('button', { name: 'I Understand' }).click();
    await expect(page.getByText('Top Icons', { exact: true })).toBeVisible();
  });

  test('captures the Discover overview', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/discover');
    await waitForAppReady(page);
    await expect(page.getByText('Discover', { exact: true })).toBeVisible();
    const consent = page.getByRole('button', { name: 'I Understand' });
    if (await consent.isVisible().catch(() => false)) await consent.click();
    await expect(page.getByText('Top Icons', { exact: true })).toBeVisible();
    await expect(
      page.getByText('Top Icon Sets', { exact: true }),
    ).toBeVisible();
    await expect(page.getByText('Top Themes', { exact: true })).toBeVisible();
    await captureDocShot(page, page.locator('body'), 'discover-overview');
  });

  test('captures the theme card handoff to View Theme', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto('/discover');
    await waitForAppReady(page);
    const consent = page.getByRole('button', { name: 'I Understand' });
    if (await consent.isVisible().catch(() => false)) await consent.click();
    await expect(page.getByText('Top Themes', { exact: true })).toBeVisible();
    await page.locator('.discover-card--theme').first().click();
    // Lands on the Themes Community tab with the theme selected and the
    // View Theme dialog open (themes have no detail page of their own).
    await page.waitForURL(/\/themes\/community/);
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('View Theme')).toBeVisible();
    // Target the modal with the scroll preserved: scrolling the body behind
    // an open sheet dismisses it (same failure mode as the S10 popover).
    await captureDocShot(page, modal, 'discover-theme-view', {
      preserveScroll: true,
    });
    // No cleanup click: the dialog is view-only and the phone layout keeps
    // its header Close outside the clickable viewport.
  });

  test('captures community themes', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes/community');
    await waitForAppReady(page);
    const grid = page
      .locator('.ag-root-wrapper')
      .filter({ visible: true })
      .first();
    await expect(grid).toBeVisible({ timeout: 20000 });
    await captureDocShot(page, page.locator('body'), 'themes-community');
  });

  test('captures the manual New Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'New Theme' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    await modal
      .locator('input[placeholder="My Theme"]:not(.cloned-input)')
      .fill('Sunset Reading');
    await modal
      .locator('textarea[placeholder*="brief description"]:not(.cloned-input)')
      .fill('Warm colors for relaxed evening planning.');
    await captureDocShot(page, modal, 'themes-new-manual');
  });

  test('captures the Select Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Family Budget');
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Edit Budget' }).click();
    const budgetModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(budgetModal);
    await budgetModal.getByText('Theme', { exact: true }).click();
    const picker = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(picker);
    await expect(
      picker.getByText('Default Theme', { exact: true }),
    ).toBeVisible();
    await captureDocShot(page, picker, 'themes-select');
  });

  test('captures the color groups in the theme editor', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    await page.goto('/themes');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'New Theme' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="manual"]'),
    );
    // The editor opens on the two font selectors; the colour work is below
    // them, so the frame has to be scrolled past the fonts to show it.
    const group = modal.getByText('Background & Surface', { exact: true });
    await group.scrollIntoViewIfNeeded();
    await group.click();
    await expect(
      modal.getByText('Page Background', { exact: true }),
    ).toBeVisible();
    // Anchor the Light/Dark segment to the top of the frame so the phone shot
    // carries the variant control and the open group together.
    await modal
      .locator('ion-segment-button[value="light"]')
      .scrollIntoViewIfNeeded();
    await parkCursor(page);
    await captureDocShot(page, modal, 'themes-color-groups', {
      preserveScroll: true,
    });
  });

  test('captures the AI New Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'New Theme' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    // The fixture user is premium, so the dialog already opens on AI Generated
    // with Integrated AI on. Click anyway so the capture does not depend on it.
    await clickIonSegmentButton(
      modal.locator('ion-segment-button[value="ai"]'),
    );
    await modal
      .locator('input[placeholder="My Custom Theme"]:not(.cloned-input)')
      .fill('Harvest Table');
    // Ionic's scroll-assist leaves a cloned input behind and React state only
    // settles on blur (S10 lesson), so blur before reading the field back.
    await modal
      .locator('input[placeholder="My Custom Theme"]:not(.cloned-input)')
      .blur();
    // Style Preset is an ion-select with interface="alert", so the options
    // land in an ion-alert rather than in the modal.
    const presetAlert = await clickIonSelectAndWaitForDialog(
      page,
      modal.locator('ion-select'),
    );
    await presetAlert.getByRole('radio', { name: 'Rustic' }).click();
    await presetAlert.getByRole('button', { name: 'OK' }).click();
    await expect(presetAlert).toBeHidden();
    await expect(
      modal.getByText(
        'Earthy browns and greens, natural wood tones, warm and organic',
        { exact: true },
      ),
    ).toBeVisible();
    await modal
      .locator('textarea:not(.cloned-input)')
      .fill('Lean warm, with a deep green for income.');
    await parkCursor(page);
    await captureDocShot(page, modal, 'themes-new-ai');
  });

  test('captures the Restore Theme dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/themes');
    await waitForAppReady(page);
    await clickToolbarAction(page, 'Restore Theme');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Drop your theme backup here', { exact: true }),
    ).toBeVisible();
    await parkCursor(page);
    await captureDocShot(page, modal, 'themes-restore');
  });

  test('captures the Theme In Use delete dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    // 'Evening Ledger' is seeded onto the 'Lake Cabin' budget so this is the
    // in-use case. This dialog was unreachable until the usage lookup stopped
    // reading the { usage } wrapper as its own payload; asserting the budget
    // name here is what keeps it reachable.
    await selectTheme(page, 'Evening Ledger');
    await clickToolbarAction(page, 'Delete Theme');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(
      modal.getByText('Cannot Delete', { exact: true }),
    ).toBeVisible();
    await expect(modal.getByText('Lake Cabin', { exact: true })).toBeVisible();
    await expect(
      modal.getByRole('button', { name: /Download Backup First/i }),
    ).toBeVisible();
    await parkCursor(page);
    await captureDocShot(page, modal, 'themes-delete-in-use');
  });

  test('captures community icon sets', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/icon-sets/community');
    await waitForAppReady(page);
    const consent = page.getByRole('button', { name: 'I Understand' });
    if (await consent.isVisible().catch(() => false)) await consent.click();
    const grid = page
      .locator('.ag-root-wrapper')
      .filter({ visible: true })
      .first();
    await expect(grid).toBeVisible({ timeout: 20000 });
    await waitForGridToLoad(grid);
    await parkCursor(page);
    await captureDocShot(page, page.locator('body'), 'icon-sets-community');
  });

  test('captures the New Icon Set dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/icon-sets');
    await waitForAppReady(page);
    // The fixture's only icon set is published, so My Icons is empty and the
    // page opens this dialog by itself. Give the auto-open time to land before
    // falling back to the toolbar: an instant check races it, and clicking
    // then hits the toolbar button through the modal that just appeared.
    const modal = page.locator('ion-modal.show-modal').last();
    const autoOpened = await modal
      .waitFor({ state: 'visible', timeout: 10000 })
      .then(() => true)
      .catch(() => false);
    if (!autoOpened) {
      await page.getByRole('button', { name: 'New Icon Set' }).click();
    }
    await waitForModalInteractive(modal);
    await expect(modal.getByText('New Icon Set')).toBeVisible();
    await expect(
      modal.getByText('Corner Smoothing', { exact: true }),
    ).toBeVisible();
    await parkCursor(page);
    await captureDocShot(page, modal, 'icon-sets-new');
  });

  test('captures publishing a theme', async ({ authedPage }) => {
    const page = authedPage as Page;
    await selectTheme(page, 'Evening Ledger');
    await clickToolbarAction(page, 'Publish Theme');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'themes-publish');
  });

  test('captures revoking a theme', async ({ authedPage }) => {
    const page = authedPage as Page;
    await selectTheme(page, 'Evening Ledger');
    await clickToolbarAction(page, 'Revoke Theme');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await captureDocShot(page, modal, 'themes-revoke');
  });
});
