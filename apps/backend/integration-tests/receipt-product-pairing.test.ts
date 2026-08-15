/**
 * What a store's printed shorthand may be paired with, proved against a real
 * Postgres (barcode identity milestone, slice A.3, migration 137, requirement
 * R4, decisions B1, B3, B4, B5, B14).
 *
 * The pairing is the reason this milestone pays off at all. Five of the six
 * sampled chains print no barcode on the receipt, so a scanned package helps
 * the NEXT receipt only if the fact "at this merchant, `GW ORG L/S BLK BNS` IS
 * trade item 00040822346130" is recorded and can be looked up again (B3, R4).
 * Everything below is a property of the SCHEMA, because these are the rules a
 * future write path cannot be trusted to remember:
 *
 *   - the key is `(owner, merchant_normalized, abbreviation)`, whole, and in
 *     one spelling - a key stored a second way matches nothing on the next
 *     receipt while looking perfectly correct in the row;
 *   - it points at a trade item the SAME owner holds, never at another owner's
 *     record and never at a GTIN no record exists for;
 *   - one label resolves to ONE trade item per owner, so a later scan corrects
 *     the pairing rather than adding a rival to it;
 *   - exactly one owner per row (R2, B4/B5);
 *   - a pairing is decoded, typed or carried over - never read off a photo by a
 *     model, because a wrong pairing resolves every later receipt from that
 *     merchant to the wrong product, silently (B1).
 *
 * NOTHING HERE INVENTS A READ. R4's acceptance test - scan once, parse a second
 * receipt from the same merchant, and assert the line resolves with NO second
 * scan - runs against the repository and the parse path, and it is slice A.5's.
 * A DB-direct test cannot reach either, and a resolution query written HERE
 * would be a query no production path emits: passing it would prove only that
 * Postgres returned the rows this file had just handed it, and it would keep
 * passing after the real read was written differently. So "the link resolves"
 * is proved the two ways the schema actually decides it - the link is DECLARED
 * (a composite foreign key into the owner's own record, read back out of
 * `pg_constraint`) and it is LIVE (the pairing follows exactly the record it
 * names when that record goes) - and every other assertion is a row the
 * database REFUSED, named by the constraint that refused it.
 *
 * DB-direct (no repository, no HTTP) on purpose, matching
 * `receipt-product-record.test.ts`: the subject is the constraint.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { normalizeReceiptLineAbbreviation } from '@my-eb-app/shared';
import { normalizeMerchantString } from '../src/services/compare-budget.deterministic';
import { sql } from '../src/db/config';

const RUN_ID = randomUUID().slice(0, 8);

/**
 * Sabra Roasted Pine Nut Hummus, the milestone's worked example, in the
 * canonical 14-digit form migrations 136 and 137 both store. The register
 * prints the UPC-A `040822346130`.
 */
const SABRA_8OZ = '00040822346130';
/** The 16 oz tub: a different trade item, the SAME product name (B2). */
const SABRA_16OZ = '00040822346147';

/** Two merchants, spelled the way `normalizeMerchantString` spells them. */
const PUBLIX = normalizeMerchantString('Publix Super Markets');
const TARGET = normalizeMerchantString('Target');

/**
 * The label Publix prints for the beans, derived the way every write path
 * derives it rather than typed in as a string: if the shared normalizer emitted
 * a different spelling, these tests would key on a value production never
 * produces.
 */
const BEANS = normalizeReceiptLineAbbreviation(
  'GW ORG L/S BLK BNS        1.29 F',
)!;

let userId: string;
let otherUserId: string;
let budgetId: string;

interface PairingRow {
  owner_user_id?: string | null;
  owner_budget_id?: string | null;
  merchant_normalized?: string | null;
  abbreviation?: string | null;
  gtin?: string;
  pairing_provenance?: string;
}

/**
 * A field of the row under test, keeping an EXPLICIT null distinct from an
 * omitted field: `?? fallback` would quietly turn "the caller passed null" -
 * the half-set key case - into the default value, and pass the very test it
 * exists to fail.
 */
