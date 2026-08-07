/**
 * Receipt-Based Budgeting documentation screenshots. Walks one fresh user
 * through the whole unicorn journey (the same states receipt-first-journey
 * proves) and captures the receipt-based-budgeting.md placeholders live:
 * welcome fork, From Receipts dialog, collecting card, ready card, Build
 * review, Paying Account step, update card, and the Setup build card.
 *
 * The docs capture environment runs with the premium bypass off
 * (VITE_DEV_BYPASS_SUBSCRIPTION=false), so the fresh user renders free-tier
 * captions on the two choice surfaces. The user is marked premium via the
 * fixture seam right after those captures so the 14 stub-parsed seeding
 * round trips are not scan-capped (monetization policy, not this journey).
 */

import { resolve } from 'path';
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
import { captureDocShot } from '../../utils/screenshots';
import { clickSaveButton } from '../../utils/test-helpers';

const WALMART_FIXTURE = resolve(
  __dirname,
  '../../fixtures/receipt-sample-2.jpg',
);
const CAFE_FIXTURE = resolve(__dirname, '../../fixtures/receipt-nomatch.jpg');

// Below the two-week dial: 5 receipts across 8 days -> collecting state.
const COLLECTING_WALMART_DATES = [
  '2026-07-03',
  '2026-07-05',
  '2026-07-07',
  '2026-07-09',
];
const COLLECTING_CAFE_DATES = ['2026-07-04'];
// The rest of the journey build set: 15-day span, 11 receipts, 3 departments
// past the floor -> ready state with deterministic amounts.
const READY_WALMART_DATES = [
  '2026-07-11',
  '2026-07-13',
  '2026-07-15',
  '2026-07-17',
];
const READY_CAFE_DATES = ['2026-07-08', '2026-07-12'];
// Newer receipts after the build -> update state with a change badge.
const UPDATE_WALMART_DATES = ['2026-07-19', '2026-07-21'];
const UPDATE_CAFE_DATES = ['2026-07-20'];

test.describe('Receipt-Based Budgeting documentation screenshots', () => {
  test('captures the receipts-first journey states', async ({ browser }) => {
    // 14 real parse round trips plus two review flows, per docs project.
    test.setTimeout(360_000);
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

      // --- From Receipts dialog (still free: caption + collecting notice) -
      await page.goto('/tracker/budgets');
      await expect(
        page.locator('[data-testid="budgets-data-grid"]'),
      ).toBeVisible({ timeout: 15_000 });
      await page
        .getByRole('button', { name: 'Create Budget', exact: true })
        .click();
      const createDialog = page.locator('ion-modal.show-modal').last();
      await createDialog.getByTestId('mode-receipts').click();
      await expect(
        createDialog.getByText("You're already collecting receipts", {
          exact: false,
        }),
      ).toBeVisible({ timeout: 15_000 });
      await captureDocShot(
        page,
        createDialog,
        'receipt-budgeting-create-from-receipts',
      );
      await createDialog.getByRole('button', { name: 'Close' }).click();

      // --- Seed below the dials -> collecting card ------------------------
      await markUserPremiumByFirebaseUid(user.firebaseUid);
      client = await createApiClient(user.email, user.password);
      for (const date of COLLECTING_WALMART_DATES) {
        await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
      }
      for (const date of COLLECTING_CAFE_DATES) {
        await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
      }
      await page.goto(`/tracker/budget/${budgetId}/receipts`);
      const journeyCard = page.locator('[data-testid="journey-card"]:visible');
      await expect(journeyCard).toBeVisible({ timeout: 20_000 });
      await expect(journeyCard).toContainText('Collecting receipts');
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-collecting-card',
      );

      // --- Seed the rest -> ready card ------------------------------------
      for (const date of READY_WALMART_DATES) {
        await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
      }
      for (const date of READY_CAFE_DATES) {
        await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
      }
      // An existing account so the Paying Account step shows the radio list
      // plus the New account option, as the page describes.
      await createAccount(client, budgetId, {
        nm: 'Everyday Checking',
        typ: 'checking',
      });
      await page.reload();
      await expect(journeyCard).toBeVisible({ timeout: 20_000 });
      await expect(journeyCard).toContainText("You're ready");
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-ready-card',
      );

      // --- Build review + Paying Account ----------------------------------
      await page.locator('[data-testid="journey-build"]:visible').click();
      const review = page.locator('ion-modal.show-modal').last();
      await expect(review.getByText('Build from Receipts')).toBeVisible({
        timeout: 15_000,
      });
      await expect(review.locator('.build-review__row-name')).toHaveText([
        'Household',
        'Dairy & eggs',
        'Produce',
      ]);
      await captureDocShot(page, review, 'receipt-budgeting-build-review');

      await review.getByRole('button', { name: 'Next', exact: true }).click();
      await expect(
        review.getByText(
          'Choose the account these monthly amounts are paid from.',
        ),
      ).toBeVisible();
      await expect(review.getByText('Everyday Checking')).toBeVisible();
      await captureDocShot(page, review, 'receipt-budgeting-paying-account');
      await review.getByText('Everyday Checking').click();
      await clickSaveButton(review);
      await expect(
        page.getByText('Your budget was built from your receipts.', {
          exact: false,
        }),
      ).toBeVisible({ timeout: 20_000 });

      // --- Newer receipts -> update card on the Receipts tab --------------
      for (const date of UPDATE_WALMART_DATES) {
        await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
      }
      for (const date of UPDATE_CAFE_DATES) {
        await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
      }
      await page.goto(`/tracker/budget/${budgetId}/receipts`);
      await expect(journeyCard).toBeVisible({ timeout: 20_000 });
      await expect(journeyCard).toContainText('Budget updates available');
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-update-card',
      );

      // --- Setup build card with the New receipts badge -------------------
      await page.goto(`/tracker/budget/${budgetId}/setup/categories`);
      const setupCard = page.locator(
        '[data-testid="setup-build-card"]:visible',
      );
      await expect(setupCard).toBeVisible({ timeout: 20_000 });
      await expect(setupCard).toContainText('Update from your receipts');
      await captureDocShot(
        page,
        page.locator('body'),
        'receipt-budgeting-setup-card',
      );
    } finally {
      await client?.dispose?.();
      await context?.close();
    }
  });
});
