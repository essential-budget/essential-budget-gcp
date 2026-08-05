import { expect, type Page } from '@playwright/test';
import { test } from '../../fixtures/auth.fixture';
import {
  BAN_TARGET_USER,
  PUBLIC_DEMO_BUDGET_ID,
  TEST_BUDGET_ID,
} from '../../fixtures/test-users';
import { captureDocShot } from '../../utils/screenshots';
import {
  clickGridRow,
  scrollGridUntilRowVisible,
  waitForAppReady,
  waitForGridToLoad,
  waitForModalInteractive,
} from '../../utils/test-helpers';

/** First community visit per seeded DB shows the one-time consent notice. */
async function acknowledgeCommunityContent(page: Page): Promise<void> {
  const consent = page.getByRole('button', { name: 'I Understand' });
  if (await consent.isVisible({ timeout: 3000 }).catch(() => false)) {
    await consent.click();
  }
}

// The viewer flow mutates state left to right (report form opens over the
// card; adding the budget replaces the card's Add state for the rest of the
// run), so the block is serial: each capture depends on the one before it
// not having happened yet.
test.describe('Public budget viewer documentation screenshots', () => {
  test.describe.configure({ mode: 'serial' });

  test('captures the preview card and the Report Budget form', async ({
    strangerPage,
  }) => {
    const page = strangerPage as Page;
    await page.goto(`/budgets/${PUBLIC_DEMO_BUDGET_ID}/public`);
    await waitForAppReady(page);
    await acknowledgeCommunityContent(page);
    await expect(page.getByText('Coaching Demo')).toBeVisible();
    await expect(
      page.getByRole('button', { name: 'Add to My Budgets' }),
    ).toBeVisible();
    await expect(page.getByText('@family-demo')).toBeVisible();
    await captureDocShot(
      page,
      page.locator('.budget-card'),
      'public-budgets-preview',
    );

    await page.getByRole('button', { name: 'Report' }).click();
    await expect(
      page.getByRole('heading', { name: 'Report Budget' }),
    ).toBeVisible();
    await expect(page.getByText('Spam or promotional content')).toBeVisible();
    await captureDocShot(
      page,
      page.locator('.inline-report-form'),
      'public-budgets-report',
    );
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(
      page.getByRole('button', { name: 'Add to My Budgets' }),
    ).toBeVisible();
  });

  test('captures the masked viewer surfaces after adding', async ({
    strangerPage,
  }) => {
    const page = strangerPage as Page;
    await page.goto(`/budgets/${PUBLIC_DEMO_BUDGET_ID}/public`);
    await waitForAppReady(page);
    await acknowledgeCommunityContent(page);

    // Idempotent across variant runs within one seeded DB: a second run of
    // this spec sees the already-added state and skips straight to opening.
    const addButton = page.getByRole('button', { name: 'Add to My Budgets' });
    if (await addButton.isVisible({ timeout: 3000 }).catch(() => false)) {
      await addButton.click();
      const alert = page.locator('ion-alert:not(.overlay-hidden)').last();
      await waitForModalInteractive(alert);
      await expect(alert.getByText('Add Public Budget')).toBeVisible();
      await captureDocShot(page, alert, 'public-budgets-add-confirm');
      await alert
        .locator('button')
        .filter({ hasText: /^Add Budget$/ })
        .click();
      await page.waitForURL(/\/tracker\/budgets/);
      // The success toast lingers ~2s and would photograph over the header.
      await expect(page.getByText('Budget added to your list!')).toBeHidden({
        timeout: 10000,
      });
    } else {
      await page.goto('/tracker/budgets');
    }
    await waitForAppReady(page);

    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Coaching Demo');
    await clickGridRow(row);
    await page.getByRole('button', { name: 'Open Budget' }).click();
    await page.waitForURL(/\/planner/);
    await waitForAppReady(page);
    await expect(page.getByText('Rent').first()).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(
      page,
      page.locator('body'),
      'public-budgets-masked-planner',
    );

    await page.goto(`/tracker/budget/${PUBLIC_DEMO_BUDGET_ID}/setup/accounts`);
    await waitForAppReady(page);
    const accountsGrid = page.getByTestId('accounts-data-grid');
    await expect(accountsGrid).toBeVisible();
    await waitForGridToLoad(accountsGrid);
    // The masked labels replace the owner's typed names for viewers.
    await expect(
      accountsGrid.locator('.ag-row').filter({ hasText: 'Checking' }).first(),
    ).toBeVisible();
    await expect(accountsGrid.getByText('Everyday Checking')).toHaveCount(0);
    await page.mouse.move(2, 2);
    await captureDocShot(page, accountsGrid, 'public-budgets-masked-accounts');

    // Still in the added state: the Remove Public Budget confirmation.
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const budgetsGrid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(budgetsGrid);
    const demoRow = await scrollGridUntilRowVisible(
      budgetsGrid,
      'Coaching Demo',
    );
    await clickGridRow(demoRow);
    await page.getByRole('button', { name: 'Leave Budget' }).click();
    const removeModal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(removeModal);
    await expect(removeModal.getByText('Remove Public Budget')).toBeVisible();
    await captureDocShot(page, removeModal, 'public-budgets-remove-dialog');
    await removeModal.getByRole('button', { name: 'Close' }).click();
  });
});