function field<K extends keyof PairingRow>(
  row: PairingRow,
  key: K,
  fallback: PairingRow[K],
): PairingRow[K] {
  return key in row ? row[key] : fallback;
}

/** Insert one pairing exactly as given, returning nothing on success. */
async function insertPairing(row: PairingRow): Promise<void> {
  await sql`
    INSERT INTO receipt_product_pairings
      (owner_user_id, owner_budget_id, merchant_normalized, abbreviation,
       gtin, pairing_provenance)
    VALUES (
      ${field(row, 'owner_user_id', userId) ?? null},
      ${field(row, 'owner_budget_id', null) ?? null},
      ${field(row, 'merchant_normalized', PUBLIX) ?? null},
      ${field(row, 'abbreviation', BEANS) ?? null},
      ${row.gtin ?? SABRA_8OZ},
      ${row.pairing_provenance ?? 'decoder_verified'}
    )
  `;
}

/** The error a rejected insert produced, or null when Postgres accepted it. */
async function rejectionFor(row: PairingRow): Promise<string | null> {
  try {
    await insertPairing(row);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/**
 * Postgres refused this row, and refused it on the constraint that DESCRIBES
 * the defect rather than on another one that happens to fire first - the lesson
 * migration 136's size-provenance CHECK taught, where a test asserting only
 * "the insert failed" passed while the row failed for the wrong reason. Naming
 * the constraint is also what makes dropping it a RED test rather than a
 * different generic error.
 *
 * A row that was ACCEPTED reports itself in the failure instead of blowing up
 * inside `toContain` on a null and hiding which row got through.
 */
async function expectRefusedBy(
  row: PairingRow,
  constraint: string,
): Promise<void> {
  const rejection = await rejectionFor(row);
  expect(rejection ?? `ACCEPTED: ${JSON.stringify(row)}`).toContain(constraint);
}

/** Postgres stored this row. */
async function expectStored(row: PairingRow): Promise<void> {
  expect(await rejectionFor(row)).toBeNull();
}

/**
 * The product record a pairing must point at. A pairing without one is refused
 * by the foreign key, so every test expecting an accepted pairing gives its
 * owner the trade item first - which is the order a scan writes them in.
 */
async function giveRecord(
  owner: { user?: string; budget?: string },
  gtin: string,
): Promise<void> {
  await sql`
    INSERT INTO receipt_product_records
      (owner_user_id, owner_budget_id, gtin, gtin_provenance)
    VALUES (
      ${owner.user ?? null}, ${owner.budget ?? null},
      ${gtin}, 'decoder_verified'
    )
    ON CONFLICT DO NOTHING
  `;
}

async function clearAll(): Promise<void> {
  // Pairings cascade from the record they point at, so clearing the records
  // clears them too; deleting them explicitly first keeps a failure legible
  // rather than making it look like a cascade bug.
  await sql`
    DELETE FROM receipt_product_pairings
    WHERE owner_budget_id = ${budgetId}::uuid
       OR owner_user_id IN (${userId}::uuid, ${otherUserId}::uuid)
  `;
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${budgetId}::uuid
       OR owner_user_id IN (${userId}::uuid, ${otherUserId}::uuid)
  `;
}

/** How many pairings this file's owners hold right now. */
async function pairingCount(): Promise<number> {
  const [row] = await sql<Array<{ n: string }>>`
    SELECT count(*)::text AS n FROM receipt_product_pairings
    WHERE owner_budget_id = ${budgetId}::uuid
       OR owner_user_id IN (${userId}::uuid, ${otherUserId}::uuid)
  `;
  return Number(row!.n);
}

/**
 * A constraint as the LIVE database defines it. Throws when it is missing or
 * renamed, so a rule that vanished is a failure rather than an empty string
 * that satisfies every assertion below by vacuity.
 */
async function constraintDef(name: string): Promise<string> {
  const rows = await sql<Array<{ def: string }>>`
    SELECT pg_get_constraintdef(oid) AS def
    FROM pg_constraint WHERE conname = ${name}
  `;
  if (rows.length !== 1) {
    throw new Error(`${name} not found - the rule it carries is unenforced`);
  }
  return rows[0]!.def;
}

/** The provenance values a live CHECK constraint accepts, sorted. */
async function provenanceValuesOf(name: string): Promise<string[]> {
  const def = await constraintDef(name);
  const values = (def.match(/'[^']*'/g) ?? []).map((quoted) =>
    quoted.slice(1, -1),
  );
  if (values.length === 0) {
    throw new Error(`no provenance values in constraint: ${def}`);
  }
  return [...new Set(values)].sort();
}

beforeAll(async () => {
  userId = randomUUID();
  otherUserId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email) VALUES
      (${userId}, ${`firebase_${userId}`}, ${`pairing-a-${RUN_ID}@example.com`}),
      (${otherUserId}, ${`firebase_${otherUserId}`},
       ${`pairing-b-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Product pairings ${RUN_ID}`}, 'USD')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${otherUserId})`;
});

describe('receipt_product_pairings: the label is LINKED to a trade item (R4, B3)', () => {
  test("the link is declared as a whole key into the owner's own records, and it cascades", async () => {
    // The link A.5 resolves on, asserted where it is actually decided. Both
    // halves matter and each fails a different way if it is dropped: the
    // (owner, gtin) pair is what stops a pairing pointing into somebody else's
    // records, and the cascade is what stops it outliving the record it names.
    //
    // ON UPDATE CASCADE was added to the USER key by migration 139 (C.3) and is
    // load-bearing, not decoration. Deleting an account clears the record's
    // owner_user_id, which is an UPDATE to a key this constraint REFERENCES; the
    // default NO ACTION refused it and the whole account deletion failed. The
    // budget key needs none, because nothing updates a budget's ownership in
    // place, so the two are deliberately not symmetrical.
    expect(
      await constraintDef('receipt_product_pairings_user_record_fkey'),
    ).toBe(
      'FOREIGN KEY (owner_user_id, gtin) REFERENCES receipt_product_records(owner_user_id, gtin) ON UPDATE CASCADE ON DELETE CASCADE',
    );
    expect(
      await constraintDef('receipt_product_pairings_budget_record_fkey'),
    ).toBe(
      'FOREIGN KEY (owner_budget_id, gtin) REFERENCES receipt_product_records(owner_budget_id, gtin) ON DELETE CASCADE',
    );
  });

  test('a pairing for a trade item nobody has a record of is refused', async () => {
    await clearAll();
    // A pairing that resolves to nothing is a promise the read cannot keep.
    await expectRefusedBy({}, 'receipt_product_pairings_user_record_fkey');
  });

  test("a pairing never points at another owner's record", async () => {
    await clearAll();
    // The budget holds the trade item; the PERSON does not. A user-owned
    // pairing pointing at it would resolve a personal line into the budget's
    // record - and the same shape one step over would resolve a shared budget's
    // line into somebody's private record, which is the boundary B4 and B5
    // draw.
    await giveRecord({ budget: budgetId }, SABRA_8OZ);
    await expectRefusedBy({}, 'receipt_product_pairings_user_record_fkey');

    // The same in the other direction: another PERSON's record is not mine.
    await giveRecord({ user: otherUserId }, SABRA_16OZ);
    await expectRefusedBy(
      { gtin: SABRA_16OZ },
      'receipt_product_pairings_user_record_fkey',
    );
    // A budget-owned pairing may not reach into a person's records either.
    await expectRefusedBy(
      { owner_user_id: null, owner_budget_id: budgetId, gtin: SABRA_16OZ },
      'receipt_product_pairings_budget_record_fkey',
    );

    // ... and each owner's pairing for its OWN record stores.
    await expectStored({ owner_user_id: null, owner_budget_id: budgetId });
    await expectStored({ owner_user_id: otherUserId, gtin: SABRA_16OZ });
  });

  test('the pairing follows the record it names, and only that one', async () => {
    await clearAll();
    // Three records carrying the SAME two GTINs across two owners, so a link
    // that ignored the owner half, or ignored the GTIN half, would take the
    // wrong pairing with it and be caught here rather than in production.
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ user: userId }, SABRA_16OZ);
    await giveRecord({ user: otherUserId }, SABRA_8OZ);
    await insertPairing({});
    await insertPairing({ merchant_normalized: TARGET, gtin: SABRA_16OZ });
    await insertPairing({ owner_user_id: otherUserId });
    expect(await pairingCount()).toBe(3);

    // Another person's record for the same trade item is not the one my
    // pairing names.
    await sql`
      DELETE FROM receipt_product_records
      WHERE owner_user_id = ${otherUserId}::uuid AND gtin = ${SABRA_8OZ}
    `;
    expect(await pairingCount()).toBe(2);

    // Mine goes when MY record for that trade item goes - and my other pairing,
    // which names the 16 oz tub, stays.
    await sql`
      DELETE FROM receipt_product_records
      WHERE owner_user_id = ${userId}::uuid AND gtin = ${SABRA_8OZ}
    `;
    const [remaining] = await sql<Array<{ gtin: string }>>`
      SELECT gtin FROM receipt_product_pairings
      WHERE owner_user_id = ${userId}::uuid
    `;
    expect(remaining?.gtin).toBe(SABRA_16OZ);
    expect(await pairingCount()).toBe(1);
  });
});

