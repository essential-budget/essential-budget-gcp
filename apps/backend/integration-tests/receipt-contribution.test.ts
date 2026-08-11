/**
 * Community price contribution job integration tests (receipt Plan 2.5;
 * incremental model, migration 086). Repo-direct against my_eb_app_test: seeds
 * real sharing/non-sharing users with real receipts + line items, lets the
 * `receipts` enqueue triggers populate the outbox, runs the contribution job,
 * and asserts on the staging `shared_price_facts` table.
 *
 * Proves the privacy + integrity + lifecycle contract of the incremental model:
 *   - copies ONLY consented (sharing-on), eligible, parser-extracted facts
 *   - NEVER copies user-corrected / user-entered receipts (manipulation guard)
 *   - writes NO user FK, only the one-way salted contributor_key + receipt_key
 *   - attributes by SCANNER (created_by_user_id), not by budget membership
 *   - per-receipt upsert is idempotent (delete-by-receipt-key then re-insert)
 *   - a correction or a delete removes the receipt's facts
 *   - opt-out FREEZES (does not delete); opt-in backfills the back-catalog
 *   - account deletion purges the user's facts by contributor_key
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-contribution.test.ts
 *
 * (Apply migrations through 086 first.)
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import { createReceiptShareSettingsRepository } from '../src/repositories/receipt-share-settings.repository';
import { createUserRepository } from '../src/repositories/user.repository';
import { runReceiptContributionJob } from '../src/jobs/receipt-contribution.job';
import { runReceiptRollupJob } from '../src/jobs/receipt-rollup.job';
import { K_ANONYMITY_THRESHOLD } from '../src/services/receipt-rollup.compute';
import {
  contributorKey,
  receiptKey,
  CONTRIBUTOR_KEY_SECRET_ENV,
} from '../src/services/community-contributor-key';

const TEST_SECRET = 'contribution-test-secret';
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let sharerId: string;
let nonSharerId: string;
let budgetId: string;
const allUserIds: string[] = [];
const allBudgetIds: string[] = [];

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`contrib-${id}@example.com`})
  `;
  allUserIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Contrib Test', 'USD')`;
  allBudgetIds.push(id);
  return id;
}

async function grant(
  bId: string,
  uId: string,
  permission: 'owner' | 'edit' | 'read' = 'owner',
): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${bId}, ${uId}, ${`contrib-${uId}@example.com`}, ${permission}, NOW())
  `;
}

/** Set sharing directly (raw): does NOT enqueue a backfill, so it is the way to
 * test the triggers (set sharing, then seed) and the freeze-on-opt-out case. */
async function setSharing(uId: string, enabled: boolean): Promise<void> {
  await sql`
    INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
    VALUES (${uId}, ${enabled}, now(), ${enabled ? sql`now()` : null}, 1)
    ON CONFLICT (user_id) DO UPDATE SET enabled = ${enabled}, updated_at = now()
  `;
}

/**
 * Every fixture here that gives a line a canonical product intends that line
 * to be POOLABLE - it is the input the eligibility rule under test is supposed
 * to accept or reject. Since S5/D6 the writer WITHDRAWS `product_canonical`
 * from a line carrying no usable name (`insertLineItems`), and the
 * contribution job only reads lines whose `product_canonical IS NOT NULL`. So
 * a fixture that seeds `prod` without `nm` contributes nothing no matter what
 * the rule says, and its test passes for a reason unrelated to what it
 * asserts. That is precisely how the refund/adjustment guard below went
 * vacuous: deleting the `adjusts_receipt_id` clause from the job left the
 * suite green.
 *
 * Assert the STORED row rather than restating the naming rule, so a future
 * write-time withdrawal on any other column is caught the same way, at seed
 * time, with a message that names the fixture instead of a silent green.
 */
async function assertSeededLinesAreIdentified(
  receiptId: string,
  lines: ReadonlyArray<{ line: number; prod?: string }>,
): Promise<void> {
  const intended = lines.filter((l) => l.prod != null && l.prod !== '');
  if (intended.length === 0) return;
  const stored = (await sql`
    SELECT line_no, product_canonical FROM receipt_line_items
    WHERE receipt_id = ${receiptId}::uuid
  `) as Array<{ line_no: number; product_canonical: string | null }>;
  const canonicalByLine = new Map(
    stored.map((row) => [Number(row.line_no), row.product_canonical]),
  );
  for (const line of intended) {
    if (canonicalByLine.get(line.line) == null) {
      throw new Error(
        `seedReceipt: line ${line.line} was seeded with prod='${line.prod}' but ` +
          `stored product_canonical is NULL, so it can never reach the pool and ` +
          `every assertion about its contribution is vacuous. A line keeps its ` +
          `canonical product only when it also carries a non-empty nm (S5/D6).`,
      );
    }
  }
}

