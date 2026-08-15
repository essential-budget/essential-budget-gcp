/**
 * What a product record may hold, proved against a real Postgres (barcode
 * identity milestone, slice A.2, migration 136, requirement R1, decisions B1,
 * B2, B4, B5).
 *
 * `receipt_product_names` answers what a person CALLS the thing on a line.
 * `receipt_product_records` answers a different question - what trade item
 * 040822346130 IS - and the milestone states several rules about it that only
 * hold if the SCHEMA holds them, because every later slice writes here:
 *
 *   - the size is three typed columns and never a phrase, so an 8 oz and a
 *     16 oz jar share one name and differ only in their size (R1, B2);
 *   - every stored fact carries where it came from, because the rules about
 *     what may leave a budget (B10) and what a photo check may raise (B11) are
 *     stated in terms of the origin, not the value;
 *   - a GTIN is decoded and check-digit-verified, or typed deliberately, and is
 *     never read off a photograph by a model, because a transposed digit is a
 *     valid-looking key for somebody else's product (B1);
 *   - it is stored in ONE representation, the canonical 14-digit form, so
 *     `UNIQUE (owner, gtin)` means one record per TRADE ITEM rather than one
 *     per spelling of its barcode (migration 136, section 5);
 *   - exactly one owner per row, the same shape migration 135 gave the name
 *     memory (R2, B4/B5).
 *
 * These assert what the DATABASE refuses, not what a caller remembers to do. A
 * constraint is the only form of those rules that a future write path cannot
 * skip. What they deliberately do NOT say is which rows a scan or a correction
 * actually WRITES - that is a property of the repository, and slice A.5's
 * acceptance test against it (the same division A.1 recorded and for the same
 * reason: a test that inserts its own row and reads it back proves only that
 * Postgres stored what this file handed it).
 *
 * DB-direct (no repository, no HTTP) on purpose, matching
 * `receipt-product-name-owner.test.ts`: the subject is the constraint.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import {
  normalizeReceiptUnit,
  toCanonicalGtin,
  toStoredProductSize,
  RECEIPT_COUNT_UNIT_TOKENS,
  RECEIPT_MEASURE_UNIT_TOKENS,
  RECEIPT_PACK_ALIASES,
  RECEIPT_UNIT_ALIASES,
  RECEIPT_UNIT_TOKENS,
} from '@my-eb-app/shared';
import { sql } from '../src/db/config';

/** One live CHECK on the table, as SQL, or a failure naming the missing rule. */
async function constraintDef(name: string): Promise<string> {
  const rows = await sql<Array<{ def: string }>>`
    SELECT pg_get_constraintdef(oid) AS def
    FROM pg_constraint
    WHERE conrelid = 'receipt_product_records'::regclass
      AND conname = ${name}
  `;
  // A renamed or dropped constraint must be a failure, never an empty set that
  // passes every assertion below by vacuity.
  if (rows.length !== 1) {
    throw new Error(`${name} not found - that rule is not being enforced`);
  }
  return rows[0]!.def;
}

/**
 * The unit tokens `receipt_product_records.size_unit` ACTUALLY accepts, read
 * back out of the live CHECK constraint.
 *
 * Restating the list in TypeScript would only prove that the restatement and
 * the module agree, which no schema change can ever falsify. Reading the
 * constraint is what makes the dangerous direction testable: a token added to
 * the SQL alone - one that stores and that no report can then price.
 */
async function acceptedUnitsFromColumn(): Promise<string[]> {
  const def = await constraintDef('receipt_product_records_size_unit_known');
  const tokens = (def.match(/'[^']*'/g) ?? []).map((quoted) =>
    quoted.slice(1, -1),
  );
  if (tokens.length === 0) {
    throw new Error(`no unit tokens in constraint: ${def}`);
  }
  return tokens;
}

/**
 * Every unit spelling the NAME constraint refuses after a number, read back out
 * of the live CHECK as regular expressions.
 *
 * The same argument as `acceptedUnitsFromColumn`, for the other vocabulary the
 * SQL states: the pattern is assembled from quoted fragments, so they are
 * concatenated back into the whole regular expression and the unit alternation
 * is taken from it. The alternatives stay PATTERNS rather than being expanded
 * into strings, because several of them are patterns in earnest
 * (`fl[.]?[[:space:]]*oz` covers three printed spellings), and expanding them
 * here would be this file guessing at what the SQL means instead of asking it.
 * `[[:space:]]` is POSIX for what JavaScript spells `\s`, and it is the only
 * class the pattern uses that JavaScript does not share.
 */
async function nameUnitPatternsFromColumn(): Promise<RegExp[]> {
  const def = await constraintDef('receipt_product_records_name_shape');
  const pattern = (def.match(/'[^']*'/g) ?? [])
    .map((quoted) => quoted.slice(1, -1))
    .join('');
  // The unit group: the alternation that begins at the first unit token. Every
  // other group in the pattern is a boundary or the number itself.
  const units = pattern.match(/\(oz\|([^)]*)\)/);
  if (!units) {
    throw new Error(`no unit alternation in name constraint: ${pattern}`);
  }
  return `oz|${units[1]!}`
    .split('|')
    .map(
      (alternative) =>
        new RegExp(
          `^(?:${alternative.replaceAll('[[:space:]]', '\\s')})$`,
          'i',
        ),
    );
}

const RUN_ID = randomUUID().slice(0, 8);

