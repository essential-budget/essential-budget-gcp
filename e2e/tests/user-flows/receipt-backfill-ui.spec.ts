/**
 * Bulk backfill, UI-driven end to end (Plan 3 B-3).
 *
 * The B-2 spec (receipt-backfill.spec) drives the batch at the API level. This
 * one drives the real multi-file capture flow and the triage UI, with a
 * planted fixture batch that exercises the B-2/B-3 paths together:
 *   - the original re-selected   -> layer-1 skip (already uploaded, no upload)
 *   - a true NEAR-duplicate      -> layer-2 hold (Possible duplicates)
 *   - a fail-keyed image         -> Failed (retry without re-upload)
 *   - a receipt matching an event-> Matched events -> bulk-attach
 *   - a confident no-match       -> Saved
 *
 * The original (sample A) is uploaded through the API FIRST, so the batch's
 * near-duplicate is held deterministically against a committed row (within a
 * single concurrent batch the layer-2 hold is best-effort by design - two
 * near-duplicates racing can both parse). Re-selecting A in the batch then
 * exercises the layer-1 already-uploaded skip. Asserting total = 4 with
 * held = 1 proves both: without the skip A would re-upload and be held too
 * (total 5 / held 2). Nothing is silently discarded.
 *
 * The budget is built through the API as the SAME signed-in user, isolated
 * from the seeded receipts budget other specs mutate; the Walmart Run item
 * mirrors the seed (weekly Mondays $14.93) so the matcher is deterministic.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient, createBudgetWithData } from '../../utils/api-factory';

const FIX = (name: string) => resolve(__dirname, '../../fixtures', name);
const SAMPLE_A = FIX('receipt-sample.jpg'); // Walmart $14.93 (fallback stub)
const SAMPLE_B = FIX('receipt-sample-2.jpg'); // Walmart $14.50 (keyed) -> match
const NEAR_DUP = FIX('receipt-near-dup.jpg'); // near-dup of A -> held
const FAIL = FIX('receipt-sample-fail.jpg'); // fail-keyed -> Failed
const NOMATCH = FIX('receipt-nomatch.jpg'); // Corner Cafe -> Saved

const b64 = (p: string) => readFileSync(p).toString('base64');

/** Read the count badge on a triage group header. */
async function groupCount(
  page: import('@playwright/test').Page,
  testid: string,
): Promise<number> {
  const note = page.locator(`[data-testid="${testid}"] ion-note`).first();
  return Number((await note.textContent())?.trim() ?? '');
}

test.describe('Receipt bulk backfill (UI + triage)', () => {
  test('planted batch: layer-1 skip, hold, matched bulk-attach, retry', async ({
    authedPage,
  }) => {
    // --- Isolated budget with the matchable event (as the signed-in user) ---
    const client = await createApiClient();
    const { budget } = await createBudgetWithData(
      client,
      `Backfill-${Date.now()}`,
      [
        {
          nm: 'Walmart Run',
          category: 'expense',
          // Weekly Mondays $14.93 from 2026-06-01 - mirrors the seed so the
          // stub Walmart parses (dated 2026-06-08, a Monday) match.
          sch: [
            {
              amt: 1493,
              rep: true,
              weekly: true,
              evy: 1,
              dys: [2],
              beg: '2026-06-01',
            },
          ],
        },
      ],
    );
    // Pre-upload the original so the batch's near-duplicate is held against a
    // committed row (deterministic), and re-selecting A hits the layer-1 skip.
    const seed = await client.api.post(`/api/budgets/${budget.id}/receipts`, {
      data: { imageBase64: b64(SAMPLE_A), mimeType: 'image/jpeg' },
    });
    expect(seed.status()).toBe(201);
    await client.dispose();

    await authedPage.goto(`/tracker/budget/${budget.id}/receipts`);
    await expect(
      authedPage.locator('[data-testid="scan-fab"]:visible'),
    ).toBeVisible({
      timeout: 15000,
    });

    // --- Multi-file capture -> batch flow (>= 5 files selected). ---
    await authedPage.locator('[data-testid="scan-fab"]:visible').click();
    const chooser = authedPage.waitForEvent('filechooser');
    await authedPage
      .locator('[data-testid="scan-upload-dropzone"]:visible')
      .click();
    await (
      await chooser
    ).setFiles([
      SAMPLE_A, // already uploaded -> layer-1 skip
      NEAR_DUP, // near-dup of A -> held
      SAMPLE_B, // Walmart $14.50 -> Matched events
      FAIL, // -> Failed
      NOMATCH, // Corner Cafe -> Saved
    ]);

    // Triage opens once the batch upload + complete signal finish.
    const groups = authedPage.locator('[data-testid="batch-triage-groups"]');
    await expect(groups).toBeVisible({ timeout: 30000 });

    // --- Wait out the backfill parse queue, then the matched-events fetch. ---
    await expect(
      authedPage.locator('[data-testid="triage-pending"]'),
    ).toHaveCount(0, { timeout: 30000 });
    await expect(
      authedPage.locator('[data-testid="triage-matched"]'),
    ).toBeVisible({ timeout: 15000 });

    // --- Group counts: every uploaded file accounted for (A was skipped). ---
    // total in batch = 4: 1 held + 1 failed + 1 matched + 1 saved.
    expect(await groupCount(authedPage, 'triage-duplicates')).toBe(1);
    expect(await groupCount(authedPage, 'triage-failed')).toBe(1);
    expect(await groupCount(authedPage, 'triage-matched')).toBe(1);
    expect(await groupCount(authedPage, 'triage-saved')).toBe(1);

    // The held near-duplicate is surfaced for a decision (not discarded).
    await expect(authedPage.locator('[data-testid="triage-keep"]')).toHaveCount(
      1,
    );

    // --- Bulk-attach: the matcher match is medium (unchecked); check + link. ---
    const checks = authedPage.locator('[data-testid="triage-match-checkbox"]');
    await expect(checks).toHaveCount(1);
    await checks.first().click();
    const link = authedPage.locator('[data-testid="triage-link-matched"]');
    await expect(link).toContainText('Link 1');
    await link.click();

    // Linked row leaves Matched events and becomes Saved.
    await expect(
      authedPage.locator('[data-testid="triage-matched"]'),
    ).toHaveCount(0, { timeout: 15000 });
    await expect
      .poll(() => groupCount(authedPage, 'triage-saved'), { timeout: 15000 })
      .toBe(2);

    // --- Retry the failure WITHOUT re-uploading: the endpoint re-queues the
    //     stored image; the receipt count never grows. ---
    const retryResp = authedPage.waitForResponse(
      (r) =>
        r.url().includes('/retry-failed') && r.request().method() === 'POST',
    );
    await authedPage.locator('[data-testid="triage-retry-failed"]').click();
    const retryBody = await (await retryResp).json();
    expect(retryBody.retried).toBe(1);
    expect(retryBody.counts.total).toBe(4); // no new row: nothing re-uploaded
  });
});
