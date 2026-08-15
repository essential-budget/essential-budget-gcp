/**
 * Only a machine-read measure leaves a budget (barcode identity C.4;
 * requirement R14, decision B10). Repo-direct against my_eb_app_test.
 *
 * This is the tripwire the milestone put on the community pool. The size is
 * what NORMALIZES a contribution - since migration 108 a fact's price is the
 * rate per canonical unit, derived from the line's `quantity` and `unit` - so a
 * size nobody read off a real thing silently rescales a number published to
 * strangers. Migration 140 gives the line a `size_provenance`, and the
 * contribution job refuses every origin but the two that mean a machine read it.
 *
 * BOTH DIRECTIONS ARE ASSERTED, AND THE SECOND IS THE POINT. "A typed size
 * produces no fact" passes just as well against a job that contributes nothing
 * at all - a gate on a value no writer ever sets is silent in production and
 * shows up on the surface with the fewest observers. So the positive cases run
 * beside it: a camera-read size DOES produce a fact, and so does the
 * `model_guessed` default that every line in the pool actually carries today.
 * If the predicate is ever tightened to something unreachable, that third case
 * is what turns red.
 *
 * The photograph half of R14 is proved structurally rather than behaviourally:
 * `shared_price_facts` is asserted to hold no column that could carry an image
 * reference, so no future job could write one there even by mistake (B7).
 *
 *   DATABASE_URL=postgresql://localhost:5432/my_eb_app_test \
 *     bun test integration-tests/receipt-contribution-size-provenance.test.ts
 *
 * (Apply migrations through 140 first.)
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { sql } from '../src/db/config';
import { randomUUID } from 'crypto';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  runReceiptContributionJob,
  CONTRIBUTABLE_SIZE_PROVENANCES,
} from '../src/jobs/receipt-contribution.job';
import { contributorKey } from '../src/services/community-contributor-key';
import type { receipt_fact_provenance } from '../src/db/types.generated';

const TEST_SECRET = 'contribution-test-secret';
const FIREBASE_UID = (id: string) => `firebase_${id}`;

let sharerId: string;
let budgetId: string;
const allUserIds: string[] = [];
const allBudgetIds: string[] = [];

/**
 * One priced, identified, measure-basis line. Everything about it is eligible
 * except, in some tests, where its size came from - so any test that gets no
 * fact got that answer from the rule under test and from nothing else.
 */
const MILK = [
  {
    line: 1,
    raw: 'MILK',
    nm: 'Milk',
    prod: 'milk',
    qty: 1,
    unit: 'gal',
    tot: 300,
  },
];

async function makeUser(): Promise<string> {
  const id = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${id}, ${FIREBASE_UID(id)}, ${`sizeprov-${id}@example.com`})
  `;
  allUserIds.push(id);
  return id;
}

async function makeBudget(): Promise<string> {
  const id = randomUUID();
  await sql`INSERT INTO budgets (id, name, currency) VALUES (${id}, 'Size Provenance Test', 'USD')`;
  allBudgetIds.push(id);
  return id;
}

async function grantOwner(bId: string, uId: string): Promise<void> {
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email, permission, accepted_at)
    VALUES (${bId}, ${uId}, ${`sizeprov-${uId}@example.com`}, 'owner', NOW())
  `;
}

async function setSharing(uId: string, enabled: boolean): Promise<void> {
  await sql`
    INSERT INTO receipt_share_settings (user_id, enabled, decided_at, enabled_at, consent_version)
    VALUES (${uId}, ${enabled}, now(), ${enabled ? sql`now()` : null}, 1)
    ON CONFLICT (user_id) DO UPDATE SET enabled = ${enabled}, updated_at = now()
  `;
}

/** Seed a completed, fully eligible receipt with one priced measure line. */
async function seedEligibleReceipt(): Promise<string> {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(sharerId) });
  const r = await repo.create(sharerId, budgetId, {
    createdBy: sharerId,
    pst: 'C',
    country: 'US',
    state: 'ID',
    city: 'Boise',
    postal: '83702',
    dt: '2026-03-10',
    tot: 300,
    fp: `fp-${randomUUID().slice(0, 8)}`,
  });
  await repo.insertLineItems(sharerId, budgetId, r!.id, MILK);
  // The fixture is only meaningful while the line is otherwise poolable: the
  // writer withdraws `product_canonical` from a line it could not identify
  // (S5/D6), and an unclassified line never pools whatever the size rule says.
  const [stored] = (await sql`
    SELECT product_canonical FROM receipt_line_items WHERE receipt_id = ${r!.id}::uuid
  `) as Array<{ product_canonical: string | null }>;
  if (stored?.product_canonical == null) {
    throw new Error(
      'seedEligibleReceipt: the seeded line stored no product_canonical, so it ' +
        'can never reach the pool and every assertion here would be vacuous.',
    );
  }
  return r!.id;
}