/**
 * Sabra Roasted Pine Nut Hummus, the milestone's worked example, in the
 * canonical 14-digit form the column stores. The register prints the UPC-A
 * `040822346130`; this is the same can (migration 136, section 5).
 */
const SABRA_8OZ = '00040822346130';
/** The 16 oz tub: a different trade item, the SAME product name (B2). */
const SABRA_16OZ = '00040822346147';
const PAPER_TOWELS = '00194346066780';

let userId: string;
let otherUserId: string;
let budgetId: string;

interface RecordRow {
  owner_user_id?: string | null;
  owner_budget_id?: string | null;
  gtin?: string;
  gtin_provenance?: string;
  name?: string | null;
  name_provenance?: string | null;
  size_quantity?: string | number | null;
  size_unit?: string | null;
  pack_count?: number | null;
  size_provenance?: string | null;
  photo_object_path?: string | null;
  photo_provenance?: string | null;
}

/** Insert one product record exactly as given, returning nothing on success. */
async function insertRecord(row: RecordRow): Promise<void> {
  await sql`
    INSERT INTO receipt_product_records
      (owner_user_id, owner_budget_id, gtin, gtin_provenance,
       name, name_provenance,
       size_quantity, size_unit, pack_count, size_provenance,
       photo_object_path, photo_provenance)
    VALUES (
      ${row.owner_user_id ?? null},
      ${row.owner_budget_id ?? null},
      ${row.gtin ?? SABRA_8OZ},
      ${row.gtin_provenance ?? 'decoder_verified'},
      ${row.name ?? null},
      ${row.name_provenance ?? null},
      ${row.size_quantity ?? null},
      ${row.size_unit ?? null},
      ${row.pack_count ?? null},
      ${row.size_provenance ?? null},
      ${row.photo_object_path ?? null},
      ${row.photo_provenance ?? null}
    )
  `;
}

