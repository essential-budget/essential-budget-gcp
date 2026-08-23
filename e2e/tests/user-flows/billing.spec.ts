/**
 * Billing page E2E (3 tests)
 *
 * WHY THIS SPEC EXISTS. The 2026-08-21 UI audit's highest-severity finding
 * (P0-9) was on this page: the Plaid cancellation warning painted
 * `--ion-color-warning-tint` under `--ion-color-warning-shade` text, measured
 * 1.36:1 in BOTH palettes. It shipped that way because no e2e spec covered
 * `/user/billing` at all, so the page appeared in no capture set and no
 * assertion.
 *
 * WHY THE WARNING NEEDS MOCKING TO APPEAR. Its render condition is
 * `isPremium && status?.manualPremiumOverride !== true && hasConnectedAccounts`
 * (SubscriptionManagement.tsx:307-309). The e2e seed makes the primary user
 * premium via `manual_premium_override = true`
 * (seed-e2e-data.ts:245), which the middle clause EXCLUDES - so the seeded
 * user can never see this warning. Both dependencies are therefore stubbed at
 * the network boundary: a real (non-override) premium status, and one
 * connected bank. That is the same `route.fulfill` pattern budgets.spec.ts:157
 * already uses.
 *
 * The contrast assertion is computed from the RENDERED pixels' computed style,
 * not from the source, so it fails on any future edit that reintroduces a fill
 * whatever property name it arrives under.
 */

import { test, expect, type Page } from '../../fixtures/auth.fixture';
import { waitForAppReady } from '../../utils/test-helpers';
// The same WCAG maths the theme contract enforces with; it accepts the
// `rgb(...)` strings computed styles return.
import { getContrastRatio } from '@my-eb-app/shared';

/**
 * Put the page in the one state that renders the cancellation warning:
 * premium WITHOUT the manual override, and at least one connected bank.
 */
async function stubPremiumWithConnectedBank(page: Page): Promise<void> {
  // Subscription state reaches the UI from TWO places - /api/users/bootstrap
  // hydrates it at startup and /api/subscription/status refreshes it - and
  // which one wins is a race. Stubbing only the status endpoint passed when
  // this spec ran alone and FAILED inside the full suite, where bootstrap got
  // there first and the warning never rendered. Both are stubbed.
  //
  // Bootstrap's payload carries budgets, credits and more, so its real
  // response is fetched and PATCHED rather than fabricated: inventing the
  // shape would drift from the route the moment it changes.
  await page.route('**/api/users/bootstrap', async (route) => {
    const response = await route.fetch();
    const json = await response.json();
    if (json?.subscription) {
      json.subscription.isPremium = true;
      json.subscription.subscriptionStatus = 'active';
      // The clause that hides the warning for the seeded user.
      json.subscription.manualPremiumOverride = false;
    }
    await route.fulfill({ response, json });
  });

  await page.route('**/api/subscription/status', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        isPremium: true,
        subscriptionStatus: 'active',
        manualPremiumOverride: false,
      }),
    });
  });

  await page.route('**/api/plaid/accounts', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        items: [
          {
            itemId: 'e2e-item-1',
            institutionName: 'E2E Test Bank',
            accounts: [
              {
                plaidAccountId: 'e2e-acct-1',
                name: 'E2E Checking',
                mask: '0000',
              },
            ],
          },
        ],
      }),
    });
  });
}

test.describe('Billing page', () => {
  test('renders the billing page', async ({ authedPage }) => {
    await authedPage.goto('/user/billing');
    await waitForAppReady(authedPage);
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({
      timeout: 15000,
    });
  });

  test('the Plaid cancellation warning is readable, not amber on amber', async ({
    authedPage,
  }) => {
    await stubPremiumWithConnectedBank(authedPage);
    await authedPage.goto('/user/billing');
    await waitForAppReady(authedPage);

    const warning = authedPage
      .getByText(/Cancelling your subscription will disconnect/i)
      .first();
    await expect(warning).toBeVisible({ timeout: 15000 });

    // The alert container is the element that used to carry the fill.
    const measured = await warning.evaluate((el) => {
      const box = el.closest('div') as HTMLElement;
      const s = getComputedStyle(box);
      // Walk up for the first non-transparent painted background, which is
      // what the text is actually read against.
      let bg = s.backgroundColor;
      let p: HTMLElement | null = box;
      while (p && (bg === 'rgba(0, 0, 0, 0)' || bg === 'transparent')) {
        p = p.parentElement;
        bg = p ? getComputedStyle(p).backgroundColor : 'rgb(255, 255, 255)';
      }
      return {
        color: getComputedStyle(box).color,
        ownBackground: s.backgroundColor,
        readAgainst: bg || 'rgb(255, 255, 255)',
      };
    });

    // The defect was a PAIRING: a warning-family fill under warning-family
    // text, which no palette change could ever separate. The alert must carry
    // no fill of its own.
    expect(['rgba(0, 0, 0, 0)', 'transparent']).toContain(
      measured.ownBackground,
    );

    // And the text must clear AA against whatever it is actually read on.
    expect(
      getContrastRatio(measured.color, measured.readAgainst),
    ).toBeGreaterThanOrEqual(4.5);

    // Bring it into frame before the auto-capture fires. Without this the
    // screenshot is the top of the billing page and the warning - the whole
    // reason this spec exists - sits below the fold, so the capture set
    // proves nothing to a human reviewing it.
    await warning.scrollIntoViewIfNeeded();
  });

  test('the warning is absent for a user with no connected bank', async ({
    authedPage,
  }) => {
    // Guards the stub itself: if the warning rendered unconditionally, the
    // test above would pass while asserting nothing about its trigger.
    //
    // Bootstrap is patched here too. Without it this test would pass for the
    // WRONG reason - the seeded user's manualPremiumOverride would hide the
    // warning regardless of whether any bank is connected, so the assertion
    // would prove nothing about hasConnectedAccounts.
    await stubPremiumWithConnectedBank(authedPage);
    await authedPage.unroute('**/api/plaid/accounts');
    await authedPage.route('**/api/plaid/accounts', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ items: [] }),
      });
    });

    await authedPage.goto('/user/billing');
    await waitForAppReady(authedPage);
    await expect(
      authedPage.locator('ion-content[role="main"]').first(),
    ).toBeVisible({
      timeout: 15000,
    });
    await expect(
      authedPage.getByText(/Cancelling your subscription will disconnect/i),
    ).toHaveCount(0);
  });
});