describe('receipt_product_pairings: half a key looks nothing up', () => {
  test('neither half of the key may be absent', async () => {
    // Migration 134 needed a both-or-neither CHECK because the name memory also
    // holds rows keyed on a printed CODE, for which merchant and abbreviation
    // are legitimately absent. This table has one key and one only, so half of
    // it is not a weaker row - it is a row nothing can ever read back - and
    // NOT NULL says so in the strongest form available. A receipt whose
    // merchant did not parse records no pairing at all (I5).
    const nullable = await sql<Array<{ attname: string }>>`
      SELECT attname FROM pg_attribute
      WHERE attrelid = 'receipt_product_pairings'::regclass
        AND attname IN ('merchant_normalized', 'abbreviation', 'gtin')
        AND NOT attisdropped
        AND NOT attnotnull
    `;
    expect(nullable.map((column) => column.attname)).toEqual([]);
  });

  test('a missing merchant is refused by the column itself', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    const rejection = await rejectionFor({ merchant_normalized: null });
    expect(rejection ?? 'ACCEPTED a pairing with no merchant').toContain(
      'merchant_normalized',
    );
    expect(rejection).toContain('not-null constraint');
  });

  test('a missing abbreviation is refused by the column itself', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    const rejection = await rejectionFor({ abbreviation: null });
    expect(rejection ?? 'ACCEPTED a pairing with no abbreviation').toContain(
      'abbreviation',
    );
    expect(rejection).toContain('not-null constraint');
  });

  test('a blank half of the key is refused too', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    // An empty string is not a key: an empty merchant would put every store in
    // one namespace, and an empty abbreviation would match every line whose
    // printed text normalized away.
    for (const row of [
      { merchant_normalized: '' },
      { abbreviation: '' },
      { merchant_normalized: '   ' },
      { abbreviation: '   ' },
    ]) {
      await expectRefusedBy(row, 'receipt_product_pairings_key_shape');
    }
  });
});