/** The error a rejected insert produced, or null when Postgres accepted it. */
async function rejectionFor(row: RecordRow): Promise<string | null> {
  try {
    await insertRecord(row);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

/** A record owned by the test person, with the given fields laid over it. */
function mine(row: RecordRow = {}): RecordRow {
  return { owner_user_id: userId, ...row };
}

async function clearRecords(): Promise<void> {
  await sql`
    DELETE FROM receipt_product_records
    WHERE owner_budget_id = ${budgetId}::uuid
       OR owner_user_id IN (${userId}::uuid, ${otherUserId}::uuid)
  `;
}

beforeAll(async () => {
  userId = randomUUID();
  otherUserId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email) VALUES
      (${userId}, ${`firebase_${userId}`}, ${`record-a-${RUN_ID}@example.com`}),
      (${otherUserId}, ${`firebase_${otherUserId}`},
       ${`record-b-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Product records ${RUN_ID}`}, 'USD')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${otherUserId})`;
});

describe('receipt_product_records: the size is typed, never free text (R1)', () => {
  test('a free-text size is rejected by the quantity column itself', async () => {
    await clearRecords();
    // The failure mode this closes: "10 oz" stored as a phrase, which no
    // report can convert, compare or price per unit. There is no column that
    // accepts one - the quantity is numeric, so the string never lands.
    const rejection = await rejectionFor(
      mine({
        size_quantity: '10 oz',
        size_unit: 'oz',
        size_provenance: 'typed',
      }),
    );
    expect(rejection).toContain('invalid input syntax for type numeric');
  });

  test('a unit outside the app vocabulary is rejected', async () => {
    await clearRecords();
    // The accepted tokens are exactly what packages/shared receiptUnits.ts
    // normalizes TO, minus its count class. A token this column took but that
    // module could not price would be a size no report could use, which is the
    // same defect one step later.
    for (const unit of ['ounces', 'OZ', 'fl oz', '10 oz', 'pack', 'bottle']) {
      expect(
        await rejectionFor(
          mine({
            size_quantity: 10,
            size_unit: unit,
            size_provenance: 'typed',
          }),
        ),
      ).toContain('receipt_product_records_size_unit_known');
    }
    // ... and every MEASURE token that module produces is accepted.
    for (const [index, unit] of RECEIPT_MEASURE_UNIT_TOKENS.entries()) {
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(6000 + index).padStart(4, '0')}`,
            size_quantity: 10,
            size_unit: unit,
            size_provenance: 'camera_read',
          }),
        ),
      ).toBeNull();
    }
  });

  test('a COUNT is never a unit - the count token is refused outright', async () => {
    await clearRecords();
    // The fork this closes. A 12-count package has one place to be stored,
    // `pack_count`, and if the count token were also storable as a unit it
    // would have three legal shapes meaning one thing - (12, 'ea'), (pack 12),
    // and both - with the SPELLING on the package deciding which: 'ct', 'each'
    // and 'pc' normalize to 'ea' and would land in the measure columns, while
    // "12 Pack" normalizes to nothing and can only land in `pack_count`. One
    // trade item in two stored shapes is a size DISAGREEMENT to the next scan
    // (A.5 upserts one row per owner and GTIN), unresolvable to B11's
    // agreeing-photo check, and two groups to B10's cross-owner pooling. It is
    // the same defect the canonical 14-digit GTIN prevents, one column over.
    for (const [index, token] of RECEIPT_COUNT_UNIT_TOKENS.entries()) {
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(6100 + index).padStart(4, '0')}`,
            size_quantity: 12,
            size_unit: token,
            size_provenance: 'camera_read',
          }),
        ),
      ).toContain('receipt_product_records_size_unit_known');
      // ... and it is refused as the package's own count too, so the fork
      // cannot come back as (12, 'ea') beside pack_count 12.
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(6200 + index).padStart(4, '0')}`,
            size_quantity: 12,
            size_unit: token,
            pack_count: 12,
            size_provenance: 'camera_read',
          }),
        ),
      ).toContain('receipt_product_records_size_unit_known');
    }
    expect(RECEIPT_COUNT_UNIT_TOKENS.length).toBeGreaterThan(0);
  });

  test('however a 12-count package spells its count, it stores as ONE shape', async () => {
    await clearRecords();
    // The rule in the form a write path actually meets it: `toStoredProductSize`
    // routes every count spelling - the six the normalizer maps to 'ea' and the
    // pack spellings it refuses for pricing - into `pack_count`, so what is
    // stored no longer depends on what the package printed. Each spelling is
    // written under its own GTIN and the rows are then compared to each other.
    const spellings = [
      'ct',
      'cnt',
      'count',
      'ea',
      'each',
      'pc',
      'piece',
      'pieces',
      ...RECEIPT_PACK_ALIASES,
    ];
    for (const [index, spelling] of spellings.entries()) {
      const size = toStoredProductSize(12, spelling);
      expect(size).toEqual({
        sizeQuantity: null,
        sizeUnit: null,
        packCount: 12,
      });
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(6300 + index).padStart(4, '0')}`,
            size_quantity: size!.sizeQuantity,
            size_unit: size!.sizeUnit,
            pack_count: size!.packCount,
            size_provenance: 'camera_read',
          }),
        ),
      ).toBeNull();
    }

    const rows = await sql<
      Array<{
        size_quantity: string | null;
        size_unit: string | null;
        pack_count: number | null;
      }>
    >`
      SELECT size_quantity, size_unit, pack_count
      FROM receipt_product_records
      WHERE owner_user_id = ${userId}::uuid
    `;
    expect(rows).toHaveLength(spellings.length);
    // Every spelling produced the SAME row. A count that could also be a unit
    // would show up here as two shapes over one fact.
    expect(new Set(rows.map((r) => JSON.stringify(r))).size).toBe(1);
    expect(rows[0]).toEqual({
      size_quantity: null,
      size_unit: null,
      pack_count: 12,
    });

    // A measure keeps its own columns, and never becomes a count.
    expect(toStoredProductSize(12, 'fl oz')).toEqual({
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: null,
    });
    // Half an item is not a count, a single item is what NULL already says, and
    // a unit no report can price is not a measure: all three store nothing
    // rather than guessing.
    expect(toStoredProductSize(12.5, 'ct')).toBeNull();
    expect(toStoredProductSize(1, 'ct')).toBeNull();
    expect(toStoredProductSize(10, 'bottle')).toBeNull();
  });

  test('every unit the column accepts is one the shared module can price', async () => {
    // The vocabulary lives in two places by necessity - a CHECK constraint
    // cannot import TypeScript - so this is what stops the two from drifting.
    // It reads the LIVE constraint, because the direction that matters is a
    // token added to the SQL and nowhere else: that size would store and then
    // no report could convert it to a canonical rate. Asserting over a list
    // restated in this file would prove only that the restatement agrees with
    // the module, and no schema change could ever falsify it.
    const columnUnits = await acceptedUnitsFromColumn();

    // Neither side may hold a token the other does not. The column's set is
    // deliberately NARROWER than everything the module emits: it is the MEASURE
    // tokens, because a count of items belongs in `pack_count` and may not have
    // a second home here (the test above).
    expect(new Set(columnUnits)).toEqual(new Set(RECEIPT_MEASURE_UNIT_TOKENS));
    for (const token of RECEIPT_COUNT_UNIT_TOKENS) {
      expect(columnUnits).not.toContain(token);
    }
    // ... and the split is a PARTITION, so a count unit added to the shared
    // module in future cannot quietly go missing from both sides of it: it
    // either stays a count (and stays out of this column) or it is a measure
    // (and this assertion demands the SQL gain it).
    expect(
      new Set([...RECEIPT_MEASURE_UNIT_TOKENS, ...RECEIPT_COUNT_UNIT_TOKENS]),
    ).toEqual(new Set(RECEIPT_UNIT_TOKENS));
    expect(
      RECEIPT_MEASURE_UNIT_TOKENS.filter((token) =>
        RECEIPT_COUNT_UNIT_TOKENS.includes(token),
      ),
    ).toEqual([]);
    // Every accepted token is the module's OWN canonical output, not merely an
    // alias it tolerates on the way in ('gallon' resolves, but a stored
    // 'gallon' would be a token no price basis is keyed on), and none of them
    // is a count.
    for (const unit of columnUnits) {
      expect(normalizeReceiptUnit(unit)?.token).toBe(unit);
      expect(normalizeReceiptUnit(unit)?.class).not.toBe('count');
    }
    // And the aliases a receipt actually prints resolve INTO that set, so a
    // caller that normalizes before writing always lands on a token this column
    // takes.
    for (const [printed, token] of [
      ['ounce', 'oz'],
      ['pounds', 'lb'],
      ['GALLON', 'gal'],
      ['fl. oz', 'floz'],
      ['litres', 'l'],
    ] as const) {
      expect(normalizeReceiptUnit(printed)?.token).toBe(token);
      expect(columnUnits).toContain(token);
    }
    // A count spelling still resolves - it is a real unit to the pricing side -
    // but it resolves to a token this column does not take, which is what sends
    // "12 each" to `pack_count` instead.
    expect(normalizeReceiptUnit('each')?.token).toBe('ea');
    expect(columnUnits).not.toContain('ea');
    // The tokens the module deliberately refuses are the ones a drifting CHECK
    // would most likely gain: a pack of unknown size is not comparable per
    // item, so 'pk' must be unpriceable AND unstorable.
    for (const refused of ['pk', 'pack', 'tbsp']) {
      expect(normalizeReceiptUnit(refused)).toBeNull();
      expect(columnUnits).not.toContain(refused);
    }
  });

  test('half a size is not a size', async () => {
    await clearRecords();
    // A bare number means nothing without its unit, and a unit means nothing
    // without a number; either half alone would read as a size that is not one.
    expect(
      await rejectionFor(mine({ size_quantity: 10, size_provenance: 'typed' })),
    ).toContain('receipt_product_records_size_shape');
    expect(
      await rejectionFor(mine({ size_unit: 'oz', size_provenance: 'typed' })),
    ).toContain('receipt_product_records_size_shape');
  });

  test('a zero or negative measure, and an empty pack, are rejected', async () => {
    await clearRecords();
    for (const quantity of [0, -8]) {
      expect(
        await rejectionFor(
          mine({
            size_quantity: quantity,
            size_unit: 'oz',
            size_provenance: 'typed',
          }),
        ),
      ).toContain('receipt_product_records_size_shape');
    }
    expect(
      await rejectionFor(mine({ pack_count: 0, size_provenance: 'typed' })),
    ).toContain('receipt_product_records_size_shape');
    // A pack of ONE is refused for the identity reason, not a tidiness one: a
    // single item is exactly what no pack count already says, so storing 1
    // would give one fact two spellings and read as a disagreement against the
    // record that left it NULL.
    expect(
      await rejectionFor(
        mine({ pack_count: 1, size_provenance: 'camera_read' }),
      ),
    ).toContain('receipt_product_records_size_shape');
  });

  test('a pack count needs no per-item size, and may carry one', async () => {
    await clearRecords();
    // A 12-pack whose cans state 12 fl oz has both; a 12-pack of unstated size
    // has only the count. Both are real packages, so both must store.
    expect(
      await rejectionFor(
        mine({ pack_count: 12, size_provenance: 'camera_read' }),
      ),
    ).toBeNull();
    expect(
      await rejectionFor(
        mine({
          gtin: PAPER_TOWELS,
          size_quantity: 12,
          size_unit: 'floz',
          pack_count: 12,
          size_provenance: 'camera_read',
        }),
      ),
    ).toBeNull();
  });

  test('an 8 oz and a 16 oz item share one name and differ only in size (R1)', async () => {
    await clearRecords();
    // The headline of B2. Two barcodes, two records, ONE name: correcting the
    // name is right for both, and the sizes stay distinguishable. If the size
    // lived inside the name, neither of those would hold.
    const name = 'Sabra Roasted Pine Nut Hummus';
    await insertRecord(
      mine({
        gtin: SABRA_8OZ,
        name,
        name_provenance: 'typed',
        size_quantity: 8,
        size_unit: 'oz',
        size_provenance: 'camera_read',
      }),
    );
    await insertRecord(
      mine({
        gtin: SABRA_16OZ,
        name,
        name_provenance: 'typed',
        size_quantity: 16,
        size_unit: 'oz',
        size_provenance: 'camera_read',
      }),
    );

    const rows = await sql<
      Array<{
        gtin: string;
        name: string;
        size_quantity: string;
        size_unit: string;
      }>
    >`
      SELECT gtin, name, size_quantity, size_unit
      FROM receipt_product_records
      WHERE owner_user_id = ${userId}::uuid
      ORDER BY gtin
    `;
    expect(rows).toHaveLength(2);
    expect(rows.map((r) => r.name)).toEqual([name, name]);
    // numeric arrives from the driver as an exact decimal string, never a float.
    expect(rows.map((r) => Number(r.size_quantity))).toEqual([8, 16]);
    expect(rows.map((r) => r.size_unit)).toEqual(['oz', 'oz']);
  });
});

describe('receipt_product_records: no fact without its provenance (R1)', () => {
  test('a name written with no provenance is rejected, and so is the converse', async () => {
    await clearRecords();
    // Without the origin, a name a model guessed and a name the user typed are
    // indistinguishable a week later, and every milestone rule about what may
    // leave a budget (B10) is stated in terms of the origin.
    expect(await rejectionFor(mine({ name: 'Sabra Hummus' }))).toContain(
      'receipt_product_records_name_provenance',
    );
    expect(await rejectionFor(mine({ name_provenance: 'typed' }))).toContain(
      'receipt_product_records_name_provenance',
    );
  });

  test('a size written with no provenance is rejected, and so is the converse', async () => {
    await clearRecords();
    expect(
      await rejectionFor(mine({ size_quantity: 8, size_unit: 'oz' })),
    ).toContain('receipt_product_records_size_provenance');
    expect(await rejectionFor(mine({ pack_count: 6 }))).toContain(
      'receipt_product_records_size_provenance',
    );
    expect(
      await rejectionFor(mine({ size_provenance: 'camera_read' })),
    ).toContain('receipt_product_records_size_provenance');
  });

  test('a photo written with no provenance is rejected, and so is the converse', async () => {
    await clearRecords();
    expect(
      await rejectionFor(mine({ photo_object_path: 'products/abc.jpg' })),
    ).toContain('receipt_product_records_photo_provenance');
    expect(
      await rejectionFor(mine({ photo_provenance: 'camera_read' })),
    ).toContain('receipt_product_records_photo_provenance');
  });

  test('a record with no GTIN provenance is rejected by the column', async () => {
    await clearRecords();
    // The GTIN is the one fact that is never absent, so its origin is mandatory
    // by column definition rather than by a paired CHECK.
    let rejection: string | null = null;
    try {
      await sql`
        INSERT INTO receipt_product_records (owner_user_id, gtin)
        VALUES (${userId}::uuid, ${SABRA_8OZ})
      `;
    } catch (error) {
      rejection = error instanceof Error ? error.message : String(error);
    }
    expect(rejection ?? 'ACCEPTED a record with no GTIN provenance').toContain(
      'gtin_provenance',
    );
    // The column, and NOT some other rule that happens to fire first: without
    // this, any error naming that identifier passes - including the ones a
    // dropped NOT NULL would produce downstream. The sibling pairing test makes
    // the same pairing for the same reason.
    expect(rejection).toContain('not-null constraint');
  });

  test('an empty photo path is not a path', async () => {
    await clearRecords();
    expect(
      await rejectionFor(
        mine({ photo_object_path: '', photo_provenance: 'camera_read' }),
      ),
    ).toContain('receipt_product_records_photo_shape');
  });
});

describe('receipt_product_records: a GTIN is verified, never guessed (B1)', () => {
  test('a model-guessed or camera-read GTIN is rejected', async () => {
    await clearRecords();
    // B1 in the schema: a model reading digits off a photograph produces a
    // valid-LOOKING key for the wrong product, and no later check can tell that
    // apart from the right one. The two origins that could do it cannot store.
    for (const origin of ['model_guessed', 'camera_read']) {
      expect(await rejectionFor(mine({ gtin_provenance: origin }))).toContain(
        'receipt_product_records_gtin_origin',
      );
    }
  });

  test('a decoded, typed or remembered GTIN is accepted', async () => {
    await clearRecords();
    const origins = ['decoder_verified', 'typed', 'remembered'];
    for (const [index, origin] of origins.entries()) {
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(7000 + index).padStart(4, '0')}`,
            gtin_provenance: origin,
          }),
        ),
      ).toBeNull();
    }
  });

  test('an origin outside the vocabulary cannot be written at all', async () => {
    await clearRecords();
    // The enum, not a CHECK: a sixth origin invented at a call site fails on
    // the type before any constraint is consulted.
    expect(await rejectionFor(mine({ gtin_provenance: 'trusted' }))).toContain(
      'receipt_fact_provenance',
    );
  });

  test('anything that is not a retail GTIN is rejected', async () => {
    await clearRecords();
    // A produce PLU is a store's lookup code, not a trade item, and has no
    // package to photograph; the other shapes are what a mis-read produces.
    for (const code of [
      '4011', // a PLU: legal in receipt_line_items.upc, not here
      '94011', // its five-digit organic form
      '04082234613', // eleven digits
      '040822346130555', // fifteen
      '0004082234613O', // an OCR letter O, at the right length
      '00000000000000', // an all-zero decoder artefact
      '', // nothing at all
    ]) {
      expect(await rejectionFor(mine({ gtin: code }))).toContain(
        'receipt_product_records_gtin_shape',
      );
    }
  });

  test('the three representations of one item are ONE record, not three', async () => {
    await clearRecords();
    // The identity property this key exists for. A UPC-A, its EAN-13 form and
    // its GTIN-14 form are three spellings of the SAME can of hummus, and both
    // spellings really do occur in one account: decoders disagree about whether
    // a US UPC-A comes back as 12 digits or zero-prefixed to 13, and this app
    // ships two decoder implementations (B.1 WebAssembly, B.2 browser-native).
    // Were the column to take a code as decoded, one owner could hold that can
    // three times - and its name, size and photo would split across the three.
    const printedForms = ['040822346130', '0040822346130'];

    // The unpadded spellings do not store at all: canonicalizing is not a
    // convention a write path can forget, it is a constraint.
    for (const form of printedForms) {
      expect(await rejectionFor(mine({ gtin: form }))).toContain(
        'receipt_product_records_gtin_shape',
      );
    }

    // All three map onto ONE key through the shared contract ...
    const keys = [...printedForms, SABRA_8OZ].map((form) =>
      toCanonicalGtin(form),
    );
    expect(keys).toEqual([SABRA_8OZ, SABRA_8OZ, SABRA_8OZ]);

    // ... so the second and third scans find the record the first one made
    // instead of starting their own.
    await insertRecord(mine({ gtin: keys[0]! }));
    for (const key of keys.slice(1)) {
      expect(await rejectionFor(mine({ gtin: key! }))).toContain(
        'receipt_product_records_user_gtin_unique',
      );
    }
    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_records
      WHERE owner_user_id = ${userId}::uuid
    `;
    expect(rows[0]!.count).toBe('1');
  });

  test('a case pack stays a different trade item from its consumer unit', async () => {
    await clearRecords();
    // The other half of the same rule. A GTIN-14 whose indicator digit is not
    // zero is a CASE of the item, with its own check digit, and padding can
    // never produce one - so collapsing representations never collapses
    // packaging levels, and a case price never averages with a can price.
    const consumerUnit = toCanonicalGtin('040822346130')!;
    const casePack = toCanonicalGtin('10040822346136')!;
    expect(casePack).not.toBe(consumerUnit);

    await insertRecord(mine({ gtin: consumerUnit }));
    expect(await rejectionFor(mine({ gtin: casePack }))).toBeNull();
    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_records
      WHERE owner_user_id = ${userId}::uuid
    `;
    expect(rows[0]!.count).toBe('2');
  });

  test('an EAN-13 that is not a padded UPC-A stores in its own right', async () => {
    await clearRecords();
    // A genuine 13-digit EAN (a European article number, not a UPC-A with a
    // leading zero restored) is a trade item like any other; canonicalizing it
    // pads to 14 and changes nothing else.
    const european = toCanonicalGtin('4006381333931')!;
    expect(european).toBe('04006381333931');
    expect(await rejectionFor(mine({ gtin: european }))).toBeNull();
  });
});

