/**
 * Contribution-exemption for restored/imported receipts (Fix C,
 * 2026-06-21-receipt-storage-and-contribution-integrity.md). DB-direct against
 * my_eb_app_dev.
 *
 * A restored/imported receipt is a recovered RECORD, not an original capture, so
 * it must never feed the shared community price pool: re-ingesting the same real
 * purchase would double-count (same user, another budget) or fabricate a
 * distinct contributor (a backup imported by a DIFFERENT user), corrupting the
 * k>=20 guarantee. The durable `contribution_exempt` marker is honored by BOTH
 * the enqueue trigger AND the contribution job, but NOT by personal,
 * budget-scoped price history.
 *
 * NOTE ON ATTRIBUTION: restore currently leaves `created_by_user_id` NULL, so a
 * restored receipt would not contribute even without this flag. These tests set
 * `created_by_user_id` explicitly where they exercise the double-count path, so
 * they prove the exemption is the deciding factor and stays robust if a future
 * change ever attributes restored receipts.
 *
 *   DATABASE_URL=postgresql://j@localhost:5432/my_eb_app_dev \
 *     bun test --preload ./test-preload.ts integration-tests/receipt-contribution-exempt.test.ts
 */

import { describe, test, expect, beforeEach, afterEach, spyOn } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createBackupRepository } from '../src/repositories/backup.repository';
import { runReceiptContributionJob } from '../src/jobs/receipt-contribution.job';
import { getProductPriceHistory } from '../src/services/shopping/price-history.service';
import { contributorKey } from '../src/services/community-contributor-key';
import { redisService } from '../src/services/redis';

const TEST_SECRET = 'exempt-test-secret';
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const RUN_ID = randomUUID().slice(0, 8);

const userIds: string[] = [];
const budgetIds: string[] = [];
let publishSpy: ReturnType<typeof spyOn>;

async function makeUser(label: string): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`exempt-${label}-${RUN_ID}-${id.slice(0, 8)}@example.com`})
  `;
  userIds.push(id);
  return id;
}

async function makeBudget(withAccountCategory = false): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Exempt Test', 'USD')`;
  budgetIds.push(id);
  if (withAccountCategory) {
    // The backup schema requires >= 1 account and >= 1 category to import.
    await sql`INSERT INTO accounts (id, budget_id, name, icon_name) VALUES (${randomUUID()}, ${id}, 'Checking', 'Wallet')`;
    await sql`INSERT INTO categories (id, budget_id, name, type, icon_name) VALUES (${randomUUID()}, ${id}, 'Groceries', 'E', 'Wallet')`;
  }
  return id;
}

