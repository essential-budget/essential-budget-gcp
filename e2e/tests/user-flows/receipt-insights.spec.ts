/**
 * Receipt Insights dashboard e2e (Plan 2, Phase 2.0b; re-gated Phase A /
 * decision 10: personal analytics are FREE for everyone).
 *
 * The Insights report is reached from the Reports tab's report menu and reads
 * the insight engine over seeded line items (no AI). This spec pins:
 *   - the owner sees a "ready" hero plus real cards, and a card row drills into
 *     the product detail modal (the same path every tier now takes);
 *   - a free user gets the un-gated dashboard (NO locked previews, NO paywall)
 *     and the two-mode toggle into the Shared Receipts (community) opt-in;
 *   - the product-detail endpoint is no longer premium-gated.
 *
 * Seed data: INSIGHTS_BUDGET_ID is pre-seeded with Milk + Eggs purchases across
 * three months and two stores (see scripts/database/e2e/seed-e2e-data.ts). The
 * "free user sees populated cards" path is covered by the insights integration
 * + unit tests; the stranger's budget has no line items here, so the free test
 * asserts the de-gating and the new two-mode UI rather than card contents.
 */

import { test, expect } from '../../fixtures/auth.fixture';
import {
  INSIGHTS_BUDGET_ID,
  RECAP_BUDGET_ID,
  STRANGER_BUDGET_ID,
  STRANGER_USER,
  TEST_USER,
} from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';

const insightsRoute = (budgetId: string) =>
  `/tracker/budget/${budgetId}/reports/charts/insights`;
const chartRoute = (budgetId: string, chartName: string) =>
  `/tracker/budget/${budgetId}/reports/charts/${chartName}`;

test.describe('Receipt insights dashboard', () => {
  test('premium owner sees ready cards and drills into product detail', async ({
    authedPage,
  }) => {
    await authedPage.goto(insightsRoute(INSIGHTS_BUDGET_ID));

    // Hero renders with a real (ready) number from the seeded repeat purchases.
    await expect(
      authedPage.locator('[data-testid="insight-hero-number"]:visible'),
    ).toBeVisible({ timeout: 20000 });

    // Premium cards are real, not locked.
    await expect(
      authedPage.locator('[data-testid="insight-pricewatch"]:visible'),
    ).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="insight-topproducts"]:visible'),
    ).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="insight-locked-pricewatch"]'),
    ).toHaveCount(0);

    // Drill-through: a Price Watch row opens the product detail modal.
    await authedPage
      .locator('[data-testid="pricewatch-row-milk"]:visible')
      .first()
      .click();
    await expect(
      authedPage.locator('[data-testid="insight-product-detail"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    // The loaded detail shows the per-store breakdown.
    await expect(authedPage.getByText('Your stores')).toBeVisible({
      timeout: 10000,
    });

    // Drill one level deeper: a purchase dot reveals "View receipt", which
    // opens the underlying receipt detail (here, an imageless seeded receipt,
    // so the image placeholder confirms the receipt modal opened).
    await authedPage.locator('.insight-chart__dot').first().click();
    await authedPage
      .locator('[data-testid="detail-view-receipt"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="image-placeholder"]:visible'),
    ).toBeVisible({ timeout: 10000 });
  });

  test('free user gets the un-gated dashboard and a community opt-in chart', async ({
    strangerPage,
  }) => {
    await strangerPage.goto(insightsRoute(STRANGER_BUDGET_ID));

    // The dashboard renders for free users with NO locked previews and NO
    // paywall CTA - personal analytics are free now (decision 10).
    await expect(
      strangerPage.locator('[data-testid="receipt-insights"]:visible'),
    ).toBeVisible({ timeout: 20000 });
    await expect(
      strangerPage.locator('[data-testid="insight-locked-pricewatch"]'),
    ).toHaveCount(0);
    await expect(
      strangerPage.locator('[data-testid="insight-unlock-pricewatch"]'),
    ).toHaveCount(0);

    // A community chart (its own report under Receipts now) shows the opt-in
    // gate for a non-sharing viewer, never fabricated comparison numbers.
    await strangerPage.goto(
      chartRoute(STRANGER_BUDGET_ID, 'community-savings'),
    );
    await expect(
      strangerPage.locator('[data-testid="community-gate-optin"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    // Configuration (the share toggle) lives in Settings now; the opt-in state
    // only links there.
    await expect(
      strangerPage.locator('[data-testid="shared-settings-link"]:visible'),
    ).toBeVisible();
  });

  test('premium owner opens the Month and Year in Receipts recap decks', async ({
    authedPage,
  }) => {
    // The recap budget is seeded relative to now so both decks are "ready".
    await authedPage.goto(insightsRoute(RECAP_BUDGET_ID));

    // The Recaps launcher card is on the dashboard for everyone.
    await expect(
      authedPage.locator('[data-testid="recap-open-month"]:visible'),
    ).toBeVisible({ timeout: 20000 });

    // Open the Month in Receipts deck: counters render and a premium viewer
    // gets the Share action (not a locked Unlock CTA).
    await authedPage
      .locator('[data-testid="recap-open-month"]:visible')
      .click();
    await expect(
      authedPage.locator('[data-testid="recap-slide-cover"]:visible'),
    ).toBeVisible({ timeout: 10000 });
    await expect(
      authedPage.locator('[data-testid="recap-slide-counters"]:visible'),
    ).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="recap-share"]:visible'),
    ).toBeVisible();
    await expect(
      authedPage.locator('[data-testid="recap-unlock"]'),
    ).toHaveCount(0);

    // Close, then open the Year in Receipts deck from the same card.
    await authedPage.keyboard.press('Escape');
    await expect(
      authedPage.locator('[data-testid="recap-slide-cover"]'),
    ).toHaveCount(0);
    await authedPage.locator('[data-testid="recap-open-year"]:visible').click();
    await expect(
      authedPage.locator('[data-testid="recap-slide-cover"]:visible'),
    ).toBeVisible({ timeout: 10000 });
  });

  test('the product detail endpoint is free (no longer premium-gated)', async () => {
    // A free user is NO LONGER refused (decision 10). With no eligible line
    // items on their budget, the product has no data, so it is a 404 - never
    // the old 403 premium gate.
    const free = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );
    const res = await free.api.get(
      `/api/budgets/${STRANGER_BUDGET_ID}/receipts/insights/products/milk`,
    );
    expect(res.status()).not.toBe(403);
    expect(res.status()).toBe(404);
    await free.dispose();

    // A premium user gets a 404 for a product with no eligible purchases.
    const premium = await createApiClient(TEST_USER.EMAIL, TEST_USER.PASSWORD);
    const missing = await premium.api.get(
      `/api/budgets/${INSIGHTS_BUDGET_ID}/receipts/insights/products/zzz-not-a-product`,
    );
    expect(missing.status()).toBe(404);
    await premium.dispose();
  });
});