test.describe('Profile documentation screenshots', () => {
  // Serial: the hidden-profile test flips visibility off and back on, so it
  // must run after the two captures that need the profile visible.
  test.describe.configure({ mode: 'serial' });

  test('captures the owner profile page', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/profiles/family-demo');
    await waitForAppReady(page);
    // The header renders the handle in nested elements; first() avoids the
    // strict-mode violation.
    await expect(page.getByText('@family-demo').first()).toBeVisible();
    await expect(page.getByText('Coaching Demo')).toBeVisible();
    // Owner-only management tab next to the three public tabs.
    await expect(
      page.locator('ion-tab-button').filter({ hasText: 'Published' }),
    ).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'profile-public-budgets');
  });

  test('captures the Edit Profile dialog', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/profiles/family-demo');
    await waitForAppReady(page);
    await page.getByRole('button', { name: 'Edit Profile' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Show profile page')).toBeVisible();
    await expect(modal.getByText('Show icon sets')).toBeVisible();
    await captureDocShot(page, modal, 'profile-edit-dialog');
    await modal.getByRole('button', { name: 'Close' }).click();
  });

  test('captures the hidden profile state and restores it', async ({
    authedPage,
  }) => {
    const page = authedPage as Page;
    const setMasterToggle = async (on: boolean) => {
      await page.getByRole('button', { name: 'Edit Profile' }).click();
      const modal = page.locator('ion-modal.show-modal').last();
      await waitForModalInteractive(modal);
      const toggle = modal
        .locator('ion-item')
        .filter({ hasText: 'Show profile page' })
        .locator('ion-toggle');
      const checked = await toggle.getAttribute('aria-checked');
      if ((checked === 'true') !== on) {
        await toggle.click();
      }
      await modal.getByRole('button', { name: 'Save' }).click();
      await expect(modal).toBeHidden();
      // Toggle-only saves never touch the username moderation counter.
      await expect(page.getByText('Profile updated')).toBeHidden({
        timeout: 10000,
      });
    };

    await page.goto('/profiles/family-demo');
    await waitForAppReady(page);
    await setMasterToggle(false);
    await expect(page.getByText('Your Profile is Hidden')).toBeVisible();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'profile-hidden');
    await setMasterToggle(true);
    await expect(
      page.locator('ion-tab-button').filter({ hasText: 'Budgets' }),
    ).toBeVisible();
  });

  test('captures the Set Up Your Profile dialog', async ({
    authenticateAs,
  }) => {
    // riley has no username, so the first-time setup dialog opens on the
    // menu's Profile entry.
    const { page } = await authenticateAs(
      BAN_TARGET_USER.EMAIL,
      BAN_TARGET_USER.PASSWORD,
      BAN_TARGET_USER.DISPLAY_NAME,
    );
    await page.goto('/user/profile');
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Set Up Your Profile')).toBeVisible();
    await expect(modal.getByText(/keeps your email private/)).toBeVisible();
    await captureDocShot(page, modal, 'profile-setup-dialog');
  });
});

