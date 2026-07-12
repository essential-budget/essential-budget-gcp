/**
 * Receipt mutation RLS denial tests (defense-in-depth for every user-facing
 * write path). Every receipt repository mutation embeds an atomic
 * `... AND EXISTS (budget_access ... accepted_at IS NOT NULL AND permission IN
 * ('edit','owner'))` clause. The routes also gate with requireBudgetAccess, so
 * this clause is the SECOND layer - the one that protects against a future
 * caller (a job, a refactor) that forgets the middleware. A copy-paste slip in
 * one clause would be silent (0 rows, no error), so each clause is proven here
 * against a non-member (outsider) and a read-only member (viewer), with the
 * owner as a positive control so a null can only mean "RLS denied," never "the
 * call was malformed."
 *
 * DB-direct (real Postgres, no HTTP/emulator), matching the other receipt-*
 * integration tests. The full-stack PERMISSION_MATRIX harness in
 * integration-tests/security/ adds pending/rejected/revoked; this covers the
 * two classes a route actually exposes (read-only member, non-member).
 *
 * Coverage: updateReceiptFields, replaceLineItems, resetForRetry,
 * keepHeldReceipt, resetBatchFailedForRetry, deleteBatchDuplicates,
 * applySettlement, dismissSettlement. (attach/bulkAttach/detach/delete already
 * have denial tests in receipt-lifecycle / receipt-attach.)
 */

import {
  describe,
  test,
  expect,
  beforeAll,
  afterAll,
  beforeEach,
  afterEach,
  spyOn,
} from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { redisService } from '../src/services/redis';

const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

let ownerId: string;
let viewerId: string;
let outsiderId: string;
let budgetId: string;
let publishSpy: ReturnType<typeof spyOn>;