/** Seed a completed receipt + its line items, scanned by `scannerId`. */
async function seedReceipt(
  bId: string,
  scannerId: string,
  data: Record<string, unknown>,
  lines: Parameters<
    ReturnType<typeof createReceiptRepository>['insertLineItems']
  >[3],
): Promise<string> {
  const repo = createReceiptRepository({
    firebaseUid: FIREBASE_UID(scannerId),
  });
  const r = await repo.create(scannerId, bId, {
    createdBy: scannerId,
    pst: 'C',
    country: 'US',
    state: 'ID',
    city: 'Boise',
    postal: '83702',
    dt: '2026-03-10',
    tot: 500,
    fp: `fp-${randomUUID().slice(0, 8)}`,
    ...data,
  });
  if (lines.length) {
    await repo.insertLineItems(scannerId, bId, r!.id, lines);
    await assertSeededLinesAreIdentified(r!.id, lines);
  }
  return r!.id;
}

function run() {
  return runReceiptContributionJob({
    sql,
    secret: TEST_SECRET,
    now: () => new Date(),
  });
}

async function factsForKey(key: string) {
  return sql`SELECT * FROM shared_price_facts WHERE contributor_key = ${key} ORDER BY product_canonical`;
}

async function queueForReceipt(receiptId: string) {
  return sql<{ op: string }[]>`
    SELECT op FROM shared_price_contribution_queue WHERE receipt_id = ${receiptId}::uuid
  `;
}

beforeEach(async () => {
  // Start each test with an empty contribution queue so run() processes only
  // this test's enqueued work, never stragglers from another suite or a
  // not-yet-reset shared DB (matches the afterEach sweep).
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  sharerId = await makeUser();
  nonSharerId = await makeUser();
  budgetId = await makeBudget();
  await grant(budgetId, sharerId, 'owner');
});

afterEach(async () => {
  // Sweep any staged facts + queue rows produced by this run's keys.
  const keys = [sharerId, nonSharerId].map((id) =>
    contributorKey(id, TEST_SECRET),
  );
  await sql`DELETE FROM shared_price_facts WHERE contributor_key = ANY(${keys}::text[])`;
  // Queue rows are keyed by receipt_id; the receipts cascade-delete with the
  // budgets below, but clear any stragglers defensively.
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  allUserIds.length = 0;
  allBudgetIds.length = 0;
});

// Both lines carry a recognized unit: since migration 108, the job only
// contributes measure-basis lines (a per-package price of an unknown pack
// size is not comparable), storing the rate per CANONICAL unit keyed by the
// canonical class token ('floz' / 'ea').
const MILK_EGGS = [
  {
    line: 1,
    raw: 'MILK',
    nm: 'Milk',
    prod: 'milk',
    qty: 1,
    unit: 'gal',
    tot: 300,
  },
  {
    line: 2,
    raw: 'EGGS',
    nm: 'Eggs',
    prod: 'eggs',
    qty: 12,
    unit: 'ct',
    tot: 250,
  },
];