test.describe('Collaborator perspective documentation screenshots', () => {
  test('captures the editor toolbar', async ({ strangerPage }) => {
    const page = strangerPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Family Budget');
    await clickGridRow(row);
    const editButton = page.getByRole('button', {
      name: 'Edit Budget',
      exact: true,
    });
    await expect(editButton).toBeDisabled();
    await expect(
      page.getByRole('button', { name: 'Leave Budget' }),
    ).toBeEnabled();
    await page.mouse.move(2, 2);
    await captureDocShot(
      page,
      page.getByTestId('budgets-toolbar'),
      'sharing-editor-toolbar',
    );
  });

  test('captures the free-owner sharing upsell', async ({ strangerPage }) => {
    // sam is free tier and owns Weekend Projects, so the Edit Budget dialog
    // shows the premium upsell where the sharing card would be.
    const page = strangerPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Weekend Projects');
    await clickGridRow(row);
    await page
      .getByRole('button', { name: 'Edit Budget', exact: true })
      .click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText(/To enable budget sharing/)).toBeVisible();
    await captureDocShot(page, modal, 'public-budgets-upsell');
  });

  test('captures the viewer read-only planner', async ({ authenticateAs }) => {
    // riley has View Only access to Family Budget.
    const { page } = await authenticateAs(
      BAN_TARGET_USER.EMAIL,
      BAN_TARGET_USER.PASSWORD,
      BAN_TARGET_USER.DISPLAY_NAME,
    );
    await page.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);
    await waitForAppReady(page);
    await expect(page.getByText('Groceries').first()).toBeVisible();
    // On the phone the resolve/edit items sit in the toolbar overflow; the
    // visible read-only proof is the disabled Add Flow control.
    await expect(page.getByRole('button', { name: 'Add Flow' })).toBeDisabled();
    await page.mouse.move(2, 2);
    await captureDocShot(page, page.locator('body'), 'sharing-viewer-planner');
  });
});

test.describe('Privacy and leaving documentation screenshots', () => {
  test('captures the Privacy & Blocking card', async ({ authedPage }) => {
    const page = authedPage as Page;
    await page.goto('/user/settings');
    await waitForAppReady(page);
    const card = page.locator('#privacy');
    await card.scrollIntoViewIfNeeded();
    await expect(card.getByText('taylor@example.com')).toBeVisible();
    await expect(card.getByRole('button', { name: 'Unblock' })).toBeVisible();
    await captureDocShot(page, card, 'sharing-privacy-blocking');
  });

  test('captures the Leave Shared Budget dialog', async ({ strangerPage }) => {
    const page = strangerPage as Page;
    await page.goto('/tracker/budgets');
    await waitForAppReady(page);
    const grid = page.getByTestId('budgets-data-grid');
    await expect(grid).toBeVisible();
    await waitForGridToLoad(grid);
    const row = await scrollGridUntilRowVisible(grid, 'Family Budget');
    await clickGridRow(row);
    // For a non-owner the toolbar's trash slot is relabeled Leave Budget.
    await page.getByRole('button', { name: 'Leave Budget' }).click();
    const modal = page.locator('ion-modal.show-modal').last();
    await waitForModalInteractive(modal);
    await expect(modal.getByText('Leave Shared Budget')).toBeVisible();
    await captureDocShot(page, modal, 'sharing-leave-shared-budget');
    await modal.getByRole('button', { name: 'Close' }).click();
  });
});
