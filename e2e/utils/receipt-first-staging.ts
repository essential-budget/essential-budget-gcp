/**
 * Shared staging for receipts-first capture specs (v2 AI Sync engine).
 *
 * A fresh user who walked the welcome fork into a receipts-first budget
 * holding enough parsed receipts for a sync to propose real budget lines.
 * Seeding runs through the real upload -> parse -> review pipeline (stubbed
 * parse fixtures), and the build itself runs the real trigger -> job ->
 * validator -> cache pipeline with the model call stubbed
 * (`E2E_STUB_BUILD=1`, set for every project in playwright.config.ts), so
 * the captured screens show genuine app state at zero AI spend.
 *
 * This module is also the SINGLE HOME for the receipts-first fixture
 * vocabulary every receipt-first spec shares: which fixture image is which
 * merchant, and the run-relative month anchor (`monthFirst`) their dates are
 * built from. The staging walk below is used by the marketing captures
 * (docs-screenshots/marketing.spec.ts); the documentation captures
 * (docs-screenshots/receipt-budgeting.spec.ts) and the journey e2e
 * (user-flows/receipt-first-journey.spec.ts) stage their own walks on
 * purpose - they photograph or assert the intermediate states this helper
 * skips past (the fork itself, the From Receipts dialog, the first-run sync
 * callout, and the pre-spend credits confirm), so they seed incrementally -
 * but they take the fixtures and the anchor from here rather than keeping a
 * private copy, so all three suites always describe the same period grid.
 *
 * Dates are RUN-RELATIVE (the 1st of recent months): the sync engine's
 * period grid is anchored against today, so absolute dates would drift out
 * of the backdating window and change what the captures show over time.
 * Walmart's fixture pays $14.50 a receipt and Corner Cafe's $4.00, so the
 * proposal is deterministic: a monthly Walmart line at $15.00 (the average
 * of its covered months) and a monthly Corner Cafe line at $4.00.
 *
 * Both seeded merchants map cleanly onto the canonical tree (E11): the
 * grocery store to Food > Groceries and the cafe to Food > Dining Out, so
 * the captured screens show a chart a real user would recognize.
 */

import { resolve } from 'path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { signUpFreshUser } from './fresh-user';
import { markUserPremiumByFirebaseUid } from './test-db';
import { createApiClient, createAccount, type ApiClient } from './api-factory';
import { seedDatedReceipt } from './receipt-seeding';

/** The grocery-store fixture: parses as Walmart, $14.50 a receipt. */
export const WALMART_FIXTURE = resolve(
  __dirname,
  '../fixtures/receipt-sample-2.jpg',
);
/** The cafe fixture: parses as Corner Cafe, $4.00 a receipt. */
export const CAFE_FIXTURE = resolve(
  __dirname,
  '../fixtures/receipt-nomatch.jpg',
);

/**
 * 'YYYY-MM-01' for the month `offset` months from now, in LOCAL time (the
 * backend's date-only today), so every run sees the same period layout.
 *
 * The ONE anchor for every receipt-first spec (staging, the docs captures,
 * and the journey e2e). Changing its semantics - to UTC, or off the 1st -
 * moves the seeded period grid for all of them together, which is the point:
 * a private copy in one spec would let the suites disagree about which
 * periods are backdated with nothing turning red.
 */
export function monthFirst(offset: number): string {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth() + offset, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}

/** The build set: three monthly Walmart receipts and two Corner Cafe ones. */
const WALMART_MONTH_OFFSETS = [-3, -2, -1];
const CAFE_MONTH_OFFSETS = [-3, -2];

export interface ReceiptsFirstFixture {
  page: Page;
  budgetId: string;
  client: ApiClient;
  /** Closes the API client. The caller owns the browser context. */
  dispose: () => Promise<void>;
}

/**
 * Walk a fresh user through the welcome fork into a receipts-first budget.
 * Returns before any receipts exist, so a caller can capture the empty or
 * collecting states.
 */
