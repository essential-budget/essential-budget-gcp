/**
 * Community prices ("Shared Receipts") e2e (Plan 2.5): the full
 * contribution -> rollup -> query pipeline, wired through the real cron jobs and
 * HTTP, on a seeded multi-contributor fixture.
 *
 * The fixture (scripts/database/e2e/seed-e2e-data.ts) seeds 21 distinct
 * contributors of `commmilk` in one Boise area (>= the k-threshold of 20) and
 * only 5 of `commtruffle` (below it), all sharing. This spec:
 *   - runs the contribution + rollup cron jobs (privileged, cron-authed),
 *   - asserts `commmilk` PUBLISHES (k passed) and `commtruffle` stays SUPPRESSED
 *     (k below 20), proving k-anonymity end-to-end,
 *   - asserts the geo-fallback query returns a labeled cell,
 *   - asserts the UI shows the "you vs your area" comparison for the dense
 *     budget and the suppressed "build your area" message (with a percentage,
 *     never a count) for an empty budget.
 *
 * Cron jobs need the CRON_AUTH_TOKEN the playwright config injects into the
 * backend; this spec sends the matching header.
 */

import { request } from '@playwright/test';
import { test, expect } from '../../fixtures/auth.fixture';
import {
  COMMUNITY_BUDGET_ID,
  COMMUNITY_EMPTY_BUDGET_ID,
  TEST_USER,
} from '../../fixtures/test-users';
import { E2E_CRON_AUTH_TOKEN } from '../../fixtures/test-env';
import { createApiClient } from '../../utils/api-factory';

const BACKEND_URL = 'http://localhost:3000';
/** A specific report under the Receipts group (Plan 2.5 correction: the
 * community charts are top-level reports, not an Insights segment). */
const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

/** Run the community pipeline jobs (idempotent: rollup upserts, contribution
 * refreshes), so the seeded facts are staged then published. */
async function runCommunityPipeline(): Promise<void> {
  const cron = await request.newContext({
    baseURL: BACKEND_URL,
    extraHTTPHeaders: { 'X-Cron-Auth': E2E_CRON_AUTH_TOKEN },
  });
  const contrib = await cron.post('/cron/receipt-price-contribution');
  expect(contrib.ok()).toBeTruthy();
  const rollup = await cron.post('/cron/receipt-price-rollup');
  expect(rollup.ok()).toBeTruthy();
  await cron.dispose();
}

test.describe.serial('Community prices pipeline', () => {
  test.beforeAll(async () => {
    await runCommunityPipeline();
  });

  test('publishes a k-passing product and suppresses a below-k product', async () => {
    const client = await createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD);

    // The viewer is eligible (sharing + a recent legit receipt), so the
    // dashboard returns pooled data.
    const dashRes = await client.api.get(
      `/api/budgets/${COMMUNITY_BUDGET_ID}/receipts/community`,
    );
    expect(dashRes.ok()).toBeTruthy();
    const dash = await dashRes.json();
    expect(dash.access.eligible).toBe(true);

    // commmilk had 21 distinct contributors -> a comparison with a geo label.
    const milk = dash.comparisons.find(
      (c: { prod: string }) => c.prod === 'commmilk',
    );
    expect(milk).toBeTruthy();
    expect(['N', 'S', 'C', 'P']).toContain(milk.level);
    expect(milk.communityMedian).toBeGreaterThan(0);

    // Per-product check: commmilk published, commtruffle suppressed (< 20).
    const milkCheck = await (
      await client.api.get(
        `/api/budgets/${COMMUNITY_BUDGET_ID}/receipts/community/price/commmilk`,
      )
    ).json();
    expect(milkCheck.eligible).toBe(true);
    expect(milkCheck.cell).not.toBeNull();

    const truffleCheck = await (
      await client.api.get(
        `/api/budgets/${COMMUNITY_BUDGET_ID}/receipts/community/price/commtruffle`,
      )
    ).json();
    expect(truffleCheck.eligible).toBe(true);
    // Below the k-threshold -> never published, so no cell is returned.
    expect(truffleCheck.cell).toBeNull();

    await client.dispose();
  });

  test('a community chart shows the eligible comparison for a dense budget', async ({
    authedPage,
  }) => {
    // The Savings Finder report draws its bubbles SVG + a legend row per
    // compared product for an eligible viewer with pooled data.
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-savings'));
    await expect(
      authedPage.locator('svg[aria-label="Where you overpay vs your area"]'),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authedPage.locator('[data-testid="savings-legend-commmilk"]:visible'),
    ).toBeVisible();
  });

  test('the over-time chart renders for a dense budget', async ({
    authedPage,
  }) => {
    await authedPage.goto(chartRoute(COMMUNITY_BUDGET_ID, 'community-trend'));
    await expect(
      authedPage.locator(
        'svg[aria-label="Your price vs your area over time"]',
      ),
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authedPage.locator('[data-testid="community-trend-legend"]:visible'),
    ).toBeVisible();
  });

  test('an empty budget shows the suppressed "build your area" message', async ({
    authedPage,
  }) => {
    await authedPage.goto(chartRoute(COMMUNITY_EMPTY_BUDGET_ID, 'community-savings'));
    await expect(
      authedPage.locator('[data-testid="community-gate-buildarea"]:visible'),
    ).toBeVisible({ timeout: 15000 });
    // This empty budget's area is already active (dense), so the gap is how many
    // neighbors share THESE products, not the area density: comparisons appear
    // when more neighbors share, never by the same user re-scanning. The copy
    // recruits and never shows a raw "N of 20" count (decision 6).
    const message = await authedPage
      .locator('[data-testid="buildarea-products"]:visible')
      .textContent();
    expect(message).toMatch(/neighbor/i);
    expect(message).not.toMatch(/keep scanning/i);
    expect(message).not.toMatch(/\bof\s+20\b/);
  });
});
