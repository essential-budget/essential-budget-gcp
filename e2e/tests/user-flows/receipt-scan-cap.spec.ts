/**
 * Receipt scan-cap (Plan 2 decision 10: scanning is FREE up to a monthly cap,
 * and the conversion paywall moves onto that cap; owner 2026-08-07: the first
 * month after sign-up gets a boosted allowance, later months the standard
 * monthly cap).
 *
 * The stranger is a free user whose budget is seeded with 10 historical
 * (non-consuming) receipts. This spec pins the freemium scan contract:
 * existing receipts stay visible, the free user CAN scan (the FAB and the
 * allowance line are shown, not a premium note), a fresh signup sees the
 * first-month allowance, an aged signup drops to the monthly cap, the backend
 * 429s the scan past the cap, and once the cap is hit the scan FAB opens the
 * upgrade paywall instead of the capture sheet.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { STRANGER_BUDGET_ID, STRANGER_USER } from '../../fixtures/test-users';
import { ageUserSignupByEmail } from '../../utils/test-db';
import {
  RECEIPT_QUOTA_FREE_MONTHLY,
  RECEIPT_QUOTA_FREE_FIRST_MONTH,
} from '@my-eb-app/shared';
import { createApiClient } from '../../utils/api-factory';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const imageBody = () => ({
  imageBase64: readFileSync(FIXTURE_IMAGE).toString('base64'),
  mimeType: 'image/jpeg',
});

// Serial: the cap is per-user-per-month and consumption is irreversible within
// the run, so these steps must run in order (first-month boost -> age the
// signup -> consume the monthly cap -> the at-cap paywall) against the one
// fresh-DB stranger budget.
test.describe.serial('Receipt scan cap (free tier)', () => {
  test('a fresh signup sees the first-month allowance, then ages onto the monthly cap', async ({
    strangerPage,
  }) => {
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);

    // Existing receipts remain visible.
    await expect(
      strangerPage.locator('[data-testid="receipt-row"]:visible'),
    ).toHaveCount(10, { timeout: 15000 });

    // The stranger was seeded moments ago, so this is their first month:
    // the allowance line shows the first-month boost, and the old "premium
    // feature" note is gone.
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText(
      `of ${RECEIPT_QUOTA_FREE_FIRST_MONTH} scans left this month`,
      { timeout: 10000 },
    );
    await expect(
      strangerPage.locator('[data-testid="scan-premium-note"]'),
    ).toHaveCount(0);

    // Free users get the scan FAB (scanning is no longer premium-only).
    await expect(
      strangerPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible();

    // Age the signup past the first anniversary window; the allowance drops
    // to the standard monthly cap.
    await ageUserSignupByEmail(STRANGER_USER.EMAIL, 45);
    await strangerPage.reload();
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText(`of ${RECEIPT_QUOTA_FREE_MONTHLY} scans left this month`, {
      timeout: 10000,
    });
  });

  test('the backend allows the monthly cap of scans, then 429s the next', async () => {
    const client = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );

    // Every scan up to the monthly cap succeeds (decision 10).
    for (let i = 0; i < RECEIPT_QUOTA_FREE_MONTHLY; i++) {
      const ok = await client.api.post(
        `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
        { data: imageBody() },
      );
      expect(ok.status()).toBe(201);
    }

    // The next scan hits the monthly cap.
    const capped = await client.api.post(
      `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
      { data: imageBody() },
    );
    expect(capped.status()).toBe(429);
    const body = await capped.json();
    expect(body.error).toBe('Monthly scan limit reached');
    expect(body.quota.isPremium).toBe(false);
    expect(body.quota.limit).toBe(RECEIPT_QUOTA_FREE_MONTHLY);

    await client.dispose();
  });

  test('at the cap, the scan FAB surfaces the upgrade message and paywall', async ({
    strangerPage,
  }) => {
    // The previous test consumed the stranger's whole monthly allowance, so
    // on reload it reads 0 and the FAB converts instead of capturing.
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText(
      `0 of ${RECEIPT_QUOTA_FREE_MONTHLY} scans left this month`,
      { timeout: 15000 },
    );

    // At the cap the scan button shows the conversion message; its Upgrade
    // action opens the paywall.
    await strangerPage.locator('[data-testid="scan-fab"]:visible').click();
    await expect(
      strangerPage.getByText(
        new RegExp(
          `used all ${RECEIPT_QUOTA_FREE_MONTHLY} free scans this month`,
        ),
      ),
    ).toBeVisible({ timeout: 10000 });
    await strangerPage.getByRole('button', { name: 'Upgrade' }).click();
    await expect(strangerPage.getByText('Upgrade to Premium')).toBeVisible({
      timeout: 10000,
    });
  });
});