async function grant(budgetId: string, userId: string): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`exempt-${userId}@example.com`}, 'owner', NOW())
  `;
}

async function setSharing(userId: string, enabled: boolean): Promise<void> {
  await sql`
    INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
    VALUES (${userId}, ${enabled}, now(), ${enabled ? sql`now()` : null}, 1)
    ON CONFLICT (user_id) DO UPDATE SET enabled = ${enabled}, updated_at = now()
  `;
}

/** Seed a completed receipt scanned by `scannerId` with one priced line. */
async function seedReceipt(
  budgetId: string,
  scannerId: string,
  opts: { product: string; exempt?: boolean; price?: number },
): Promise<string> {
  const repo = createReceiptRepository({
    firebaseUid: FIREBASE_UID(scannerId),
  });
  const r = await repo.create(scannerId, budgetId, {
    createdBy: scannerId,
    pst: 'C',
    country: 'US',
    state: 'ID',
    city: 'Boise',
    postal: '83702',
    dt: '2026-03-10',
    tot: opts.price ?? 300,
    fp: `fp-${randomUUID().slice(0, 8)}`,
    exempt: opts.exempt ?? false,
  });
  await repo.insertLineItems(scannerId, budgetId, r!.id, [
    {
      line: 1,
      raw: opts.product.toUpperCase(),
      nm: opts.product,
      prod: opts.product,
      unit: 'ea',
      unitPrice: opts.price ?? 300,
      tot: opts.price ?? 300,
    },
  ]);
  return r!.id;
}

function run() {
  return runReceiptContributionJob({
    sql,
    secret: TEST_SECRET,
    now: () => new Date(),
  });
}

async function queueForReceipt(receiptId: string) {
  return sql<{ op: string }[]>`
    SELECT op FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
  `;
}

async function factsFor(product: string) {
  return sql<{ contributor_key: string }[]>`
    SELECT contributor_key FROM shared_price_facts WHERE product_canonical = ${product}
  `;
}

beforeEach(async () => {
  // Process only this test's enqueued work (clear stragglers, like the
  // contribution suite). Mock SSE so receipt create/restore events are no-ops.
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  publishSpy = spyOn(redisService, 'publish').mockImplementation(
    () => Promise.resolve() as Promise<never>,
  );
});

afterEach(async () => {
  publishSpy.mockRestore();
  // Sweep staged facts for this run's keys, then cascade budgets + users.
  const keys = userIds.map((id) => contributorKey(id, TEST_SECRET));
  if (keys.length) {
    await sql`DELETE FROM shared_price_facts WHERE contributor_key = ANY(${keys}::text[])`;
  }
  if (budgetIds.length) {
    await sql`DELETE FROM budgets WHERE id = ANY(${budgetIds}::uuid[])`;
  }
  if (userIds.length) {
    await sql`DELETE FROM users WHERE id = ANY(${userIds}::uuid[])`;
  }
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  userIds.length = 0;
  budgetIds.length = 0;
});

describe('contribution_exempt receipts are excluded from the community pool', () => {
  test('an exempt receipt never enqueues (trigger WHEN), a normal one does', async () => {
    const user = await makeUser('trigger');
    const budget = await makeBudget();
    await grant(budget, user);
    await setSharing(user, true);

    const normalProduct = `milk-${RUN_ID}-trg`;
    const exemptProduct = `eggs-${RUN_ID}-trg`;
    const normal = await seedReceipt(budget, user, {
      product: normalProduct,
      exempt: false,
    });
    const exempt = await seedReceipt(budget, user, {
      product: exemptProduct,
      exempt: true,
    });

    // The trigger enqueued the normal receipt but NOT the exempt one.
    expect((await queueForReceipt(normal)).map((r) => r.op)).toEqual(['U']);
    expect((await queueForReceipt(exempt)).length).toBe(0);

    // The job contributes the normal product, never the exempt product.
    await run();
    const key = contributorKey(user, TEST_SECRET);
    const normalFacts = await factsFor(normalProduct);
    const exemptFacts = await factsFor(exemptProduct);
    expect(normalFacts.map((f) => f.contributor_key)).toEqual([key]);
    expect(exemptFacts.length).toBe(0);
  });

  test('the job ignores an exempt receipt even if it is force-enqueued (belt-and-suspenders)', async () => {
    const user = await makeUser('jobfilter');
    const budget = await makeBudget();
    await grant(budget, user);
    await setSharing(user, true);

    const product = `butter-${RUN_ID}-job`;
    const exempt = await seedReceipt(budget, user, { product, exempt: true });

    // Bypass the trigger and force a queue row (simulates an edit re-firing the
    // trigger, or any future path that enqueues an exempt receipt).
    await sql`
      INSERT INTO shared_price_contribution_queue (receipt_id, op)
      VALUES (${exempt}::uuid, 'U')
      ON CONFLICT (receipt_id) DO UPDATE SET op = 'U', enqueued_at = now()
    `;
    expect((await queueForReceipt(exempt)).length).toBe(1);

    await run();
    // The job's eligibility query excludes it: no facts, and the queue row is
    // drained (a net delete-by-receipt-key, never an insert).
    expect((await factsFor(product)).length).toBe(0);
    expect((await queueForReceipt(exempt)).length).toBe(0);
  });

  test('restore (export -> import) marks every restored receipt contribution_exempt', async () => {
    const user = await makeUser('restore');
    const src = await makeBudget(true);
    await grant(src, user);
    await seedReceipt(src, user, { product: `milk-${RUN_ID}-r` });

    const backupRepo = createBackupRepository({
      firebaseUid: FIREBASE_UID(user),
    });
    const backup = await backupRepo.exportBudget(user, src);
    const imported = await backupRepo.importBudget(user, backup, 'Restored');
    budgetIds.push(imported.budgetId);

    const restored = await sql<{ contribution_exempt: boolean }[]>`
      SELECT contribution_exempt FROM receipts WHERE budget_id = ${imported.budgetId}::uuid
    `;
    expect(restored.length).toBeGreaterThan(0);
    expect(restored.every((r) => r.contribution_exempt === true)).toBe(true);
  });

  test('a restored receipt STILL appears in the budget personal price history', async () => {
    const user = await makeUser('pricehist');
    const src = await makeBudget(true);
    await grant(src, user);
    const product = `milk-${RUN_ID}-ph`;
    await seedReceipt(src, user, { product, price: 399 });

    const backupRepo = createBackupRepository({
      firebaseUid: FIREBASE_UID(user),
    });
    const backup = await backupRepo.exportBudget(user, src);
    const imported = await backupRepo.importBudget(user, backup, 'Restored');
    budgetIds.push(imported.budgetId);

    // Budget-scoped price history counts the restored receipt (it is legitimately
    // what THAT budget paid), even though it is community-exempt.
    const prices = await getProductPriceHistory(
      user,
      imported.budgetId,
      [product],
      sql,
    );
    expect(prices.has(product)).toBe(true);
    expect(prices.get(product)!.latestPrice).toBe(399);
  });

  test('re-importing a backup (same user, 2nd budget) adds NO community sample; without the flag it would double-count', async () => {
    const user = await makeUser('samedup');
    const src = await makeBudget(true);
    await grant(src, user);
    await setSharing(user, true);
    const product = `milk-${RUN_ID}-same`;
    await seedReceipt(src, user, { product });

    // The original contributes exactly one fact.
    await run();
    expect((await factsFor(product)).length).toBe(1);

    // Import the same backup into a second budget for the SAME user.
    const backupRepo = createBackupRepository({
      firebaseUid: FIREBASE_UID(user),
    });
    const backup = await backupRepo.exportBudget(user, src);
    const imported = await backupRepo.importBudget(user, backup, 'Restored');
    budgetIds.push(imported.budgetId);

    // Attribute the restored receipt to the user (the double-count risk) and
    // touch a watched column. The trigger still refuses to enqueue it (exempt).
    const [restored] = await sql<{ id: string }[]>`
      SELECT id FROM receipts WHERE budget_id = ${imported.budgetId}::uuid
        AND parse_status = 'C' LIMIT 1
    `;
    await sql`
      UPDATE receipts SET created_by_user_id = ${user}::uuid, needs_review = false
      WHERE id = ${restored.id}::uuid
    `;
    expect((await queueForReceipt(restored.id)).length).toBe(0);

    await run();
    // Still exactly one fact: the same real purchase is not counted twice.
    expect((await factsFor(product)).length).toBe(1);

    // CONTROL: drop the exemption and re-trigger -> now it DOES contribute,
    // proving the flag is what prevented the double-count.
    await sql`
      UPDATE receipts SET contribution_exempt = false, needs_review = false
      WHERE id = ${restored.id}::uuid
    `;
    expect((await queueForReceipt(restored.id)).map((r) => r.op)).toEqual([
      'U',
    ]);
    await run();
    expect((await factsFor(product)).length).toBe(2);
  });

  test('a DIFFERENT user importing the backup adds NO distinct contributor; without the flag it would', async () => {
    const owner = await makeUser('xowner');
    const importer = await makeUser('ximporter');
    const src = await makeBudget(true);
    await grant(src, owner);
    await setSharing(owner, true);
    await setSharing(importer, true);
    const product = `milk-${RUN_ID}-cross`;
    await seedReceipt(src, owner, { product });

    await run();
    const ownerKey = contributorKey(owner, TEST_SECRET);
    const importerKey = contributorKey(importer, TEST_SECRET);
    expect((await factsFor(product)).map((f) => f.contributor_key)).toEqual([
      ownerKey,
    ]);

    // The importer imports the owner's backup into their own budget.
    const backupRepo = createBackupRepository({
      firebaseUid: FIREBASE_UID(importer),
    });
    const backup = await backupRepo.exportBudget(owner, src);
    const imported = await backupRepo.importBudget(
      importer,
      backup,
      'Imported',
    );
    budgetIds.push(imported.budgetId);

    // Attribute it to the importer (the k-anonymity-corruption risk). Exempt
    // blocks it, so no second distinct contributor appears.
    const [restored] = await sql<{ id: string }[]>`
      SELECT id FROM receipts WHERE budget_id = ${imported.budgetId}::uuid
        AND parse_status = 'C' LIMIT 1
    `;
    await sql`
      UPDATE receipts SET created_by_user_id = ${importer}::uuid, needs_review = false
      WHERE id = ${restored.id}::uuid
    `;
    expect((await queueForReceipt(restored.id)).length).toBe(0);

    await run();
    const distinct = new Set(
      (await factsFor(product)).map((f) => f.contributor_key),
    );
    expect([...distinct]).toEqual([ownerKey]); // still only the original contributor

    // CONTROL: drop the exemption -> the importer becomes a fabricated 2nd
    // distinct contributor, exactly the k-anonymity corruption Fix C prevents.
    await sql`
      UPDATE receipts SET contribution_exempt = false, needs_review = false
      WHERE id = ${restored.id}::uuid
    `;
    await run();
    const distinctAfter = new Set(
      (await factsFor(product)).map((f) => f.contributor_key),
    );
    expect(distinctAfter).toEqual(new Set([ownerKey, importerKey]));
  });
});
