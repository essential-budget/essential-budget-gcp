/**
 * Purchased AI credits - the blocked-state purchase surface (v2 pricing D8).
 *
 * A PREMIUM member whose unified monthly AI credit allowance is exhausted is
 * blocked from scanning (the free tier's count caps bite first, so this is a
 * premium-only state). This spec pins the purchase surface that hangs off
 * that blocked state, end to end against the real stack:
 *
 *  - the Receipts toolbar shows the "Out of AI credits" notice, the Scan
 *    button is disabled, and the "Add 500 AI Credits" button appears beside
 *    the notice;
 *  - tapping it opens the purchase modal with the single one-time pack
 *    ($6.99, 500 credits, price id from PADDLE_AI_CREDITS_PRICE_ID) and the
 *    rollover explanation.
 *
 * The actual Paddle checkout is a third-party overlay and is not driven in
 * e2e; the purchase pipeline itself (webhook grant, idempotency, draw order,
 * refunds) is proven in apps/backend/integration-tests/ai-credit-purchase.
 *
 * A FRESH user is used (not the long-lived premium fixture user): exhausting
 * the fixture user's credits would poison every parallel spec that scans.
 */

import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import {
  markUserPremiumByFirebaseUid,
  exhaustAiCreditsByFirebaseUid,
} from '../../utils/test-db';
import { createApiClient, createBudget } from '../../utils/api-factory';

test.describe('AI credits blocked state (premium)', () => {
  test('an out-of-credits premium member sees the notice and the Add 500 AI Credits purchase surface', async ({
    browser,
  }) => {
    const user = await signUpFreshUser('ai-credits-blocked', 'Blocked User');

    // First authenticated API call creates the PostgreSQL user, then the
    // premium + exhausted-allowance fixture seams apply. A budget created
    // via the API also completes the zero-budget welcome condition, so the
    // Receipts page renders directly.
    const client = await createApiClient(user.email, user.password);
    const context = await browser.newContext();
    try {
      const budget = await createBudget(client, 'Blocked Credits Budget');
      await markUserPremiumByFirebaseUid(user.firebaseUid);
      await exhaustAiCreditsByFirebaseUid(user.firebaseUid);

      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();
      await page.goto(`/tracker/budget/${budget.id}/receipts`);

      // The blocked notice replaces the (premium-empty) allowance line.
      await expect(
        page.locator('[data-testid="scan-quota-line"]:visible'),
      ).toContainText('Out of AI credits', { timeout: 30_000 });

      // Scanning is hard-disabled for premium (no paywall to convert to).
      await expect(
        page.locator('[data-testid="scan-fab"]:visible'),
      ).toBeDisabled();

      // The purchase surface appears when the user is blocked (D8)...
      const addButton = page
        .locator('[data-testid="add-ai-credits-button"]:visible')
        .first();
      await expect(addButton).toBeVisible();
      await expect(addButton).toContainText('Add 500 AI Credits');

      // ...and opens the one-pack purchase modal with the $6.99 offer and
      // the rollover explanation (price id served by /api/credits/prices).
      await addButton.click();
      const offer = page.locator('[data-testid="ai-pack-offer"]');
      await expect(offer).toBeVisible({ timeout: 15_000 });
      await expect(offer).toContainText('500 AI Credits');
      await expect(offer).toContainText('$6.99');
      await expect(
        page.getByText(/only after your monthly credits run out/),
      ).toBeVisible();
      await expect(
        page.locator('[data-testid="ai-pack-purchase"]'),
      ).toBeEnabled();
    } finally {
      await client.dispose();
      await context.close();
    }
  });
});
