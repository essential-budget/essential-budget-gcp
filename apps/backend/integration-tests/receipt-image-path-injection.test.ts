/**
 * SECURITY: cross-tenant receipt-image path injection (Fix D,
 * 2026-06-21-receipt-storage-and-contribution-integrity.md).
 *
 * A backup restore stores the receipt `image_path` verbatim, so a crafted
 * import could point a row at another budget's object
 * (receipts/{victimBudget}/{victimReceipt}.jpg). Read and delete must NEVER use
 * that stored string: they DERIVE the Storage path from the row's own
 * (budget_id, receipt_id), so a foreign path can be neither read nor deleted.
 *
 * This drives the real delete-path collectors (listImagePaths, the single
 * delete) against a row whose stored image_path was forced to a foreign value,
 * and asserts every derived path stays under the row's OWN budget prefix.
 *
 * DB-direct (real Postgres, no GCS).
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

let attackerId: string;
let attackerBudget: string;
const victimBudget = randomUUID(); // a different budget's namespace
const victimReceiptId = randomUUID();
const FOREIGN_IMAGE = `receipts/${victimBudget}/${victimReceiptId}.jpg`;
const FOREIGN_THUMB = `receipts/${victimBudget}/${victimReceiptId}_thumb.jpg`;
let publishSpy: ReturnType<typeof spyOn>;

const repo = () =>
  createReceiptRepository({ firebaseUid: FIREBASE_UID(attackerId) });

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`inject-${label}-${RUN_ID}@example.com`})
  `;
  return id;
}

/** Create a receipt in the attacker's budget, then FORCE its stored image_path
 * to a foreign budget's object (what a crafted restore would have produced). */
async function seedInjectedReceipt(): Promise<string> {
  // 'P' (pending) keeps the parsed-fields check happy; the attack is about the
  // stored path, not the parse state.
  const r = await repo().create(attackerId, attackerBudget, {
    createdBy: attackerId,
    pst: 'P',
    mer: 'Attacker',
    merN: 'ATTACKER',
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await sql`
    UPDATE receipts
    SET image_path = ${FOREIGN_IMAGE}, thumbnail_path = ${FOREIGN_THUMB}
    WHERE id = ${r!.id}::uuid
  `;
  return r!.id;
}

beforeAll(async () => {
  attackerId = await makeUser('attacker');
  attackerBudget = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${attackerBudget}, 'Attacker', 'USD')`;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${attackerBudget}, ${attackerId}, ${`inject-attacker-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${attackerBudget}`;
  await sql`DELETE FROM users WHERE id = ${attackerId}`;
});

beforeEach(() => {
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});
afterEach(() => {
  publishSpy.mockRestore();
});

describe('receipt image path injection is neutralized by deriving from row ids', () => {
  test('listImagePaths (budget-delete hook) never returns the foreign path', async () => {
    const id = await seedInjectedReceipt();
    const paths = await repo().listImagePaths(attackerId, attackerBudget);

    expect(paths.length).toBeGreaterThan(0);
    // Every path is the attacker's OWN object, derived from (budget, receipt id).
    expect(
      paths.every((p) => p.startsWith(`receipts/${attackerBudget}/`)),
    ).toBe(true);
    expect(paths).toContain(`receipts/${attackerBudget}/${id}.jpg`);
    // The injected victim path is NEVER targeted.
    expect(paths).not.toContain(FOREIGN_IMAGE);
    expect(paths).not.toContain(FOREIGN_THUMB);

    await repo().delete(attackerId, attackerBudget, id);
  });

  test('single delete returns only the attacker-owned derived paths', async () => {
    const id = await seedInjectedReceipt();
    const result = await repo().delete(attackerId, attackerBudget, id);

    expect(result).not.toBeNull();
    expect(
      result!.imagePaths.every((p) =>
        p.startsWith(`receipts/${attackerBudget}/`),
      ),
    ).toBe(true);
    expect(result!.imagePaths).toContain(
      `receipts/${attackerBudget}/${id}.jpg`,
    );
    expect(result!.imagePaths).not.toContain(FOREIGN_IMAGE);
    expect(result!.imagePaths).not.toContain(FOREIGN_THUMB);
  });
});
