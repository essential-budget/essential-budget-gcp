/**
 * Receipt scan-cap (v2 pricing D1/D3): the free allowance is a LIFETIME
 * grant of RECEIPT_QUOTA_FREE_LIFETIME scans at sign-up - nothing refreshes
 * monthly and there is no first-month boost. A separate lifetime attempt cap
 * backstops failed parses (covered at the ledger level by the backend
 * integration suite; this spec pins the scan-cap contract end to end).
 *
 * The stranger is a free user whose budget is seeded with 10 historical
 * (non-consuming) receipts. This spec pins the freemium scan contract:
 * existing receipts stay visible, the free user CAN scan (the FAB and the
 * allowance line are shown, not a premium note), the allowance reads as a
 * lifetime count (no monthly wording), the backend 429s the scan past the
 * lifetime cap, and once the cap is hit the scan FAB opens the upgrade
 * paywall instead of the capture sheet.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { STRANGER_BUDGET_ID, STRANGER_USER } from '../../fixtures/test-users';
import {
  RECEIPT_QUOTA_FREE_LIFETIME,
  RECEIPT_SCAN_CAP_MESSAGE,
} from '@my-eb-app/shared';
import { createApiClient } from '../../utils/api-factory';

const FIXTURE_IMAGE = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const imageBody = () => ({
  imageBase64: readFileSync(FIXTURE_IMAGE).toString('base64'),
  mimeType: 'image/jpeg',
});

// Serial: the lifetime allowance is irreversible within the run, so these
// steps must run in order (full allowance visible -> consume it over the API
// -> the at-cap paywall) against the one fresh-DB stranger budget.
test.describe.serial('Receipt scan cap (free tier)', () => {
  test('a free user sees their receipts, the lifetime allowance line, and the scan FAB', async ({
    strangerPage,
  }) => {
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);

    // Existing receipts remain visible.
    await expect(
      strangerPage.locator('[data-testid="receipt-row"]:visible'),
    ).toHaveCount(10, { timeout: 15000 });

    // The stranger is freshly seeded, so the full lifetime grant is intact:
    // a plain lifetime count with NO monthly wording (D1: never refreshed),
    // and the old "premium feature" note is gone.
    const quotaLine = strangerPage.locator(
      '[data-testid="scan-quota-line"]:visible',
    );
    await expect(quotaLine).toContainText(
      `${RECEIPT_QUOTA_FREE_LIFETIME} of ${RECEIPT_QUOTA_FREE_LIFETIME} scans left`,
      { timeout: 10000 },
    );
    await expect(quotaLine).not.toContainText('this month');
    await expect(
      strangerPage.locator('[data-testid="scan-premium-note"]'),
    ).toHaveCount(0);

    // Free users get the scan FAB (scanning is not premium-only).
    await expect(
      strangerPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible();
  });

  test('the backend allows the lifetime grant of scans, then 429s the next', async () => {
    const client = await createApiClient(
      STRANGER_USER.EMAIL,
      STRANGER_USER.PASSWORD,
    );

    // Every scan up to the lifetime cap succeeds (D1).
    for (let i = 0; i < RECEIPT_QUOTA_FREE_LIFETIME; i++) {
      const ok = await client.api.post(
        `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
        { data: imageBody() },
      );
      expect(ok.status()).toBe(201);
    }

    // The next scan hits the lifetime cap - there is no next month to wait
    // for, so this 429 is the durable conversion surface.
    const capped = await client.api.post(
      `/api/budgets/${STRANGER_BUDGET_ID}/receipts`,
      { data: imageBody() },
    );
    expect(capped.status()).toBe(429);
    const body = await capped.json();
    expect(body.error).toBe(RECEIPT_SCAN_CAP_MESSAGE);
    expect(body.quota.isPremium).toBe(false);
    expect(body.quota.limit).toBe(RECEIPT_QUOTA_FREE_LIFETIME);

    await client.dispose();
  });

  test('at the cap, the scan FAB surfaces the upgrade message and paywall', async ({
    strangerPage,
  }) => {
    // The previous test consumed the stranger's whole lifetime allowance, so
    // on reload it reads 0 and the FAB converts instead of capturing.
    await strangerPage.goto(`/tracker/budget/${STRANGER_BUDGET_ID}/receipts`);
    await expect(
      strangerPage.locator('[data-testid="scan-quota-line"]:visible'),
    ).toContainText(`0 of ${RECEIPT_QUOTA_FREE_LIFETIME} scans left`, {
      timeout: 15000,
    });

    // At the cap the scan button shows the conversion message (lifetime
    // wording, no "this month"); its Upgrade action opens the paywall.
    await strangerPage.locator('[data-testid="scan-fab"]:visible').click();
    await expect(
      strangerPage.getByText(
        new RegExp(`used all ${RECEIPT_QUOTA_FREE_LIFETIME} free scans\\.`),
      ),
    ).toBeVisible({ timeout: 10000 });
    await strangerPage.getByRole('button', { name: 'Upgrade' }).click();
    await expect(strangerPage.getByText('Upgrade to Premium')).toBeVisible({
      timeout: 10000,
    });
  });
});