describe('receipt_product_pairings: one label, one spelling', () => {
  test('a second spelling of the same label is refused', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    // Each of these is the SAME label written another way. A column that
    // accepted them would resolve a line to whichever spelling was written
    // first and miss the rest: one product read as several, which is migration
    // 136's canonical-GTIN argument applied to a text key.
    for (const abbreviation of [
      BEANS.toLowerCase(),
      `${BEANS} `,
      ` ${BEANS}`,
      BEANS.replace(' ', '  '),
      BEANS.replace(' ', '\t'),
      BEANS.replace(' ', '\n'),
      'Gw Org L/S Blk Bns',
    ]) {
      await expectRefusedBy(
        { abbreviation },
        'receipt_product_pairings_key_shape',
      );
    }
    for (const merchantNormalized of [
      PUBLIX.toLowerCase(),
      `${PUBLIX}  MARKET`,
      ` ${PUBLIX}`,
    ]) {
      await expectRefusedBy(
        { merchant_normalized: merchantNormalized },
        'receipt_product_pairings_key_shape',
      );
    }
  });

  test('every spelling the shared normalizers produce is accepted', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    // The dangerous direction, and the one a list restated in this file could
    // never catch: a value the production write path really produces but this
    // column refuses would fail a scan outright. So the walk runs printed lines
    // from all six sampled chains - Walmart's code and trailing mark, Target's
    // leading item number and currency symbol, AutoZone's `#` part number,
    // Publix's two marks, a weighed line, a multi-buy - through the SAME
    // functions the write path calls, against the LIVE constraint.
    const printed = [
      'SBR 8OZ PN     040822346130 F       2.97 N',
      'DISPSTORBAGS   194346136460         2.96 X',
      'HONEST KIDS STRWBY        4.49 T F',
      'HK BERRY LMNDE 8PK        4.49 T F',
      'ORG MINI SWT PEPPERS      5.24',
      'TFM HLF HLF 16OZ          2.49 F',
      '017021939     MSC PEASANT    T   $19.99',
      '284110818     SRGNTO SLICE   FN  $3.39',
      '#000773173 ARMY-STAR-SL        19.99 P',
      '2.34 LB @ 0.58 /LB BANANAS 1.36',
      'QTY 2 @ 3.97 CHEESEBURGER 7.94',
      'TIDE 92 OZ 5.99 11.97',
    ];
    const merchants = [
      'Publix Super Markets',
      "Trader Joe's #123",
      'THE FRESH MARKET',
      '  sprouts   farmers market  ',
      'H-E-B',
    ];
    for (const [index, line] of printed.entries()) {
      const abbreviation = normalizeReceiptLineAbbreviation(line);
      expect(abbreviation).not.toBeNull();
      await expectStored({
        abbreviation: abbreviation!,
        merchant_normalized: normalizeMerchantString(
          merchants[index % merchants.length]!,
        ),
      });
    }
  });

  test('the till printing the line differently next visit is the SAME key', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await insertPairing({});

    // Why the pairing is keyed on the abbreviation at all: on the second visit
    // two were rung up at a new price, so the count column and both money
    // columns differ - and the key must not. Proved twice over, because either
    // half alone is weak: the shared normalizer derives the same string, and
    // the DATABASE agrees it is the same key by refusing to store it beside the
    // first. A key that had drifted would sail through the second insert.
    const nextVisit = normalizeReceiptLineAbbreviation(
      '2 GW ORG L/S BLK BNS      1.39  2.78 F',
    );
    expect(nextVisit).toBe(BEANS);
    await expectRefusedBy(
      { abbreviation: nextVisit! },
      'receipt_product_pairings_user_label_unique',
    );
  });
});

