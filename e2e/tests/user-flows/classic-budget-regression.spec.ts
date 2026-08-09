/**
 * Classic-budget regression (receipt plan 2026-08-06, slice 9).
 *
 * The receipt-first workflow must leave every classic budget bit-identical:
 * - the tab bar keeps the classic order (Setup, Planner, Reports, History,
 *   More) with NO Receipts tab;
 * - the More menu keeps Receipts (and does NOT gain History);
 * - the Receipts page shows no journey card and Setup shows no build card;
 * - the budget-first onboarding path still offers the two classic cards
 *   (Sample Budget / Start from Scratch) behind the intent fork.
 *
 * The exact classic markup is pinned by unit tests (TabsContainer,
 * WelcomeModal); this spec pins the rendered app so a mode-detection
 * regression (for example a budget wrongly treated as receipts-first)
 * cannot ship.
 */

import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { TEST_BUDGET_ID } from '../../fixtures/test-users';
import { signUpFreshUser } from '../../utils/fresh-user';
import { waitForGridToLoad } from '../../utils/test-helpers';

test.describe('Classic budgets are untouched by the receipt-first mode', () => {
  test('classic tab order, More menu, and absent receipt-first surfaces', async ({
    authedPage,
  }) => {
    await authedPage.goto(`/tracker/budget/${TEST_BUDGET_ID}/planner`);

    // Classic order: Setup, Planner, Reports, History, More. No Receipts tab.
    const tabBar = authedPage.locator('ion-tab-bar.tabs-bar:visible');
    await expect(tabBar).toBeVisible({ timeout: 20_000 });
    expect(
      await tabBar
        .locator('ion-tab-button')
        .evaluateAll((els) => els.map((el) => el.getAttribute('tab'))),
    ).toEqual(['setup', 'planner', 'reports', 'history', 'more']);

    // The More menu keeps Receipts and does not gain History.
    await tabBar.locator('ion-tab-button[tab="more"]').click();
    const morePopover = authedPage.locator('.more-tab-popover:visible');
    await expect(morePopover).toBeVisible({ timeout: 10_000 });
    await expect(morePopover.locator('ion-item ion-label')).toHaveText([
      'Receipts',
      'Shopping Lists',
      'Recipes',
    ]);

    // The classic Receipts page (reached through More, the classic user's
    // real path - in-app navigation, no hard reload) has NO receipt-budget
    // surfaces: no sync button, no first-run callout, no journey card. This
    // budget's structure was not built from receipts.
    await morePopover.getByText('Receipts', { exact: true }).click();
    await expect(morePopover).not.toBeVisible();
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({ timeout: 20_000 });
    await expect(authedPage.locator('[data-testid="sync-budget"]')).toHaveCount(
      0,
    );
    await expect(
      authedPage.locator('[data-testid="sync-callout"]'),
    ).toHaveCount(0);
    await expect(
      authedPage.locator('[data-testid="journey-card"]'),
    ).toHaveCount(0);

    // Classic Setup has NO build card either. Wait for the accounts grid to
    // render first so the absence assertion is judged on a loaded page.
    await tabBar.locator('ion-tab-button[tab="setup"]').click();
    const accountsGrid = authedPage.locator('.ag-root-wrapper:visible').first();
    await waitForGridToLoad(accountsGrid, 20_000);
    await expect(
      authedPage.locator('[data-testid="setup-build-card"]'),
    ).toHaveCount(0);
  });

  test('budget-first onboarding still offers the classic two cards', async ({
    browser,
  }) => {
    const user = await signUpFreshUser('classic-onboarding', 'Classic User');
    const context = await browser.newContext();
    try {
      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();
      // Generous cold-boot budget: see receipt-first-journey.spec.ts (a
      // fresh user's first paint runs the full bootstrap under load).
      await page.goto('/tracker/budgets');
      await expect(page.getByText('Welcome to Essential Budget!')).toBeVisible({
        timeout: 45_000,
      });
      await page.getByRole('button', { name: 'Get Started' }).click();
      await page.getByRole('button', { name: 'Continue' }).click();

      // The intent fork, then the unchanged budget-first options.
      await page.getByRole('button', { name: 'Start with a budget' }).click();
      await expect(
        page.getByRole('button', { name: 'Start with Sample Budget' }),
      ).toBeVisible();
      await expect(
        page.getByRole('button', { name: 'Start from Scratch' }),
      ).toBeVisible();
    } finally {
      await context.close();
    }
  });
});
