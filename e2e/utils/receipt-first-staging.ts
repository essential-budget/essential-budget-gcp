/**
 * Shared staging for receipts-first capture specs.
 *
 * A fresh user who walked the welcome fork into a receipts-first budget
 * holding enough parsed receipts for the budget proposal to be READY.
 * Seeding runs through the real upload -> parse -> review pipeline (stubbed
 * parse fixtures, zero AI), so the captured screens show genuine app state
 * rather than hand-written rows.
 *
 * Used by the marketing captures (docs-screenshots/marketing.spec.ts). The
 * documentation captures (docs-screenshots/receipt-budgeting.spec.ts) stage
 * their own walk on purpose: they photograph the intermediate states this
 * helper skips past (the fork itself, the From Receipts dialog, and the
 * collecting card at 5 receipts), so they seed incrementally instead.
 *
 * The dates are absolute so the proposal's arithmetic is deterministic
 * regardless of the run date, and they match the journey e2e's build set:
 * 11 receipts across 15 days, three departments past the four-receipt floor,
 * which yields Household $154, Dairy & eggs $60, Produce $23.
 */

import { resolve } from 'path';
import type { BrowserContext, Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { signUpFreshUser } from './fresh-user';
import { markUserPremiumByFirebaseUid } from './test-db';
import { createApiClient, createAccount, type ApiClient } from './api-factory';
import { seedDatedReceipt } from './receipt-seeding';

const WALMART_FIXTURE = resolve(__dirname, '../fixtures/receipt-sample-2.jpg');
const CAFE_FIXTURE = resolve(__dirname, '../fixtures/receipt-nomatch.jpg');

/** The build set: 15-day span, 11 receipts, 3 proposable departments. */
const WALMART_DATES = [
  '2026-07-03',
  '2026-07-05',
  '2026-07-07',
  '2026-07-09',
  '2026-07-11',
  '2026-07-13',
  '2026-07-15',
  '2026-07-17',
];
const CAFE_DATES = ['2026-07-04', '2026-07-08', '2026-07-12'];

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
 * 11-receipt build set plus one existing account (so the Paying Account step
 * shows the pick-or-create choice the help page describes).
 *
 * The user is marked premium through the same fixture seam the seed script
 * uses, purely so the 11 seeding round trips are not scan-capped; the
 * captured surfaces are identical either way (the free-tier allowance is
 * monetization policy, not part of this journey).
 */
export async function stageReadyReceiptsFirstBudget(
  context: BrowserContext,
): Promise<ReceiptsFirstFixture> {
  const { page, budgetId, email, password, firebaseUid } =
    await createReceiptsFirstBudget(context);

  await markUserPremiumByFirebaseUid(firebaseUid);
  const client = await createApiClient(email, password);

  for (const date of WALMART_DATES) {
    await seedDatedReceipt(client, budgetId, WALMART_FIXTURE, date);
  }
  for (const date of CAFE_DATES) {
    await seedDatedReceipt(client, budgetId, CAFE_FIXTURE, date);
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

/** Open the Receipts tab and wait for the journey card to read ready. */
export async function showReadyJourneyCard(
  page: Page,
  budgetId: string,
): Promise<void> {
  await page.goto(`/tracker/budget/${budgetId}/receipts`);
  const card = page.locator('[data-testid="journey-card"]:visible');
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("You're ready");
}

/** Open the Build from Receipts review from the ready journey card. */
export async function openBuildReview(page: Page): Promise<void> {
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
}