describe('Community price contribution job (incremental)', () => {
  test("trigger enqueues a sharing user's receipt; job inserts facts with both one-way keys and no user FK", async () => {
    await setSharing(sharerId, true);
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);

    // The AFTER INSERT trigger enqueued an upsert for the completed receipt.
    expect((await queueForReceipt(receiptId)).map((r) => r.op)).toEqual(['U']);

    const result = await run();
    expect(result.processed).toBe(1);
    expect(result.factsInserted).toBe(2);

    const key = contributorKey(sharerId, TEST_SECRET);
    const rk = receiptKey(receiptId, TEST_SECRET);
    const facts = (await factsForKey(key)) as Array<Record<string, unknown>>;
    expect(facts.map((f) => f.product_canonical)).toEqual(['eggs', 'milk']);
    expect(facts.every((f) => f.contributor_key === key)).toBe(true);
    expect(facts.every((f) => f.receipt_key === rk)).toBe(true);
    expect(facts.every((f) => f.country === 'US' && f.state === 'ID')).toBe(
      true,
    );
    expect(facts[0]).not.toHaveProperty('user_id');
    // Canonical-basis facts: eggs at $2.50/dozen -> ~20.83 cents per each
    // ('ea'); milk at $3.00/gal -> ~2.34 cents per fl oz ('floz').
    const eggs = facts[0];
    const milk = facts[1];
    expect(eggs.unit).toBe('ea');
    expect(Number(eggs.unit_price)).toBeCloseTo(250 / 12, 2);
    expect(milk.unit).toBe('floz');
    expect(Number(milk.unit_price)).toBeCloseTo(300 / 128, 2);
    // Week is the Monday of the receipt date (2026-03-10 Tue -> 03-09).
    expect(new Date(facts[0].week as string).toISOString().slice(0, 10)).toBe(
      '2026-03-09',
    );
    // Queue drained.
    expect((await queueForReceipt(receiptId)).length).toBe(0);
  });

  test("a non-sharer's receipt never enqueues and produces no facts", async () => {
    // sharing not set for sharerId in this test; use them as the non-sharer.
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    expect((await queueForReceipt(receiptId)).length).toBe(0);

    const result = await run();
    expect(result.factsInserted).toBe(0);
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(0);
  });

  test('user-corrected receipts are excluded (manipulation guard)', async () => {
    await setSharing(sharerId, true);
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await sql`UPDATE receipts SET user_corrected = true WHERE id = ${receiptId}::uuid`;
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(0);
  });

  test('normalizes the store state to its 2-letter USPS code', async () => {
    await setSharing(sharerId, true);
    // The line needs a NAME as well as a canonical product: `insertLineItems`
    // withdraws `product_canonical` from a line it could not identify (S5/D6),
    // and an unclassified line never pools, which would empty this fixture for
    // a reason that has nothing to do with the geography under test.
    await seedReceipt(budgetId, sharerId, { state: 'California' }, [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 300,
      },
    ]);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    const facts = (await factsForKey(key)) as Array<Record<string, unknown>>;
    expect(facts[0].state).toBe('CA');
  });

  test('normalizes city casing and ZIP+4 so cells can match the read side', async () => {
    // The parser prints 'SACRAMENTO' / '95814-1234'; the read side resolves
    // 'Sacramento' / '95814' from us_zip_codes. Pre-108 these could never
    // match, permanently fragmenting city/postal cells below k.
    await setSharing(sharerId, true);
    await seedReceipt(
      budgetId,
      sharerId,
      { city: 'SACRAMENTO', postal: '95814-1234', state: 'CA' },
      // Named for the same reason as the test above (S5/D6).
      [
        {
          line: 1,
          raw: 'MILK',
          nm: 'Milk',
          prod: 'milk',
          qty: 1,
          unit: 'gal',
          tot: 300,
        },
      ],
    );
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    const facts = (await factsForKey(key)) as Array<Record<string, unknown>>;
    expect(facts[0].city).toBe('Sacramento');
    expect(facts[0].postal).toBe('95814');
  });

  test('a refund/adjustment receipt never feeds the pool', async () => {
    await setSharing(sharerId, true);
    const originalId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();

    // The returned line and its CONTROL are byte-identical; the only
    // difference between the two receipts is the adjusts_receipt_id link. The
    // control's fact is what proves this line pools on its own merits, so the
    // refund's silence can only be the eligibility rule - not a line that
    // could never have contributed anyway.
    const RETURNED_MILK = [
      {
        line: 1,
        raw: 'MILK RET',
        nm: 'Milk',
        prod: 'milk',
        qty: 1,
        unit: 'gal',
        tot: 300,
      },
    ];
    const controlId = await seedReceipt(
      budgetId,
      sharerId,
      { tot: 300 },
      RETURNED_MILK,
    );
    const refundId = await seedReceipt(
      budgetId,
      sharerId,
      { tot: 300 },
      RETURNED_MILK,
    );
    await sql`
      UPDATE receipts SET adjusts_receipt_id = ${originalId}::uuid
      WHERE id = ${refundId}::uuid
    `;
    // The UPDATE trigger re-enqueued the refund; the job must net it to zero.
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    const facts = (await factsForKey(key)) as Array<Record<string, unknown>>;
    const factsFrom = (id: string) =>
      facts.filter((f) => f.receipt_key === receiptKey(id, TEST_SECRET));

    expect(factsFrom(refundId)).toEqual([]); // the refund contributed nothing
    expect(factsFrom(controlId).length).toBe(1); // the same line, unlinked, pools
    expect(factsFrom(originalId).length).toBe(2);
    expect(facts.length).toBe(3);
  });

  test('the fixture guard rejects a line that could never have pooled', async () => {
    // The guard in `seedReceipt` is what keeps the eligibility fixtures above
    // honest, so it is tested like any other rule: the exact shape that made
    // the refund guard vacuous (a canonical product with no name) must fail
    // loudly at seed time rather than pass silently.
    await setSharing(sharerId, true);
    await expect(
      seedReceipt(budgetId, sharerId, {}, [
        {
          line: 1,
          raw: 'MILK RET',
          prod: 'milk',
          qty: 1,
          unit: 'gal',
          tot: 300,
        },
      ]),
    ).rejects.toThrow(/stored product_canonical is NULL/);
  });

  test('re-processing the same receipt is idempotent (delete-by-receipt-key then re-insert)', async () => {
    await setSharing(sharerId, true);
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(2);

    // Re-enqueue via a no-op eligibility touch (re-stamp needs_review false).
    await sql`UPDATE receipts SET needs_review = false WHERE id = ${receiptId}::uuid`;
    expect((await queueForReceipt(receiptId)).map((r) => r.op)).toEqual(['U']);
    const second = await run();
    expect(second.factsInserted).toBe(2);
    expect(second.factsDeleted).toBe(2); // deleted the old pair, re-inserted
    expect((await factsForKey(key)).length).toBe(2); // no duplicates
  });

  test("a correction after contribution removes the receipt's facts", async () => {
    await setSharing(sharerId, true);
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(2);

    await sql`UPDATE receipts SET user_corrected = true WHERE id = ${receiptId}::uuid`;
    await run();
    expect((await factsForKey(key)).length).toBe(0);
  });

  test('deleting a receipt removes its facts (D op via BEFORE DELETE trigger)', async () => {
    await setSharing(sharerId, true);
    const receiptId = await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(2);

    await sql`DELETE FROM receipts WHERE id = ${receiptId}::uuid`;
    expect((await queueForReceipt(receiptId)).map((r) => r.op)).toEqual(['D']);
    const result = await run();
    expect(result.factsDeleted).toBe(2);
    expect((await factsForKey(key)).length).toBe(0);
  });

  test('opt-out FREEZES existing facts and stops new ones (does not delete)', async () => {
    await setSharing(sharerId, true);
    await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(2);

    // Opt out (raw: does not enqueue anything). Existing facts must remain.
    await setSharing(sharerId, false);
    // A new receipt while opted out does not enqueue (trigger gated on sharing).
    // The line is deliberately poolable - named, with a measure-basis unit -
    // so "no new fact" below is the opt-out working and not a line the job
    // would have skipped anyway.
    const newReceiptId = await seedReceipt(
      budgetId,
      sharerId,
      { fp: `frozen-${randomUUID().slice(0, 8)}` },
      [
        {
          line: 1,
          raw: 'BREAD',
          nm: 'Bread',
          prod: 'bread',
          qty: 20,
          unit: 'oz',
          tot: 200,
        },
      ],
    );
    expect((await queueForReceipt(newReceiptId)).length).toBe(0);

    await run();
    // Old facts still present, no new fact added.
    expect((await factsForKey(key)).length).toBe(2);
  });

  test('opt-in via the repository backfills the existing eligible back-catalog', async () => {
    // Seed receipts BEFORE sharing is on: no enqueue happens.
    await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    const key = contributorKey(sharerId, TEST_SECRET);
    await run();
    expect((await factsForKey(key)).length).toBe(0);

    // Turn sharing on through the repository -> enqueues the back-catalog.
    const shareRepo = createReceiptShareSettingsRepository();
    await shareRepo.update(sharerId, { enabled: true });

    const result = await run();
    expect(result.factsInserted).toBe(2);
    expect((await factsForKey(key)).length).toBe(2);
  });

  test("account deletion purges the user's facts by contributor_key", async () => {
    await setSharing(sharerId, true);
    await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const key = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(key)).length).toBe(2);

    // The purge resolves the secret from the env; align it with the test secret.
    const prev = process.env[CONTRIBUTOR_KEY_SECRET_ENV];
    process.env[CONTRIBUTOR_KEY_SECRET_ENV] = TEST_SECRET;
    try {
      const userRepo = createUserRepository({
        firebaseUid: FIREBASE_UID(sharerId),
      });
      await userRepo.delete(sharerId);
    } finally {
      if (prev === undefined) delete process.env[CONTRIBUTOR_KEY_SECRET_ENV];
      else process.env[CONTRIBUTOR_KEY_SECRET_ENV] = prev;
    }

    expect((await factsForKey(key)).length).toBe(0);
    // The user (and their sole-owned budget + receipts) are gone too.
    const [u] = await sql`SELECT id FROM users WHERE id = ${sharerId}::uuid`;
    expect(u).toBeUndefined();
  });

  // The privacy contract end to end (decision 8 / 4.1): a contributor's raw
  // facts are purged when they delete their account, but a community aggregate
  // that was already PUBLISHED from the pool is de-identified and PERSISTS.
  // The two halves (account-delete purge; rollup stickiness) are each tested
  // alone above and in receipt-rollup.test.ts; this proves they COMPOSE - the
  // real revocation path does not erase a published cell.
  test('a published community cell survives a contributor account deletion (purge + sticky composed)', async () => {
    const product = `revoke-butter-${randomUUID().slice(0, 8)}`;
    // Unique geo so the synthetic cohort + cleanup never collide with other
    // suites that seed Boise/83702.
    const geo = { state: 'WY', city: 'Cheyenne', postal: '82009' };

    // 1. A real sharing user scans a receipt; the contribution job stages it.
    await setSharing(sharerId, true);
    await seedReceipt(budgetId, sharerId, geo, [
      {
        line: 1,
        raw: 'BUTTER',
        nm: 'Butter',
        prod: product,
        unit: 'lb',
        unitPrice: 500,
        tot: 500,
      },
    ]);
    await run();
    const realKey = contributorKey(sharerId, TEST_SECRET);
    const realFacts = (await factsForKey(realKey)) as Array<
      Record<string, unknown>
    >;
    expect(realFacts).toHaveLength(1);
    const f = realFacts[0];

    // 2. Add (k-1) distinct synthetic contributors in the SAME cell so the
    //    rollup can publish at exactly k. Clone the real fact's dimensions.
    const synthKeys = Array.from(
      { length: K_ANONYMITY_THRESHOLD - 1 },
      (_, i) => `revoke-synth-${randomUUID().slice(0, 6)}-${i}`,
    );
    const synthRows = synthKeys.map((contributor_key) => ({
      contributor_key,
      product_canonical: product,
      taxonomy_version: f.taxonomy_version as number,
      unit: f.unit as string,
      unit_price: 500,
      currency: f.currency as string,
      week: f.week as string,
      country: f.country as string,
      state: f.state as string,
      city: f.city as string,
      postal: f.postal as string,
    }));
    await sql`INSERT INTO shared_price_facts ${sql(
      synthRows,
      'contributor_key',
      'product_canonical',
      'taxonomy_version',
      'unit',
      'unit_price',
      'currency',
      'week',
      'country',
      'state',
      'city',
      'postal',
    )}`;

    const rollup = () => runReceiptRollupJob({ sql, now: () => new Date() });
    const nationalCell = async () => {
      const cells = (await sql`
        SELECT geo_level, contributor_count FROM community_price_rollups
        WHERE product_canonical = ${product}
      `) as Array<{ geo_level: string; contributor_count: number }>;
      return cells.find((c) => c.geo_level === 'N');
    };

    try {
      // 3. Rollup publishes the cell at k (the real contributor is one of them).
      await rollup();
      const before = await nationalCell();
      expect(before).toBeDefined();
      expect(before!.contributor_count).toBe(K_ANONYMITY_THRESHOLD);

      // 4. The contributor deletes their account: the real revocation path
      //    purges their raw facts by contributor_key.
      const prev = process.env[CONTRIBUTOR_KEY_SECRET_ENV];
      process.env[CONTRIBUTOR_KEY_SECRET_ENV] = TEST_SECRET;
      try {
        await createUserRepository({
          firebaseUid: FIREBASE_UID(sharerId),
        }).delete(sharerId);
      } finally {
        if (prev === undefined) delete process.env[CONTRIBUTOR_KEY_SECRET_ENV];
        else process.env[CONTRIBUTOR_KEY_SECRET_ENV] = prev;
      }
      expect((await factsForKey(realKey)).length).toBe(0); // raw facts gone

      // 5. Re-running the rollup with only k-1 facts left: the published cell
      //    PERSISTS at its last value (sticky); it is no longer personal data.
      await rollup();
      const after = await nationalCell();
      expect(after).toBeDefined();
      expect(after!.contributor_count).toBe(K_ANONYMITY_THRESHOLD);
    } finally {
      await sql`DELETE FROM shared_price_facts WHERE contributor_key = ANY(${synthKeys}::text[])`;
      await sql`DELETE FROM community_price_rollups WHERE product_canonical = ${product}`;
      await sql`DELETE FROM community_area_density WHERE country = 'US' AND postal = ${geo.postal}`;
    }
  });

  test('account-deletion image collection covers sole-owned budgets only', async () => {
    // Sole-owned budget receipt: image + thumbnail + a second segment.
    const soleId = await seedReceipt(budgetId, sharerId, {}, [
      {
        line: 1,
        raw: 'MILK',
        nm: 'Milk',
        prod: 'milk',
        unitPrice: 300,
        tot: 300,
      },
    ]);
    await sql`
      UPDATE receipts SET
        image_path = ${`receipts/${budgetId}/${soleId}.jpg`},
        thumbnail_path = ${`receipts/${budgetId}/${soleId}_thumb.jpg`},
        image_segment_count = 2
      WHERE id = ${soleId}::uuid
    `;

    // A budget co-owned with another user: its receipt image must be EXCLUDED
    // (the budget survives deletion, so the image must NOT be cleaned up).
    const sharedBudget = await makeBudget();
    const otherOwner = await makeUser();
    await grant(sharedBudget, sharerId, 'owner');
    await grant(sharedBudget, otherOwner, 'owner');
    const sharedId = await seedReceipt(sharedBudget, sharerId, {}, [
      {
        line: 1,
        raw: 'EGGS',
        nm: 'Eggs',
        prod: 'eggs',
        unitPrice: 250,
        tot: 250,
      },
    ]);
    await sql`
      UPDATE receipts SET image_path = ${`receipts/${sharedBudget}/${sharedId}.jpg`}
      WHERE id = ${sharedId}::uuid
    `;

    const repo = createReceiptRepository({
      firebaseUid: FIREBASE_UID(sharerId),
    });
    const paths = await repo.listImagePathsForSoleOwnedBudgets(sharerId);

    expect(paths).toContain(`receipts/${budgetId}/${soleId}.jpg`);
    expect(paths).toContain(`receipts/${budgetId}/${soleId}_seg2.jpg`);
    expect(paths).toContain(`receipts/${budgetId}/${soleId}_thumb.jpg`);
    expect(paths).not.toContain(`receipts/${sharedBudget}/${sharedId}.jpg`);
  });

  test("backstop sweeps facts of a deleted user, keeps an existing (opted-out) user's facts", async () => {
    // An existing user (still has an account, even if not sharing) keeps facts.
    await setSharing(sharerId, true);
    await seedReceipt(budgetId, sharerId, {}, MILK_EGGS);
    await run();
    const sharerKey = contributorKey(sharerId, TEST_SECRET);
    expect((await factsForKey(sharerKey)).length).toBe(2);

    // A fact whose contributor no longer exists (a deleted-account miss).
    const ghostKey = contributorKey(randomUUID(), TEST_SECRET);
    await sql`
      INSERT INTO shared_price_facts
        (contributor_key, receipt_key, product_canonical, taxonomy_version,
         unit_price, currency, week, country)
      VALUES (${ghostKey}, ${'rk-ghost'}, 'milk', 1, 300, 'USD', '2026-03-09', 'US')
    `;

    const { runReceiptContributionBackstop } = await import(
      '../src/jobs/receipt-maintenance.job'
    );
    const result = await runReceiptContributionBackstop({
      sql,
      secret: TEST_SECRET,
    });

    expect(result.factsSwept).toBeGreaterThanOrEqual(1);
    expect(
      (
        await sql`SELECT id FROM shared_price_facts WHERE contributor_key = ${ghostKey}`
      ).length,
    ).toBe(0);
    // The existing user's facts are untouched (existence, not sharing state).
    expect((await factsForKey(sharerKey)).length).toBe(2);
  });
});