describe('receipt_product_pairings: one label, one trade item, per owner', () => {
  test('a second trade item for the same label is refused', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ user: userId }, SABRA_16OZ);
    await insertPairing({});
    // A label resolving to two trade items resolves to neither, so the unique
    // key is over the key alone and not over the key plus the GTIN.
    await expectRefusedBy(
      { gtin: SABRA_16OZ },
      'receipt_product_pairings_user_label_unique',
    );

    // The key is doubled once per owner (migration 135's shape), so the budget
    // half carries the same rule and needs its own proof: the user constraint
    // never constrains a budget-owned row, whose `owner_user_id` is NULL.
    await giveRecord({ budget: budgetId }, SABRA_8OZ);
    await giveRecord({ budget: budgetId }, SABRA_16OZ);
    const asBudget = { owner_user_id: null, owner_budget_id: budgetId };
    await expectStored(asBudget);
    await expectRefusedBy(
      { ...asBudget, gtin: SABRA_16OZ },
      'receipt_product_pairings_budget_label_unique',
    );
  });

  test('a later scan CORRECTS the pairing on that same key', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ user: userId }, SABRA_16OZ);
    await insertPairing({});
    // The conflict target A.5 upserts on. Naming a key no unique constraint
    // covers is an ERROR in Postgres, so this pins that the correction has a
    // target at all - and the count pins that correcting REPLACES rather than
    // adding a rival the next read would have to choose between.
    await sql`
      INSERT INTO receipt_product_pairings
        (owner_user_id, merchant_normalized, abbreviation, gtin,
         pairing_provenance)
      VALUES (${userId}::uuid, ${PUBLIX}, ${BEANS}, ${SABRA_16OZ},
              'decoder_verified')
      ON CONFLICT (owner_user_id, merchant_normalized, abbreviation)
      DO UPDATE SET gtin = EXCLUDED.gtin,
                    pairing_provenance = EXCLUDED.pairing_provenance
    `;
    expect(await pairingCount()).toBe(1);
  });

  test('the same label at two merchants is two pairings', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ user: userId }, SABRA_16OZ);
    await insertPairing({});
    // An abbreviation means something only at the register that printed it
    // (D-075), so the merchant is part of the key rather than a filter over it.
    await expectStored({ merchant_normalized: TARGET, gtin: SABRA_16OZ });
    expect(await pairingCount()).toBe(2);
  });

  test('one trade item may carry many labels', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await insertPairing({});
    // A register reprints its own shorthand over time, and two chains never
    // print the same one, so this direction is deliberately unconstrained.
    await expectStored({ abbreviation: 'GW ORG LS BLACK BEANS' });
    expect(await pairingCount()).toBe(2);
  });
});

