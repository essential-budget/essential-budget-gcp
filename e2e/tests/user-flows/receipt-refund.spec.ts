/**
 * Refund auto-detect + one-tap link (receipt plan 5, Phase 2, e2e).
 *
 * The stubbed parse only ever yields the Walmart fixture, so this spec builds
 * the two receipts it needs through the real API (upload -> parse -> correct
 * the parsed fields + lines), in a throwaway budget for isolation:
 *  - a deductible PURCHASE ($100, 2026-02-01), and
 *  - a refund-shaped CREDIT ($30, 2026-03-01, all lines credits) at the same
 *    merchant, left unlinked.
 *
 * Then it asserts the Phase 2 loop end to end: the report surfaces the
 * unlinked refund, the receipt-review screen proposes the matching purchase,
 * one tap links it (R5: the user confirms), and the report's surface clears.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import {
  createApiClient,
  createBudget,
  type ApiClient,
} from '../../utils/api-factory';

const FIXTURE_A = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const FIXTURE_B = resolve(__dirname, '../../fixtures/receipt-sample-2.jpg');

const b64 = (path: string): string => readFileSync(path).toString('base64');

/** Upload a receipt and wait for the deterministic stub parse to finish. */
async function uploadAndParse(
  client: ApiClient,
  budgetId: string,
  fixturePath: string,
): Promise<string> {
  const res = await client.api.post(`/api/budgets/${budgetId}/receipts`, {
    data: {
      imageBase64: b64(fixturePath),
      mimeType: 'image/jpeg',
      src: 'file',
    },
  });
  if (!res.ok())
    throw new Error(`upload failed (${res.status()}): ${await res.text()}`);
  const id = (await res.json()).receipt.id as string;
  await expect
    .poll(
      async () => {
        const r = await client.api.get(
          `/api/budgets/${budgetId}/receipts/${id}`,
        );
        return (await r.json()).receipt?.pst;
      },
      { timeout: 20000, intervals: [400] },
    )
    .toBe('C');
  return id;
}

async function correct(
  client: ApiClient,
  budgetId: string,
  id: string,
  fields: Record<string, unknown>,
  lines: Array<Record<string, unknown>>,
): Promise<void> {
  const f = await client.api.patch(`/api/budgets/${budgetId}/receipts/${id}`, {
    data: fields,
  });
  if (!f.ok())
    throw new Error(`patch failed (${f.status()}): ${await f.text()}`);
  const l = await client.api.put(
    `/api/budgets/${budgetId}/receipts/${id}/lines`,
    { data: { lines } },
  );
  if (!l.ok())
    throw new Error(`lines failed (${l.status()}): ${await l.text()}`);
}

async function taxReport(
  client: ApiClient,
  budgetId: string,
): Promise<{
  unlinkedRefundCount: number;
  unlinkedRefunds: Array<{ refundId: string }>;
}> {
  const r = await client.api.get(
    `/api/budgets/${budgetId}/receipts/tax-report?year=2026`,
  );
  if (!r.ok())
    throw new Error(`tax-report failed (${r.status()}): ${await r.text()}`);
  return (await r.json()).report;
}

test.describe('Receipt refund auto-detect (Plan 5 Phase 2)', () => {
  test('surfaces an unlinked refund, proposes the purchase, links on one tap', async ({
    authedPage,
  }) => {
    const client = await createApiClient();
    try {
      const tag = `RefundE2E ${Date.now()}`;
      const { id: budgetId } = await createBudget(client, tag);

      // Deductible purchase, then a same-merchant all-credit refund left
      // unlinked. merchant_normalized is recomputed by the PATCH from `mer`.
      const purchaseId = await uploadAndParse(client, budgetId, FIXTURE_A);
      await correct(
        client,
        budgetId,
        purchaseId,
        { mer: tag, dt: '2026-02-01', sub: 10000, tot: 10000 },
        [
          {
            line: 1,
            raw: 'Standing desk',
            nm: 'Standing desk',
            tot: 10000,
            ded: true,
          },
        ],
      );

      const refundId = await uploadAndParse(client, budgetId, FIXTURE_B);
      await correct(
        client,
        budgetId,
        refundId,
        { mer: tag, dt: '2026-03-01', tot: 3000 },
        [
          {
            line: 1,
            raw: 'Return credit',
            nm: 'Return credit',
            tot: 3000,
            disc: true,
          },
        ],
      );

      // The deterministic matcher proposes refund -> purchase...
      const suggestion = await client.api.get(
        `/api/budgets/${budgetId}/receipts/${refundId}/refund-suggestion`,
      );
      expect((await suggestion.json()).suggestion?.originalId).toBe(purchaseId);

      // ...and the year-end report surfaces it as not accounted for (R7).
      const before = await taxReport(client, budgetId);
      expect(before.unlinkedRefundCount).toBe(1);
      expect(before.unlinkedRefunds[0]?.refundId).toBe(refundId);

      // --- The one-tap UI: open the refund (newest, sorts first), confirm. ---
      await authedPage.goto(`/tracker/budget/${budgetId}/receipts`);
      const rows = authedPage.locator('[data-testid="receipt-row"]:visible');
      await expect(rows).toHaveCount(2, { timeout: 15000 });
      await rows
        .first()
        .getByRole('button', { name: /^Open / })
        .click();

      // The refund opens on its full-page review route (slice 5a), not a modal.
      const detailToolbar = authedPage.locator(
        '[data-testid="receipt-detail-toolbar"]:visible',
      );
      await expect(detailToolbar).toBeVisible();
      const banner = authedPage.locator(
        '[data-testid="refund-suggestion-banner"]:visible',
      );
      await expect(banner).toBeVisible({ timeout: 10000 });
      await expect(banner).toContainText(tag);

      // R5: applying is the user's confirmed link, not an auto-decision.
      await authedPage
        .locator('[data-testid="refund-suggestion-apply"]:visible')
        .click();
      const refundForLabel = authedPage.locator(
        '[data-testid="refund-for-label"]:visible',
      );
      await expect(refundForLabel).toBeVisible({ timeout: 10000 });
      await expect(refundForLabel).toContainText(tag);

      // The confirmed link clears the report's "not accounted for" surface.
      await expect
        .poll(
          async () => (await taxReport(client, budgetId)).unlinkedRefundCount,
          {
            timeout: 10000,
            intervals: [400],
          },
        )
        .toBe(0);
    } finally {
      await client.dispose();
    }
  });
});