/** State where this receipt's one line got its measure. */
async function setSizeProvenance(
  receiptId: string,
  provenance: receipt_fact_provenance,
): Promise<void> {
  await sql`
    UPDATE receipt_line_items
    SET size_provenance = ${provenance}::receipt_fact_provenance
    WHERE receipt_id = ${receiptId}::uuid
  `;
}

function run() {
  return runReceiptContributionJob({
    sql,
    secret: TEST_SECRET,
    now: () => new Date(),
  });
}

async function factsForSharer() {
  return sql`
    SELECT * FROM shared_price_facts
    WHERE contributor_key = ${contributorKey(sharerId, TEST_SECRET)}
  `;
}

beforeEach(async () => {
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  sharerId = await makeUser();
  budgetId = await makeBudget();
  await grantOwner(budgetId, sharerId);
  await setSharing(sharerId, true);
});

afterEach(async () => {
  await sql`
    DELETE FROM shared_price_facts
    WHERE contributor_key = ${contributorKey(sharerId, TEST_SECRET)}
  `;
  await sql`DELETE FROM receipt_share_settings WHERE user_id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM budgets WHERE id = ANY(${allBudgetIds}::uuid[])`;
  await sql`DELETE FROM users WHERE id = ANY(${allUserIds}::uuid[])`;
  await sql`DELETE FROM shared_price_contribution_queue WHERE enqueued_at < now()`;
  allUserIds.length = 0;
  allBudgetIds.length = 0;
});

describe('a size that leaves the budget (R14 / B10)', () => {
  test('a TYPED size produces no fact', async () => {
    const receiptId = await seedEligibleReceipt();
    await setSizeProvenance(receiptId, 'typed');

    const result = await run();

    // The receipt WAS processed - it is eligible in every other respect - and
    // still contributed nothing. Asserting both is what separates "the rule
    // held" from "the fixture never reached the job".
    expect(result.processed).toBe(1);
    expect(result.factsInserted).toBe(0);
    expect((await factsForSharer()).length).toBe(0);
  });

  test('a REMEMBERED size produces no fact', async () => {
    // A remembered value's real origin is whatever the record it came from
    // held, and a typed size laundered through the memory is exactly the leak
    // the allow list exists to stop.
    const receiptId = await seedEligibleReceipt();
    await setSizeProvenance(receiptId, 'remembered');

    const result = await run();

    expect(result.processed).toBe(1);
    expect(result.factsInserted).toBe(0);
    expect((await factsForSharer()).length).toBe(0);
  });

  test('a CAMERA-READ size does produce a fact', async () => {
    const receiptId = await seedEligibleReceipt();
    await setSizeProvenance(receiptId, 'camera_read');

    const result = await run();

    expect(result.factsInserted).toBe(1);
    const facts = (await factsForSharer()) as Array<Record<string, unknown>>;
    expect(facts.length).toBe(1);
    expect(facts[0].product_canonical).toBe('milk');
    // Normalized to the canonical unit before it left, as it always was:
    // $3.00/gal -> ~2.34 cents per fluid ounce.
    expect(facts[0].unit).toBe('floz');
    expect(Number(facts[0].unit_price)).toBeCloseTo(300 / 128, 2);
  });

  test('the size every writer stores today still contributes', async () => {
    // THE REGRESSION GUARD. `insertLineItems` is the single write path for a
    // line's measure and it stores the parse's read of the receipt photograph,
    // which migration 140 defaults to `model_guessed`. Nothing sets the column
    // here: the seed goes in exactly as production writes it. A predicate
    // tightened to something no writer produces would empty the pool without a
    // single other test noticing, and this is the one that notices.
    const receiptId = await seedEligibleReceipt();

    const [line] = (await sql`
      SELECT size_provenance FROM receipt_line_items
      WHERE receipt_id = ${receiptId}::uuid
    `) as Array<{ size_provenance: string }>;
    expect(line.size_provenance).toBe('model_guessed');

    const result = await run();
    expect(result.factsInserted).toBe(1);
    expect((await factsForSharer()).length).toBe(1);
  });

  test('every stored origin lands on the side the rule says it does', async () => {
    // Total over the enum as the database holds it, so an origin added later is
    // caught here rather than inheriting an eligibility nobody argued for. The
    // one omission is `decoder_verified`, which the schema refuses outright
    // (asserted in its own case below).
    const stored = (await sql`
      SELECT unnest(enum_range(NULL::receipt_fact_provenance))::text AS value
    `) as Array<{ value: string }>;
    const origins = stored
      .map((row) => row.value)
      .filter((value) => value !== 'decoder_verified');
    expect(origins.sort()).toEqual([
      'camera_read',
      'model_guessed',
      'remembered',
      'typed',
    ]);

    for (const origin of origins) {
      const receiptId = await seedEligibleReceipt();
      await setSizeProvenance(receiptId, origin as receipt_fact_provenance);
      await run();
      const expected = (
        CONTRIBUTABLE_SIZE_PROVENANCES as readonly string[]
      ).includes(origin)
        ? 1
        : 0;
      expect({
        origin,
        facts: (await factsForSharer()).length,
      }).toEqual({ origin, facts: expected });
      await sql`
        DELETE FROM shared_price_facts
        WHERE contributor_key = ${contributorKey(sharerId, TEST_SECRET)}
      `;
    }
  });
});

