/**
 * Receipt-Based Budgeting documentation screenshots (v2 AI Sync engine).
 *
 * Walks one fresh user through the whole receipts-first journey (the same
 * states receipt-first-journey proves) and captures the
 * receipt-based-budgeting.md placeholders live: welcome fork, From Receipts
 * dialog, sync callout, Receipts toolbar, the pre-spend credits confirm, the
 * Build review, the Paying Account step, and the update review.
 *
 * The docs capture environment runs with the premium bypass off
 * (VITE_DEV_BYPASS_SUBSCRIPTION=false), so the fresh user renders the
 * free-tier captions on the two choice surfaces (v2 pricing D1/D5: the
 * lifetime scan allowance plus the Premium build gate). The user is marked
 * premium via the fixture seam right after those captures: building and
 * syncing are Premium (D5), and the stub-parsed seeding round trips must not
 * be scan-capped (D1).
 *
 * The build itself runs the REAL trigger -> job -> validator -> cache ->
 * apply pipeline with only the model call stubbed (E2E_STUB_BUILD=1, set for
 * every project in playwright.config.ts), so the captured review shows
 * genuine proposal rows at zero AI spend.
 *
 * Dates are RUN-RELATIVE, because the engine's period grid is anchored
 * against today (E5/E6/E9). With Walmart's fixture paying $14.50 a receipt
 * and Corner Cafe's $4.00:
 * - build: Walmart on the 1st of M-3, M-2, M-1 and Corner Cafe on the 1st of
 *   M-3 propose a monthly Walmart line at $15.00 (the average of its two
 *   fully covered months) and a monthly Corner Cafe line at $4.00 (an early
 *   estimate: its evidence does not cover a full month).
 * - update: two more Walmart receipts inside M-1 raise its trailing average
 *   (an Amount Update), while Corner Cafe passes two full quiet months
 *   measured against the budget's newest receipt (a No Longer in Your
 *   Receipts row).
 *
 * Both merchants map onto the canonical tree (E11): the grocery store to
 * Food > Groceries and the cafe to Food > Dining Out, so every published
 * screenshot shows chart rows a real user would recognize.
 */

import type { BrowserContext, Page } from '@playwright/test';
import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import { markUserPremiumByFirebaseUid } from '../../utils/test-db';
import {
  createApiClient,
  createAccount,
  type ApiClient,
} from '../../utils/api-factory';
import { seedDatedReceipt } from '../../utils/receipt-seeding';
// The fixtures and the run-relative month anchor are shared with the journey
// e2e, so both suites always describe the same period grid.
import {
  CAFE_FIXTURE,
  monthFirst,
  startSyncIfConfirmed,
  WALMART_FIXTURE,
} from '../../utils/receipt-first-staging';
import { captureDocShot } from '../../utils/screenshots';
import { clickSaveButton } from '../../utils/test-helpers';

/** 'YYYY-MM-DD' on `day` of the month `offset` months from now (local). */
function monthDay(offset: number, day: number): string {
  return `${monthFirst(offset).slice(0, 8)}${String(day).padStart(2, '0')}`;
}