describe('receipt_product_records: the name never carries the size (B2)', () => {
  test('a name with a size in it is rejected', async () => {
    await clearRecords();
    // Each of these would make the size unavailable to every report and would
    // make one product read as several. The size columns exist for exactly it.
    for (const name of [
      'Sabra Roasted Pine Nut Hummus 10 oz',
      'Coke 2 L',
      'Paper Towels 12 Pack',
      'Gatorade Frost 32oz',
      'Milk 1 Gallon',
      'Eggs 12 ct',
      'Tide 100 fl oz',
      // The same sizes as they are most often WRITTEN. A hyphen between the
      // number and the unit is the commonest spelling of a pack size, and an
      // earlier form of this constraint allowed only whitespace there - so
      // 'Paper Towels 12-Pack' stored beside 'Paper Towels', which is the
      // split B2 exists to prevent.
      'Paper Towels 12-Pack',
      'Sabra Roasted Pine Nut Hummus 10-oz',
      'Gatorade Frost 16.9-oz',
      'Milk 1-Gallon',
      'Eggs 18-Count',
      'Coke 2-Liter',
      'Cans 12 - Pack',
      // ... and the abbreviating period a package prints, which
      // `normalizeReceiptUnit` accepts as an alias and this column must not.
      'Tide 100 fl. oz',
      'Kirkland Rice 5 lb.',
      // The COUNT family, whose spellings outnumber every other unit's and
      // whose tokens are the shortest: 'ea', 'each', 'ct', 'cnt', 'pc',
      // 'piece' and 'pieces' all normalise to the one stored token 'ea', so
      // each of these is a size in the name exactly as 'Eggs 12 ct' is. An
      // earlier form of this constraint listed 'ct' and 'count' alone and
      // stored the rest.
      'Batteries 4 ea',
      'Eggs 12 Each',
      'Extra Gum 35 Piece',
      'Straws 24 pc',
      'Napkins 200 pcs',
      'Eggs 12 cnt',
      'Water 24 pk',
      'Solo Cups 50-ea',
    ]) {
      expect(
        await rejectionFor(mine({ name, name_provenance: 'camera_read' })),
      ).toContain('receipt_product_records_name_shape');
    }
  });

  test('a name whose numbers are part of the product is accepted', async () => {
    await clearRecords();
    // The constraint refuses one shape - a number followed by a unit this app
    // recognises - and not numbers generally, so a strength, a variety or a
    // brand that happens to contain digits still stores.
    const names = [
      'Sabra Roasted Pine Nut Hummus',
      '7 Up',
      'Advil 200 mg',
      "Trader Joe's 5 Grain Bread",
      "Nature's Own 100% Whole Wheat Bread",
      'Vitamin B 12 Liquid',
      // Hyphens are everywhere in product names, so tolerating one as a size
      // separator must not turn ordinary names into rejections.
      'Vitamin D-3',
      '7-Eleven Coffee',
      'Bounty Select-A-Size',
      'Chex Mix 100 Calorie',
      // The count family's tokens are two and three letters long, so they are
      // the ones most likely to appear at the start of an ordinary word right
      // after a number. The boundary on both sides is what keeps these names
      // storable: 'Ear' is not 'ea', 'Piecemeal' is not 'piece', and a 'Pack'
      // with no number in front of it is not a size at all.
      "Mack's 50 Ear Plugs",
      'Nabisco 100 Calorie Packs',
      "Reese's Pieces Party Pack",
      'Hershey 5 Piecemeal Bar',
      'Progresso 99 Percent Fat Free Soup',
    ];
    for (const [index, name] of names.entries()) {
      expect(
        await rejectionFor(
          mine({
            gtin: `0004082234${String(8000 + index).padStart(4, '0')}`,
            name,
            name_provenance: 'typed',
          }),
        ),
      ).toBeNull();
    }
  });

  test('every unit spelling the app recognises is refused inside a name', async () => {
    await clearRecords();
    // THE DRIFT TEST FOR THIS CONSTRAINT, and the reason the miss above cannot
    // recur. The rule is "a number followed by a unit this app recognises", so
    // the pattern's coverage is not a hand-written list to be trusted: it is
    // `RECEIPT_UNIT_ALIASES`, every spelling `normalizeReceiptUnit` accepts.
    // An alias the shared module gains, or one the SQL never listed, reddens
    // this test rather than storing a size inside a name. Each spelling is
    // tried with the three separators a package actually prints ("12 oz",
    // "12-oz", "12oz"), because the separator is part of the rule too.
    const spellings = [...RECEIPT_UNIT_ALIASES, ...RECEIPT_PACK_ALIASES, 'pcs'];
    let gtinSeed = 9000;
    for (const spelling of spellings) {
      for (const name of [
        `Test Product 12 ${spelling}`,
        `Test Product 12-${spelling}`,
        `Test Product 12${spelling}`,
      ]) {
        gtinSeed += 1;
        expect(
          await rejectionFor(
            mine({
              gtin: `000408223${String(gtinSeed).padStart(5, '0')}`,
              name,
              name_provenance: 'camera_read',
            }),
          ),
        ).toContain('receipt_product_records_name_shape');
      }
    }
    // The vocabulary this walks is the one the normalizer READS, which is wider
    // than the ten measure tokens `size_unit` STORES - that is the whole point:
    // 'each' and 'ct' are never stored as units at all (a count is `pack_count`),
    // and both carry a size in a name.
    expect(RECEIPT_UNIT_ALIASES.length).toBeGreaterThan(
      RECEIPT_UNIT_TOKENS.length,
    );
    for (const alias of RECEIPT_UNIT_ALIASES) {
      expect(normalizeReceiptUnit(alias)).not.toBeNull();
    }
  });

  test('a blank name is not a name', async () => {
    await clearRecords();
    for (const name of ['', '   ']) {
      expect(
        await rejectionFor(mine({ name, name_provenance: 'typed' })),
      ).toContain('receipt_product_records_name_shape');
    }
  });
});