describe('what the schema itself refuses (migration 140)', () => {
  test('a size can never claim the decoder read it', async () => {
    // A decoder returns a key and a check digit, never how much is in the
    // package (B1), and the strongest word in the vocabulary is the one a write
    // bug would most like to claim.
    const receiptId = await seedEligibleReceipt();
    await expect(
      setSizeProvenance(receiptId, 'decoder_verified'),
    ).rejects.toThrow(/receipt_line_items_size_provenance/);
  });

  test('the column is stated for every row, with the default every writer gets', async () => {
    // NOT NULL is what stops "nobody said" from becoming a third, unhandled
    // answer at the boundary; the default is what makes the existing writers -
    // none of which names this column - store something TRUE.
    const [column] = (await sql`
      SELECT is_nullable, column_default, data_type, udt_name
      FROM information_schema.columns
      WHERE table_schema = 'public'
        AND table_name = 'receipt_line_items'
        AND column_name = 'size_provenance'
    `) as Array<Record<string, string | null>>;
    expect(column).toBeDefined();
    expect(column.is_nullable).toBe('NO');
    expect(column.udt_name).toBe('receipt_fact_provenance');
    expect(column.column_default).toBe(
      "'model_guessed'::receipt_fact_provenance",
    );
  });
});

describe('no photograph can reach the pool (R14 / B7)', () => {
  test('shared_price_facts has no column that could hold an image reference', async () => {
    // BY SCHEMA, not by the current job's restraint: the facts table is
    // asserted column by column, so adding somewhere for a photo path to live
    // reddens this before any code could write one.
    const columns = (
      (await sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'shared_price_facts'
        ORDER BY column_name
      `) as Array<{ column_name: string }>
    ).map((row) => row.column_name);

    expect(columns).toEqual([
      'city',
      'contributor_key',
      'country',
      'created_at',
      'currency',
      'id',
      'postal',
      'product_canonical',
      'receipt_key',
      'state',
      'taxonomy_version',
      'unit',
      'unit_price',
      'week',
    ]);
    for (const column of columns) {
      expect(column).not.toMatch(/photo|image|object_path|thumb|url|path/);
    }
  });

  test('a receipt line has nowhere to carry a photograph either', async () => {
    // The job's only other source. The photo path lives on
    // `receipt_product_records` (migration 136), which this job never joins,
    // and the line table has no column of its own that could smuggle one.
    const columns = (
      (await sql`
        SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'receipt_line_items'
      `) as Array<{ column_name: string }>
    ).map((row) => row.column_name);

    for (const column of columns) {
      expect(column).not.toMatch(/photo|image|object_path|thumb/);
    }
  });
});