export async function createReceiptsFirstBudget(
  context: BrowserContext,
): Promise<{
  page: Page;
  budgetId: string;
  email: string;
  password: string;
  firebaseUid: string;
}> {
  const user = await signUpFreshUser('receipts-first', 'Receipts First');
  const { setupAuthentication } = await import('../fixtures/auth.fixture');
  await setupAuthentication(
    context,
    user.email,
    user.password,
    user.displayName,
  );
  const page = await context.newPage();

  await page.goto('/tracker/budgets');
  await expect(page.getByText('Welcome to Essential Budget!')).toBeVisible({
    timeout: 45_000,
  });
  await page.getByRole('button', { name: 'Get Started' }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  await page
    .getByRole('button', { name: 'Start by capturing receipts' })
    .click();
  await page.getByRole('button', { name: 'Start Capturing Receipts' }).click();
  await page.waitForURL(/\/tracker\/budget\/[0-9a-f-]+\/receipts/, {
    timeout: 30_000,
  });
  const budgetId = page
    .url()
    .match(/\/tracker\/budget\/([0-9a-f-]+)\/receipts/)![1];

  return {
    page,
    budgetId,
    email: user.email,
    password: user.password,
    firebaseUid: user.firebaseUid,
  };
}

/**
 * The full ready-to-build fixture: a receipts-first budget holding the
 * build set plus one existing account (so the Paying Account step shows the
 * pick-or-create choice the help page describes).
 *
 * The user is marked premium through the same fixture seam the seed script
 * uses: building and syncing a budget from receipts is Premium (v2 pricing
 * D5), and the seeding round trips must not be scan-capped (D1).
 */
export async function stageReadyReceiptsFirstBudget(
  context: BrowserContext,
): Promise<ReceiptsFirstFixture> {
  const { page, budgetId, email, password, firebaseUid } =
    await createReceiptsFirstBudget(context);

  await markUserPremiumByFirebaseUid(firebaseUid);
  const client = await createApiClient(email, password);

  for (const offset of WALMART_MONTH_OFFSETS) {
    await seedDatedReceipt(
      client,
      budgetId,
      WALMART_FIXTURE,
      monthFirst(offset),
    );
  }
  for (const offset of CAFE_MONTH_OFFSETS) {
    await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, monthFirst(offset));
  }
  await createAccount(client, budgetId, {
    nm: 'Everyday Checking',
    typ: 'checking',
  });

  return {
    page,
    budgetId,
    client,
    dispose: () => client.dispose(),
  };
}

/**
 * Open the Receipts tab and wait for the sync button, dismissing the first-run
 * callout so it never covers what a caller is about to click.
 */
export async function showReceiptsSync(
  page: Page,
  budgetId: string,
): Promise<void> {
  await page.goto(`/tracker/budget/${budgetId}/receipts`);
  await expect(page.locator('[data-testid="sync-budget"]:visible')).toBeVisible(
    {
      timeout: 20_000,
    },
  );
  await dismissSyncCallout(page);
}

/** Dismiss the one-time sync callout if this device has not seen it yet. */
export async function dismissSyncCallout(page: Page): Promise<void> {
  const dismiss = page.locator('[data-testid="sync-callout-dismiss"]');
  if (await dismiss.isVisible().catch(() => false)) {
    await dismiss.click();
    await expect(dismiss).toBeHidden();
  }
}

/**
 * Open the Build from Receipts review from the toolbar's sync button,
 * accepting the pre-spend credits confirm when the sync needs a model call
 * (a cached or caught-up proposal opens the review directly, E8).
 */
export async function openBuildReview(page: Page): Promise<void> {
  await page.locator('[data-testid="sync-budget"]:visible').click();
  await startSyncIfConfirmed(page);
  const review = page.locator('ion-modal.show-modal').last();
  await expect(review.getByText('Build from Receipts')).toBeVisible({
    timeout: 45_000,
  });
  await expect(review.locator('.build-review__row-name').first()).toHaveText(
    'Walmart',
  );
  await expect(review.getByLabel('Include Corner Cafe').first()).toBeVisible();
}

/**
 * Accept the "Sync with AI" pre-spend confirm if it opened. Returns true
 * when a model-calling sync was started, false when the proposal came from
 * the cache or the budget was already caught up (E8: no confirm, no spend).
 */
export async function startSyncIfConfirmed(page: Page): Promise<boolean> {
  const start = page.locator('[data-testid="sync-confirm-start"]');
  const review = page.locator('.build-review');
  // The tap reads the status first, so neither surface exists yet: wait for
  // whichever one the server's answer routes to.
  await expect
    .poll(
      async () => {
        if (await start.isVisible().catch(() => false)) return 'confirm';
        if (await review.isVisible().catch(() => false)) return 'review';
        return 'pending';
      },
      { timeout: 30_000, intervals: [250] },
    )
    .not.toBe('pending');
  if (!(await start.isVisible().catch(() => false))) return false;
  await start.click();
  await expect(start).toBeHidden({ timeout: 45_000 });
  return true;
}
