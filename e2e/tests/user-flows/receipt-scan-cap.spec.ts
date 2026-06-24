/**
 * Receipt scan-cap (Plan 2 decision 10: scanning is FREE up to a monthly cap,
 * and the conversion paywall moves onto that cap).
 *
 * The stranger is a free user whose budget is seeded with 10 historical
 * (non-consuming) receipts. This spec pins the freemium scan contract:
 * existing receipts stay visible, the free user CAN scan (the FAB and the
 * allowance line are shown, not a premium note), the backend allows the first
 * 5 scans this month and 429s the 6th, and once the cap is hit the scan FAB
 * opens the upgrade paywall instead of the capture sheet.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { STRANGER_BUDGET_ID, STRANGER_USER } from '../../fixtures/test-users';
import { createApiClient } from '../../utils/api-factory';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const imageBody = () => ({
  imageBase64: readFileSync(FIXTURE_IMAGE).toString('base64'),
  mimeType: 'image/jpeg',
});

// Serial: the cap is per-user-per-month and consumption is irreversible within
// the run, so these steps must run in order (initial state -> consume 5 -> the
// at-cap paywall) against the one fresh-DB stranger budget.
test.describe.serial('Receipt scan cap (free tier)', () => {
  test('free user sees their receipts, can scan, and the allowance reads of 5', async ({
    strangerPage,
  }) => {
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);

    // Existing receipts remain visible.
    await expect(
      strangerPage.locator('[data-testid="receipt-row"]:visible'),
    ).toHaveCount(10, { timeout: 15000 });

    // The allowance line is shown to free users now (monthly cap of 5), and
    // the old "premium feature" note is gone.
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText('of 5 scans left this month', { timeout: 10000 });
    await expect(
      strangerPage.locator('[data-testid="scan-premium-note"]'),
    ).toHaveCount(0);

    // Free users get the scan FAB (scanning is no longer premium-only).
    await expect(
      strangerPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible();
  });

  test('the backend allows 5 scans this month, then 429s the 6th', async () => {
    const client = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );

    // The first five scans this month succeed (free 5/month - decision 10).
    for (let i = 0; i < 5; i++) {
      const ok = await client.api.post(
        `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
        { data: imageBody() },
      );
      expect(ok.status()).toBe(201);
    }

    // The sixth hits the monthly cap.
    const capped = await client.api.post(
      `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
      { data: imageBody() },
    );
    expect(capped.status()).toBe(429);
    const body = await capped.json();
    expect(body.error).toBe('Monthly scan limit reached');
    expect(body.quota.isPremium).toBe(false);
    expect(body.quota.limit).toBe(5);

    await client.dispose();
  });

  test('at the cap, the scan FAB surfaces the upgrade message and paywall', async ({
    strangerPage,
  }) => {
    // The previous test consumed all 5 of the stranger's monthly scans, so on
    // reload the allowance reads 0 and the FAB converts instead of capturing.
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText('0 of 5 scans left this month', { timeout: 15000 });

    // At the cap the scan button shows the conversion message; its Upgrade
    // action opens the paywall.
    await strangerPage.locator('[data-testid="scan-fab"]:visible').click();
    await expect(
      strangerPage.getByText(/used all 5 free scans this month/),
    ).toBeVisible({ timeout: 10000 });
    await strangerPage.getByRole('button', { name: 'Upgrade' }).click();
    await expect(strangerPage.getByText('Upgrade to Premium')).toBeVisible({
      timeout: 10000,
    });
  });
});