describe('receipt_product_pairings: exactly one owner (R2, B4/B5)', () => {
  test('a row owned by both, or by neither, is refused', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ budget: budgetId }, SABRA_8OZ);
    // Owned by both, the row would make "whose pairing is this" a question with
    // two answers, and either owner's departure ambiguous. Owned by neither, it
    // is unreachable.
    await expectRefusedBy(
      { owner_user_id: userId, owner_budget_id: budgetId },
      'receipt_product_pairings_one_owner',
    );
    await expectRefusedBy(
      { owner_user_id: null, owner_budget_id: null },
      'receipt_product_pairings_one_owner',
    );
  });

  test('a person and a budget may pair the same label at the same store', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    await giveRecord({ budget: budgetId }, SABRA_8OZ);
    // NULLs compare as distinct in a unique index, so this is the ordinary case
    // rather than a conflict: it is what a scan made inside a shared budget
    // writes, and what A.5's precedence read (the person's row wins) needs to
    // exist before it can choose between them.
    await expectStored({});
    await expectStored({ owner_user_id: null, owner_budget_id: budgetId });
    expect(await pairingCount()).toBe(2);
  });

  test("a budget's pairings go with the budget, a person's with the person", async () => {
    await clearAll();
    const goingBudgetId = randomUUID();
    const goingUserId = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${goingBudgetId}, ${`Leaving ${RUN_ID}`}, 'USD')
    `;
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${goingUserId}, ${`firebase_${goingUserId}`},
              ${`pairing-c-${RUN_ID}@example.com`})
    `;
    await giveRecord({ budget: goingBudgetId }, SABRA_8OZ);
    await giveRecord({ user: goingUserId }, SABRA_8OZ);
    await insertPairing({
      owner_user_id: null,
      owner_budget_id: goingBudgetId,
    });
    await insertPairing({ owner_user_id: goingUserId });

    // Neither owner column carries a foreign key of its own: the composite key
    // already requires a record owned by that same owner, and that record
    // cascades from the person and from the budget. This is the chain the
    // guarantee rests on, so it is asserted rather than assumed.
    await sql`DELETE FROM budgets WHERE id = ${goingBudgetId}`;
    await sql`DELETE FROM users WHERE id = ${goingUserId}`;
    const [row] = await sql<Array<{ n: string }>>`
      SELECT count(*)::text AS n FROM receipt_product_pairings
      WHERE owner_budget_id = ${goingBudgetId}::uuid
         OR owner_user_id = ${goingUserId}::uuid
    `;
    expect(Number(row!.n)).toBe(0);
  });
});