const repo = (uid: string) =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(uid) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`receipt-rls-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Seed a receipt owned by the budget owner, in any parse state, with optional
 * batch / duplicate / line setup for the methods that need it. */
async function seedReceipt(
  overrides: {
    pst?: 'P' | 'C' | 'F' | 'H';
    uploadBatchId?: string;
    dupeOf?: string;
  } = {},
): Promise<string> {
  const r = await repo(ownerId).create(ownerId, budgetId, {
    pst: overrides.pst ?? 'C',
    mer: 'Original Merchant',
    merN: 'ORIGINAL MERCHANT',
    dt: '2026-03-01',
    sub: 1000,
    tot: 1000,
    fp: `fp-${randomUUID().slice(0, 12)}`,
    createdBy: ownerId,
    ...(overrides.uploadBatchId && { uploadBatchId: overrides.uploadBatchId }),
    ...(overrides.dupeOf && { dupeOf: overrides.dupeOf }),
  });
  return r!.id;
}

const getRow = async (id: string) => {
  const [row] = await sql<
    Array<{
      merchant_raw: string | null;
      parse_status: string;
      line_item_count: number;
      dismissed_reconciliation_hashes: string[];
    }>
  >`SELECT merchant_raw, parse_status, line_item_count, dismissed_reconciliation_hashes FROM receipts WHERE id = ${id}::uuid`;
  return row;
};

beforeAll(async () => {
  ownerId = await makeUser('owner');
  viewerId = await makeUser('viewer');
  outsiderId = await makeUser('outsider'); // no budget_access row at all
  budgetId = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${budgetId}, 'Receipt RLS', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES
      (${budgetId}, ${ownerId}, ${`receipt-rls-owner-${RUN_ID}@example.com`}, 'owner', NOW()),
      (${budgetId}, ${viewerId}, ${`receipt-rls-viewer-${RUN_ID}@example.com`}, 'view', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${ownerId}, ${viewerId}, ${outsiderId})`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('receipt mutation RLS (non-member + read-only member denied)', () => {
  test('updateReceiptFields: viewer/outsider cannot edit; owner can', async () => {
    const id = await seedReceipt();

    expect(
      await repo(outsiderId).updateReceiptFields(outsiderId, budgetId, id, {
        mer: 'Hacked',
      }),
    ).toBeNull();
    expect(
      await repo(viewerId).updateReceiptFields(viewerId, budgetId, id, {
        mer: 'Hacked',
      }),
    ).toBeNull();
    expect((await getRow(id)).merchant_raw).toBe('Original Merchant');

    const updated = await repo(ownerId).updateReceiptFields(
      ownerId,
      budgetId,
      id,
      { mer: 'Owner Edit' },
    );
    expect(updated).not.toBeNull();
    expect((await getRow(id)).merchant_raw).toBe('Owner Edit');
  });

  test('replaceLineItems: viewer/outsider cannot rewrite lines (incl. deductible flags); owner can', async () => {
    const id = await seedReceipt();
    const lines = [{ line: 1, raw: 'Deductible thing', tot: 500, ded: true }];

    expect(
      await repo(outsiderId).replaceLineItems(outsiderId, budgetId, id, lines),
    ).toBeNull();
    expect(
      await repo(viewerId).replaceLineItems(viewerId, budgetId, id, lines),
    ).toBeNull();
    expect((await getRow(id)).line_item_count).toBe(0);

    const updated = await repo(ownerId).replaceLineItems(
      ownerId,
      budgetId,
      id,
      lines,
    );
    expect(updated).not.toBeNull();
    expect((await getRow(id)).line_item_count).toBe(1);
  });

  test('resetForRetry: viewer/outsider cannot un-fail a parse; owner can', async () => {
    const id = await seedReceipt({ pst: 'F' });

    expect(
      await repo(outsiderId).resetForRetry(outsiderId, budgetId, id),
    ).toBeNull();
    expect(
      await repo(viewerId).resetForRetry(viewerId, budgetId, id),
    ).toBeNull();
    expect((await getRow(id)).parse_status).toBe('F');

    expect(
      await repo(ownerId).resetForRetry(ownerId, budgetId, id),
    ).not.toBeNull();
    expect((await getRow(id)).parse_status).toBe('P');
  });

  test('keepHeldReceipt: viewer/outsider cannot release a held duplicate; owner can', async () => {
    const id = await seedReceipt({ pst: 'H' });

    expect(
      await repo(outsiderId).keepHeldReceipt(outsiderId, budgetId, id),
    ).toBeNull();
    expect(
      await repo(viewerId).keepHeldReceipt(viewerId, budgetId, id),
    ).toBeNull();
    expect((await getRow(id)).parse_status).toBe('H');

    expect(
      await repo(ownerId).keepHeldReceipt(ownerId, budgetId, id),
    ).not.toBeNull();
    expect((await getRow(id)).parse_status).toBe('P');
  });

  test('resetBatchFailedForRetry: viewer/outsider cannot retry a batch; owner can', async () => {
    const batchId = randomUUID();
    const id = await seedReceipt({ pst: 'F', uploadBatchId: batchId });

    expect(
      await repo(outsiderId).resetBatchFailedForRetry(
        outsiderId,
        budgetId,
        batchId,
      ),
    ).toEqual([]);
    expect(
      await repo(viewerId).resetBatchFailedForRetry(
        viewerId,
        budgetId,
        batchId,
      ),
    ).toEqual([]);
    expect((await getRow(id)).parse_status).toBe('F');

    const reset = await repo(ownerId).resetBatchFailedForRetry(
      ownerId,
      budgetId,
      batchId,
    );
    expect(reset).toHaveLength(1);
    expect((await getRow(id)).parse_status).toBe('P');
  });

  test('deleteBatchDuplicates: viewer/outsider cannot delete; owner can', async () => {
    const batchId = randomUUID();
    const originalId = await seedReceipt({ uploadBatchId: batchId });
    const dupId = await seedReceipt({
      pst: 'H',
      uploadBatchId: batchId,
      dupeOf: originalId,
    });

    for (const uid of [outsiderId, viewerId]) {
      const res = await repo(uid).deleteBatchDuplicates(uid, budgetId, batchId);
      expect(res.deletedCount).toBe(0);
    }
    expect(await getRow(dupId)).toBeDefined();

    const owned = await repo(ownerId).deleteBatchDuplicates(
      ownerId,
      budgetId,
      batchId,
    );
    expect(owned.deletedCount).toBe(1);
    expect(await getRow(dupId)).toBeUndefined();
  });

  test('applySettlement: viewer/outsider denied (null) before any state check; owner passes RLS', async () => {
    const id = await seedReceipt();
    const bank = {
      hash: 'deadbeefcafe',
      date: '2026-03-01',
      description: 'STORE PURCHASE',
      amount: 1000,
    };

    // RLS denial returns null (the permission gate is checked before the
    // "is this a recorded transaction?" state guard).
    expect(
      await repo(outsiderId).applySettlement(outsiderId, budgetId, id, bank),
    ).toBeNull();
    expect(
      await repo(viewerId).applySettlement(viewerId, budgetId, id, bank),
    ).toBeNull();

    // Owner passes RLS, so it reaches a STATE guard and throws (whichever applies
    // first: a receipt with no posted tracked items hits "not posted any tracked
    // items"; a posted one hits "not a recorded transaction"). The specific guard
    // is incidental to this RLS-ordering test - either throw proves RLS passed and
    // the null above was the permission gate, not a malformed call. Matching both
    // keeps this deterministic regardless of the seeded receipt's posting state.
    await expect(
      repo(ownerId).applySettlement(ownerId, budgetId, id, bank),
    ).rejects.toThrow(
      /not a recorded transaction|not posted any tracked flows/i,
    );
  });

  test('dismissSettlement: viewer/outsider cannot modify the dismissed list; owner can', async () => {
    const id = await seedReceipt();
    const hash = 'abc123def456';

    // NOTE: dismissSettlement falls back to findById when the UPDATE matches no
    // row, so a viewer (who CAN read) gets a non-null receipt back. The return
    // value is therefore not a reliable denial signal - assert the STATE: the
    // hash must not be appended unless the caller had edit access.
    await repo(outsiderId).dismissSettlement(outsiderId, budgetId, id, hash);
    await repo(viewerId).dismissSettlement(viewerId, budgetId, id, hash);
    expect((await getRow(id)).dismissed_reconciliation_hashes).not.toContain(
      hash,
    );

    await repo(ownerId).dismissSettlement(ownerId, budgetId, id, hash);
    expect((await getRow(id)).dismissed_reconciliation_hashes).toContain(hash);
  });
});
