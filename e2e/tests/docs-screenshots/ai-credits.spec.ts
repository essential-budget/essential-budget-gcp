/**
 * AI credits documentation screenshots (v2 pricing D8). Captures the
 * subscription.md "Adding extra credits" placeholder: the Add 500 AI Credits
 * purchase dialog, opened from the Billing page's credits bar.
 *
 * A FRESH premium user with an exhausted monthly allowance is used (the
 * purchase surface only renders when the user is blocked), mirroring
 * user-flows/ai-credits-blocked.spec.ts. The long-lived docs fixture user is
 * never touched: exhausting its credits would poison every other capture
 * that scans.
 */

import type { BrowserContext } from '@playwright/test';
import { test, expect, setupAuthentication } from '../../fixtures/auth.fixture';
import { signUpFreshUser } from '../../utils/fresh-user';
import {
  markUserPremiumByFirebaseUid,
  exhaustAiCreditsByFirebaseUid,
} from '../../utils/test-db';
import { createApiClient, createBudget } from '../../utils/api-factory';
import { captureDocShot } from '../../utils/screenshots';
import { waitForAppReady } from '../../utils/test-helpers';

test.describe('AI credits documentation screenshots', () => {
  test('captures the Add 500 AI Credits purchase dialog', async ({
    browser,
  }) => {
    const user = await signUpFreshUser('docs-ai-credits', 'Docs Riley');
    let context: BrowserContext | null = null;
    try {
      // First authenticated API call creates the PostgreSQL user; a budget
      // completes the zero-budget welcome condition so pages render directly.
      const client = await createApiClient(user.email, user.password);
      await createBudget(client, 'Docs Credits Budget');
      await markUserPremiumByFirebaseUid(user.firebaseUid);
      await exhaustAiCreditsByFirebaseUid(user.firebaseUid);

      context = await browser.newContext();
      await setupAuthentication(
        context,
        user.email,
        user.password,
        user.displayName,
      );
      const page = await context.newPage();
      await page.goto('/user/billing');
      await waitForAppReady(page);

      // Blocked state: the purchase surface renders beside the credits bar.
      const addButton = page
        .locator('[data-testid="add-ai-credits-button"]:visible')
        .first();
      await expect(addButton).toBeVisible({ timeout: 30_000 });
      await addButton.click();

      // Settled-state contract: the one-time pack with its price and the
      // rollover explanation, above Purchase + the Paddle line.
      const modal = page.locator('ion-modal.show-modal').last();
      const offer = modal.locator('[data-testid="ai-pack-offer"]');
      await expect(offer).toBeVisible({ timeout: 15_000 });
      await expect(offer).toContainText('500 AI Credits');
      await expect(offer).toContainText('one-time');
      await expect(
        modal.getByRole('button', { name: 'Purchase' }),
      ).toBeVisible();
      await expect(modal.getByText('Secure payment by Paddle')).toBeVisible();
      await captureDocShot(page, modal, 'subscription-ai-credits-pack');
    } finally {
      await context?.close();
    }
  });
});