describe('receipt_product_pairings: the GTIN is the canonical form (migration 136)', () => {
  test('a code as decoded, unpadded, is refused on its SHAPE', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    // The foreign key would refuse these anyway, since no record can hold one -
    // but failing on the shape says WHY, and keeps the pairing and the record
    // from ever keying one trade item two ways.
    for (const gtin of ['040822346130', '0040822346130', '00000000000000']) {
      await expectRefusedBy({ gtin }, 'receipt_product_pairings_gtin_shape');
    }
  });

  test('the pairing and the record state the SAME shape rule', async () => {
    // One rule about one kind of value, in two places because the pairing is
    // written by callers that never touch the record table. Compared against
    // each other rather than against a copy of the regex written here, which
    // would only prove the copy agrees with itself.
    expect(await constraintDef('receipt_product_pairings_gtin_shape')).toBe(
      (await constraintDef('receipt_product_records_gtin_shape')).replace(
        'receipt_product_records',
        'receipt_product_pairings',
      ),
    );
  });
});

describe('receipt_product_pairings: how a pairing may have been learned (B1)', () => {
  test('a model-read or camera-read pairing is refused', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    // A transposed digit is a valid-LOOKING key for somebody else's product,
    // and as a PAIRING it is worse than on the record: it keeps resolving every
    // later receipt from this merchant to the wrong trade item, silently.
    for (const provenance of ['camera_read', 'model_guessed']) {
      await expectRefusedBy(
        { pairing_provenance: provenance },
        'receipt_product_pairings_origin',
      );
    }
  });

  test('a decoded, typed or carried-over pairing stores', async () => {
    await clearAll();
    await giveRecord({ user: userId }, SABRA_8OZ);
    for (const [index, provenance] of [
      'decoder_verified',
      'typed',
      'remembered',
    ].entries()) {
      await expectStored({
        abbreviation: `${BEANS} ${index}`,
        pairing_provenance: provenance,
      });
    }
  });

  test('the pairing and the record answer "where did this GTIN come from" the same way', async () => {
    // Two constraints, one rule, and the rule is B1's. Read BOTH out of
    // `pg_constraint` and compare: restating either list here would prove only
    // that the restatement agrees with itself, while widening one of the two in
    // SQL - the way this rule really drifts - would leave that untouched.
    const [pairing, record] = await Promise.all([
      provenanceValuesOf('receipt_product_pairings_origin'),
      provenanceValuesOf('receipt_product_records_gtin_origin'),
    ]);
    expect(pairing).toEqual(record);
    expect(pairing).toEqual(['decoder_verified', 'remembered', 'typed']);
  });
});

describe('receipt_product_pairings: the runtime role can use it', () => {
  test('db_owner owns the table and db_app has CRUD on it', async () => {
    // The repository rule every migration here follows. Without the grant the
    // table exists and every scan fails at runtime with a permission error,
    // which no schema assertion above would catch.
    const [ownership] = await sql<Array<{ owner: string }>>`
      SELECT pg_get_userbyid(relowner) AS owner
      FROM pg_class WHERE oid = 'receipt_product_pairings'::regclass
    `;
    expect(ownership!.owner).toBe('db_owner');

    const [grants] = await sql<
      Array<{
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
      }>
    >`
      SELECT
        has_table_privilege('db_app', 'receipt_product_pairings', 'SELECT') AS can_select,
        has_table_privilege('db_app', 'receipt_product_pairings', 'INSERT') AS can_insert,
        has_table_privilege('db_app', 'receipt_product_pairings', 'UPDATE') AS can_update,
        has_table_privilege('db_app', 'receipt_product_pairings', 'DELETE') AS can_delete
    `;
    expect(grants).toEqual({
      can_select: true,
      can_insert: true,
      can_update: true,
      can_delete: true,
    });
  });
});
