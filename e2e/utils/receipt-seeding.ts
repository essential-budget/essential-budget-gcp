/**
 * Receipt seeding through the REAL pipeline (receipt-first workflow e2e).
 *
 * Uploads a fixture image over the API (stubbed parse: E2E_STUB_PARSE=1, so
 * the vision call returns deterministic fixture JSON keyed by image sha256),
 * waits for the parse worker to complete, and optionally backdates the
 * receipt through the same PATCH endpoint the review screen uses. The PATCH
 * recomputes the merchant/date/total fingerprint, which is what lets one
 * fixture image seed MANY distinct eligible receipts: by the time the next
 * identical upload parses, no existing receipt still carries the fixture's
 * original fingerprint, so nothing is flagged as a duplicate.
 *
 * Everything here is a real user action (scan, then correct the date in
 * review); no direct database writes.
 */

import { readFileSync } from 'fs';
import { expect } from '@playwright/test';
import type { ApiClient } from './api-factory';

/** Upload a receipt image and wait for the deterministic stub parse ('C'). */
export async function uploadReceiptAndAwaitParse(
  client: ApiClient,
  budgetId: string,
  fixturePath: string,
): Promise<string> {
  const res = await client.api.post(`/api/budgets/${budgetId}/receipts`, {
    data: {
      imageBase64: readFileSync(fixturePath).toString('base64'),
      mimeType: 'image/jpeg',
      src: 'file',
    },
  });
  if (!res.ok()) {
    throw new Error(`upload failed (${res.status()}): ${await res.text()}`);
  }
  const id = (await res.json()).receipt.id as string;
  await expect
    .poll(
      async () => {
        const r = await client.api.get(
          `/api/budgets/${budgetId}/receipts/${id}`,
        );
        return (await r.json()).receipt?.pst;
      },
      { timeout: 20_000, intervals: [400] },
    )
    .toBe('C');
  return id;
}

/**
 * Backdate a parsed receipt (the review screen's date correction). The PATCH
 * recomputes merchant_normalized + fingerprint server side.
 */
export async function setReceiptDate(
  client: ApiClient,
  budgetId: string,
  receiptId: string,
  date: string,
): Promise<void> {
  const res = await client.api.patch(
    `/api/budgets/${budgetId}/receipts/${receiptId}`,
    { data: { dt: date } },
  );
  if (!res.ok()) {
    throw new Error(
      `setReceiptDate(${date}) failed (${res.status()}): ${await res.text()}`,
    );
  }
}

/** Upload + parse + backdate in one step (the seeding loop's unit). */
export async function seedDatedReceipt(
  client: ApiClient,
  budgetId: string,
  fixturePath: string,
  date: string,
): Promise<string> {
  const id = await uploadReceiptAndAwaitParse(client, budgetId, fixturePath);
  await setReceiptDate(client, budgetId, id, date);
  return id;
}