describe('receipt_product_records: a photo has two origins (B6/B7)', () => {
  test('only a camera or an inherited photo may be stored', async () => {
    await clearRecords();
    // Nothing else produces a photograph of a package: a model never does, and
    // none is ever fetched from outside the app (B7). `remembered` is the
    // second owner's row pointing at the photo already taken for this barcode
    // (R13 stores one per barcode per owner).
    for (const origin of ['camera_read', 'remembered']) {
      expect(
        await rejectionFor(
          mine({
            gtin: origin === 'camera_read' ? SABRA_8OZ : SABRA_16OZ,
            photo_object_path: `products/${origin}.jpg`,
            photo_provenance: origin,
          }),
        ),
      ).toBeNull();
    }
    for (const origin of ['typed', 'model_guessed', 'decoder_verified']) {
      expect(
        await rejectionFor(
          mine({
            gtin: PAPER_TOWELS,
            photo_object_path: 'products/nope.jpg',
            photo_provenance: origin,
          }),
        ),
      ).toContain('receipt_product_records_photo_origin');
    }
  });
});

describe('receipt_product_records: exactly one owner (R2)', () => {
  test('a record owned by BOTH a person and a budget is rejected', async () => {
    await clearRecords();
    // A scan made in a shared budget writes TWO rows, one per owner. One row
    // wearing both would make removing either owner ambiguous, and would let a
    // person's departure take the budget's record with them.
    expect(
      await rejectionFor({ owner_user_id: userId, owner_budget_id: budgetId }),
    ).toContain('receipt_product_records_one_owner');
  });

  test('a record owned by NOBODY is rejected', async () => {
    await clearRecords();
    expect(await rejectionFor({})).toContain(
      'receipt_product_records_one_owner',
    );
  });

  test('a person and a budget may both hold the same trade item', async () => {
    await clearRecords();
    // Exactly what a scan made INSIDE a shared budget writes (B5). If the two
    // constraints interfered, the second write would fail and the feature would
    // be one-owner-only in practice.
    await insertRecord(mine({ gtin: SABRA_8OZ }));
    await insertRecord({ owner_budget_id: budgetId, gtin: SABRA_8OZ });

    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_records
      WHERE gtin = ${SABRA_8OZ}
        AND (owner_user_id = ${userId}::uuid
             OR owner_budget_id = ${budgetId}::uuid)
    `;
    expect(rows[0]!.count).toBe('2');
  });

  test('the GTIN is unique per owner, and scoped to them', async () => {
    await clearRecords();
    await insertRecord(mine({ gtin: SABRA_8OZ }));

    expect(await rejectionFor(mine({ gtin: SABRA_8OZ }))).toContain(
      'receipt_product_records_user_gtin_unique',
    );
    // The same trade item for ANOTHER person is their own record, not a clash.
    expect(
      await rejectionFor({ owner_user_id: otherUserId, gtin: SABRA_8OZ }),
    ).toBeNull();

    await insertRecord({ owner_budget_id: budgetId, gtin: PAPER_TOWELS });
    expect(
      await rejectionFor({ owner_budget_id: budgetId, gtin: PAPER_TOWELS }),
    ).toContain('receipt_product_records_budget_gtin_unique');
  });

  test('a record travels with its owner and no further', async () => {
    await clearRecords();
    const leaver = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${leaver}, ${`firebase_${leaver}`},
              ${`leaver-${RUN_ID}@example.com`})
    `;
    await insertRecord({ owner_user_id: leaver, gtin: SABRA_8OZ });
    await insertRecord({ owner_budget_id: budgetId, gtin: SABRA_8OZ });

    await sql`DELETE FROM users WHERE id = ${leaver}`;

    const mineLeft = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_records
      WHERE owner_user_id = ${leaver}::uuid
    `;
    expect(mineLeft[0]!.count).toBe('0');
    // The budget's own record is the budget's: it is what the remaining
    // members' next scan reads, and it must not leave with a member.
    const budgetKept = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_records
      WHERE owner_budget_id = ${budgetId}::uuid
    `;
    expect(budgetKept[0]!.count).toBe('1');
  });
});

