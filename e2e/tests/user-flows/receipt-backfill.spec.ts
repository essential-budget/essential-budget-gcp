/**
 * Bulk-backfill batch + triage, end to end at the wire level (Plan 3
 * phases B-1/B-2).
 *
 * Like receipt-long.spec, this pins the seam the triage UI rides on against
 * the REAL backend with the stubbed parse: a batch upload tags every row,
 * exact-file re-uploads inside the batch are HELD (layer 2: persisted, never
 * parsed, no quota), a fail-keyed image lands Failed, and the triage status
 * endpoint groups them. Then the bulk actions: discard duplicates, retry
 * failed without re-upload, and keep a held row. Nothing is ever silently
 * discarded - every planted duplicate appears in triage for a decision.
 *
 * Re-uploading identical bytes deterministically triggers the layer-2 hold
 * (exact-sha match), which the production client would catch earlier at
 * layer 0/1; the planted NEAR-duplicate fixture batch is the B-3 spec.
 *
 * The driver is API-level (multi-file UI selection needs a 5+ image fixture
 * set, also B-3), so it exercises the upload route, parse queue, dedup
 * layers, held quota, and every triage endpoint through real HTTP.
 */

import { resolve } from 'path';
import { readFileSync } from 'fs';
import { randomUUID } from 'crypto';
import { test, expect } from '../../fixtures/auth.fixture';
import { createApiClient, createBudget } from '../../utils/api-factory';

const FIXTURE_OK = resolve(__dirname, '../../fixtures/receipt-sample.jpg');
const FIXTURE_OK2 = resolve(__dirname, '../../fixtures/receipt-sample-2.jpg');
const FIXTURE_FAIL = resolve(
  __dirname,
  '../../fixtures/receipt-sample-fail.jpg',
);

const b64 = (path: string) => readFileSync(path).toString('base64');

interface Counts {
  total: number;
  parsed: number;
  failed: number;
  held: number;
  duplicates: number;
  pending: number;
}

test.describe('Receipt bulk backfill (batch + triage)', () => {
  test('held duplicates + failure are triaged; discard and retry work', async () => {
    const client = await createApiClient();
    const budget = await createBudget(client, 'Backfill Triage Sandbox');
    const batchId = randomUUID();
    const upload = (path: string) =>
      client.api.post(`/api/budgets/${budget.id}/receipts`, {
        data: {
          imageBase64: b64(path),
          mimeType: 'image/jpeg',
          uploadBatchId: batchId,
        },
      });
    const status = async (): Promise<{ counts: Counts; receipts: any[] }> =>
      (
        await client.api.get(
          `/api/budgets/${budget.id}/receipts/batch/${batchId}`,
        )
      ).json();

    // A parses; the identical re-upload is HELD (layer 2, exact-sha match);
    // a distinct image parses; the fail-keyed image fails.
    const a = await upload(FIXTURE_OK);
    expect(a.status()).toBe(201);
    const dupResponse = await upload(FIXTURE_OK);
    expect(dupResponse.status()).toBe(201);
    expect((await dupResponse.json()).held).toBe(true);
    await upload(FIXTURE_OK2);
    await upload(FIXTURE_FAIL);

    // Wait out the backfill parse queue.
    await expect
      .poll(async () => (await status()).counts.pending, { timeout: 20000 })
      .toBe(0);

    const settled = await status();
    expect(settled.counts.total).toBe(4);
    expect(settled.counts.parsed).toBe(2);
    expect(settled.counts.held).toBe(1);
    expect(settled.counts.failed).toBe(1);
    expect(settled.counts.duplicates).toBe(1);

    // Nothing silently discarded: the held duplicate is present in triage,
    // paired with its suspected original (the first A).
    const aReceipt = (await a.json()).receipt;
    const heldRow = settled.receipts.find((r) => r.pst === 'H');
    expect(heldRow).toBeTruthy();
    expect(heldRow.dupeOf).toBe(aReceipt.id);

    // Held rows are triage-only: the main list excludes them.
    const list = await (
      await client.api.get(`/api/budgets/${budget.id}/receipts`)
    ).json();
    expect(list.receipts.some((r: any) => r.pst === 'H')).toBe(false);

    // --- Discard duplicates: the held row is swept; the rest remain. ---
    const discard = await client.api.post(
      `/api/budgets/${budget.id}/receipts/batch/${batchId}/discard-duplicates`,
    );
    expect((await discard.json()).deletedCount).toBe(1);
    const afterDiscard = (await status()).counts;
    expect(afterDiscard.held).toBe(0);
    expect(afterDiscard.duplicates).toBe(0);
    expect(afterDiscard.total).toBe(3);

    // --- Retry failed: F -> P -> (stub fails again) F, no re-upload. ---
    const retry = await client.api.post(
      `/api/budgets/${budget.id}/receipts/batch/${batchId}/retry-failed`,
    );
    expect((await retry.json()).retried).toBe(1);
    await expect
      .poll(async () => (await status()).counts.failed, { timeout: 20000 })
      .toBe(1);
    // Still exactly 3 rows: retry reused the stored image, created nothing.
    expect((await status()).counts.total).toBe(3);

    await client.dispose();
  });

  test('keep moves a held row back into parsing (no re-upload)', async () => {
    const client = await createApiClient();
    const budget = await createBudget(client, 'Backfill Keep Sandbox');
    const batchId = randomUUID();
    const upload = (path: string) =>
      client.api.post(`/api/budgets/${budget.id}/receipts`, {
        data: {
          imageBase64: b64(path),
          mimeType: 'image/jpeg',
          uploadBatchId: batchId,
        },
      });
    const status = async () =>
      (
        await client.api.get(
          `/api/budgets/${budget.id}/receipts/batch/${batchId}`,
        )
      ).json();

    await upload(FIXTURE_OK);
    const dupResponse = await upload(FIXTURE_OK);
    const heldId = (await dupResponse.json()).receipt.id;

    await expect
      .poll(async () => (await status()).counts.pending, { timeout: 20000 })
      .toBe(0);
    expect((await status()).counts.held).toBe(1);

    // Keep: H -> P. The row leaves the held state and re-parses; no upload.
    const keep = await client.api.post(
      `/api/budgets/${budget.id}/receipts/${heldId}/keep`,
    );
    expect(keep.ok()).toBe(true);
    await expect
      .poll(async () => (await status()).counts.held, { timeout: 20000 })
      .toBe(0);

    await client.dispose();
  });
});