test.describe('Receipt-Based Budgeting documentation screenshots', () => {
  test('captures the receipts-first journey states', async ({ browser }) => {
    // Nine real parse round trips, two build jobs, an apply with History
    // backfill, and eight captures in four variants.
    test.setTimeout(420_000);
    const user = await signUpFreshUser('docs-receipt-budgeting', 'Docs Casey');
    let context: BrowserContext | null = null;
    let client: ApiClient | null = null;
    try {
      context = await browser.newContext();
      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();

      // --- Welcome fork (free user: the plan caption renders) -------------
      await page.goto('/tracker/budgets');
      await expect(page.getByText('Welcome to Essential Budget!')).toBeVisible({
        timeout: 45_000,
      });
      await page.getByRole('button', { name: 'Get Started' }).click();
      await page.getByRole('button', { name: 'Continue' }).click();
      await expect(
        page.getByRole('button', { name: 'Start by capturing receipts' }),
      ).toBeVisible();
      const welcomeModal = page.locator('ion-modal.show-modal').last();
      // Settled-state contract for the capture: the free-plan caption states
      // the lifetime allowance AND the Premium build gate (v2 pricing D1/D5).
      await expect(
        welcomeModal.getByTestId('receipts-plan-caption'),
      ).toHaveText(
        'Free plan: 10 receipt scans included. Building the budget from them is a Premium feature.',
      );
      await captureDocShot(
        page,
        welcomeModal,
        'receipt-budgeting-welcome-fork',
      );
      // getting-started.md shows the same fork plus the budget choice screen
      // behind "Start with a budget"; this fresh user can stage both, which
      // the onboarded docs fixture never could.
      await captureDocShot(page, welcomeModal, 'getting-started-intent-fork');
      await page.getByRole('button', { name: 'Start with a budget' }).click();
      await expect(
        page.getByRole('button', { name: 'Start with Sample Budget' }),
      ).toBeVisible();
      await captureDocShot(page, welcomeModal, 'getting-started-welcome');
      await welcomeModal.getByRole('button', { name: 'Back' }).click();
      await expect(
        page.getByRole('button', { name: 'Start by capturing receipts' }),
      ).toBeVisible();

      // --- Create the receipts-first budget through the fork --------------
      await page
        .getByRole('button', { name: 'Start by capturing receipts' })
        .click();
      await expect(page.getByLabel('Budget name')).toHaveValue('My Budget');
      await page
        .getByRole('button', { name: 'Start Capturing Receipts' })
        .click();
      await page.waitForURL(/\/tracker\/budget\/[0-9a-f-]+\/receipts/, {
        timeout: 30_000,
      });
      const budgetId = page
        .url()
        .match(/\/tracker\/budget\/([0-9a-f-]+)\/receipts/)![1];

      // --- From Receipts dialog (still free: the plan caption renders) -----
      // The already-collecting notice no longer appears for FREE users: its
      // only data source is the Premium-gated sync status read (v2 pricing
      // D5), so the docs capture shows the free-plan caption state instead.
      await page.goto('/tracker/budgets');
      await expect(
        page.locator('[data-testid="budgets-data-grid"]'),
      ).toBeVisible({ timeout: 15_000 });
      await page
        .getByRole('button', { name: 'Create Budget', exact: true })
        .click();
      const createDialog = page.locator('ion-modal.show-modal').last();
      await createDialog.getByTestId('mode-receipts').click();
      // One sentence since Bring Your Own AI was removed (#589). Creating a
      // receipts-first budget is open to every plan; the Premium prompt sits
      // on the Sync button inside the budget, so the dialog no longer says it.
      await expect(createDialog.getByTestId('plan-caption')).toHaveText(
        'The free plan includes 10 receipt scans.',
        { timeout: 15_000 },
      );
      await captureDocShot(
        page,
        createDialog,
        'receipt-budgeting-create-from-receipts',
      );
      await createDialog.getByRole('button', { name: 'Close' }).click();

      // --- First receipts -> the sync callout on the Receipts tab ---------
      await markUserPremiumByFirebaseUid(user.firebaseUid);
      client = await createApiClient(user.email, user.password);
      await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, monthFirst(-3));
      await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, monthFirst(-3));
      await page.goto(`/tracker/budget/${budgetId}/receipts`);
      const syncButton = page.locator('[data-testid="sync-budget"]:visible');
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      // Wait for the seeded rows before capturing: a capture taken while the
      // list is still loading shows an empty page, which contradicts the
      // surrounding copy.
      await expect(
        page.locator('[data-testid="receipt-row"]:visible').first(),
      ).toBeVisible({ timeout: 20_000 });
      // The one-time callout pointing at the sync button: the first thing a
      // new receipts-first user sees, so the docs show it.
      await expect(page.locator('[data-testid="sync-callout"]')).toBeVisible({
        timeout: 15_000,
      });
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-sync-callout',
      );
      await page.locator('[data-testid="sync-callout-dismiss"]').click();

      // --- Seed the rest of the build set ---------------------------------
      await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, monthFirst(-2));
      await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, monthFirst(-1));
      // An existing account so the Paying Account step shows the radio list
      // plus the New account option, as the page describes.
      await createAccount(client, budgetId, {
        nm: 'Everyday Checking',
        typ: 'checking',
      });
      await page.reload();
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      await expect(
        page.locator('[data-testid="receipt-row"]:visible').first(),
      ).toBeVisible({ timeout: 20_000 });
      // The toolbar itself, with Sync pinned beside Scan.
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-receipts-toolbar',
      );

      // --- The pre-spend credits confirm (D7) ------------------------------
      await syncButton.click();
      const confirm = page.locator('ion-modal.show-modal').last();
      await expect(confirm.getByText('Sync with AI')).toBeVisible({
        timeout: 30_000,
      });
      await expect(
        confirm.locator('[data-testid="sync-confirm-cost"]'),
      ).toContainText('up to 15 AI credits');
      await captureDocShot(page, confirm, 'receipt-budgeting-sync-confirm');

      // --- Build review + Paying Account ----------------------------------
      await startSyncIfConfirmed(page);
      const review = page.locator('ion-modal.show-modal').last();
      await expect(review.getByText('Build from Receipts')).toBeVisible({
        timeout: 45_000,
      });
      await expect(
        review.locator('.build-review__row-name').first(),
      ).toHaveText('Walmart');
      await expect(
        review.getByLabel('Include Corner Cafe').first(),
      ).toBeVisible();
      // The row disclosures the page describes: cadence, the amount's basis,
      // and the server-computed History preview.
      await expect(
        review.locator('[data-testid="build-row-cadence-flow:1"]'),
      ).toHaveText('each month');
      await expect(
        review.locator('[data-testid="build-row-history-flow:1"]'),
      ).toContainText('will be added to History.');
      // Canonical placement (E11): never a catch-all test category.
      await expect(
        review.getByText('New category: Food > Groceries.').first(),
      ).toBeVisible();
      await expect(
        review.getByText('New category: Food > Dining Out.').first(),
      ).toBeVisible();
      await captureDocShot(page, review, 'receipt-budgeting-build-review');

      await review.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        review.getByText('Choose the account these amounts are paid from.'),
      ).toBeVisible();
      await expect(review.getByText('Everyday Checking')).toBeVisible();
      await captureDocShot(page, review, 'receipt-budgeting-paying-account');
      await review.getByText('Everyday Checking').click();
      await clickSaveButton(review);
      await expect(
        page.getByText('Your budget was built from your receipts', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 45_000 });

      // --- Newer receipts -> the update review off the same button --------
      // Two more Walmart receipts inside M-1 raise its trailing average, and
      // Corner Cafe goes quiet for two full months of its own rhythm. Both
      // merchants already carry durable rules, so this sync needs no model
      // call: the review opens straight away (E8).
      await seedDatedReceipt(
        client,
        budgetId,
        WALMART_FIXTURE,
        monthDay(-1, 10),
      );
      await seedDatedReceipt(
        client,
        budgetId,
        WALMART_FIXTURE,
        monthDay(-1, 20),
      );
      await page.goto(`/tracker/budget/${budgetId}/receipts`);
      await expect(syncButton).toBeVisible({ timeout: 20_000 });
      await syncButton.click();
      await startSyncIfConfirmed(page);
      const updateReview = page.locator('ion-modal.show-modal').last();
      await expect(updateReview.getByText('Sync from Receipts')).toBeVisible({
        timeout: 45_000,
      });
      await expect(updateReview.getByText('Amount Updates')).toBeVisible();
      await expect(
        updateReview.getByText('No Longer in Your Receipts'),
      ).toBeVisible();
      await captureDocShot(
        page,
        updateReview,
        'receipt-budgeting-update-review',
      );
    } finally {
      await client?.dispose?.();
      await context?.close();
    }
  });
});