describe('A.2 owed-check findings', () => {
  test('a size touching the digits is still a size in the name (B2)', async () => {
    await clearRecords();
    // The leading boundary was `(^|[^0-9a-z])`, which exempted a LETTER before
    // the number, so every run-together spelling stored. It matters because a
    // `remembered` name comes from a register abbreviation, and those are run
    // together by nature. The trailing boundary and the unit list already
    // carried every legitimate name, so the leading exemption protected nothing.
    for (const name of [
      'GATORADE32OZ',
      'SABRA HUMMUS10OZ',
      'Coke2L',
      'Charmin24CT',
      'Water24pk',
      'Napkins200pcs',
    ]) {
      const rejection = await rejectionFor(
        mine({ name, name_provenance: 'typed' }),
      );
      expect(rejection, `${name} must be refused`).toContain(
        'receipt_product_records_name_shape',
      );
    }
  });

  test('names without a size still store, including the boundary cases', async () => {
    await clearRecords();
    // If the narrower boundary broke any of these, the fix would have traded one
    // defect for another: a legitimate name that cannot be stored at all.
    for (const name of [
      'Advil 200 mg',
      "Mack's 50 Ear Plugs",
      "Trader Joe's 5 Grain Bread",
      '7 Up',
      'Vitamin B 12 Liquid',
      'Hershey 5 Piecemeal Bar',
      "Reese's Pieces Party Pack",
      'Nabisco 100 Calorie Packs',
    ]) {
      await clearRecords();
      expect(
        await rejectionFor(mine({ name, name_provenance: 'typed' })),
        name,
      ).toBeNull();
    }
  });

  test('a decoder cannot be the origin of a name or a size', async () => {
    await clearRecords();
    // A decoder returns DIGITS. `decoder_verified` is the strongest value in the
    // enum and B10, B11 and B15 are all ordered on it, so a name wrongly written
    // decoder_verified outranks every legitimate origin and can never be
    // corrected. `gtin_provenance` and `photo_provenance` already restrict their
    // values on exactly this argument; these two did not.
    expect(
      await rejectionFor(
        mine({ name: 'Sabra Hummus', name_provenance: 'decoder_verified' }),
      ),
    ).toContain('receipt_product_records_name_origin');

    await clearRecords();
    expect(
      await rejectionFor(
        mine({
          size_quantity: 10,
          size_unit: 'oz',
          size_provenance: 'decoder_verified',
        }),
      ),
    ).toContain('receipt_product_records_size_origin');
  });

  test('every origin a name CAN have is still accepted', async () => {
    for (const origin of [
      'camera_read',
      'typed',
      'remembered',
      'model_guessed',
    ]) {
      await clearRecords();
      expect(
        await rejectionFor(
          mine({ name: 'Sabra Hummus', name_provenance: origin }),
        ),
        origin,
      ).toBeNull();
    }
  });

  test('every spelling the name constraint refuses has a storable form', async () => {
    // THE SQL-TO-MODULE DIRECTION, READ OFF THE SQL. `pcs` was refused in a
    // name and recognised by nothing, so "Napkins 200 pcs" had no legal storable
    // form at all: the CHECK refused the name and the router could not extract
    // the count. The drift test above walks the MODULE's aliases against the
    // constraint, so a token the SQL alone gained was invisible to it - and so
    // was a list of spellings restated here, which is what this test used to be:
    // a thirteenth token in the SQL left it green.
    //
    // So the vocabulary comes from the live constraint, and every alternative in
    // it must be a spelling this app can actually route somewhere. A token the
    // SQL refuses inside a name and the module cannot read is a size with no
    // legal home: the name may not carry it and no column can take it.
    const patterns = await nameUnitPatternsFromColumn();
    expect(patterns.length).toBeGreaterThan(12);

    const spellings = [...RECEIPT_UNIT_ALIASES, ...RECEIPT_PACK_ALIASES];
    for (const pattern of patterns) {
      const matching = spellings.filter((spelling) => pattern.test(spelling));
      expect(
        matching,
        `${pattern.source} is refused inside a name and read by nothing`,
      ).not.toEqual([]);
      for (const spelling of matching) {
        const routed = toStoredProductSize(12, spelling);
        expect(routed, `${spelling} must route somewhere`).not.toBeNull();
        // And it routes by CLASS, not by spelling: a count reaches
        // `pack_count`, a measure reaches the measure columns, and neither
        // reaches both (D12).
        const isCount =
          normalizeReceiptUnit(spelling)?.class === 'count' ||
          RECEIPT_PACK_ALIASES.includes(spelling);
        if (isCount) {
          expect(routed?.packCount, `${spelling} is a count`).toBe(12);
          expect(
            routed?.sizeQuantity,
            `${spelling} is not a measure`,
          ).toBeNull();
        } else {
          expect(routed?.sizeQuantity, `${spelling} is a measure`).toBe(12);
          expect(routed?.packCount, `${spelling} is not a count`).toBeNull();
        }
      }
    }
  });
});
