/**
 * WHO owns a remembered product name, proved against a real Postgres (barcode
 * identity milestone, slice A.1, migration 135, decisions B4/B5, R2/R3).
 *
 * Migrations 133 and 134 gave the name memory one owner: a budget. Migration
 * 135 reverses that (B4). A correction is a PERSON'S judgment and follows them
 * into every budget they open, and a correction made inside a SHARED budget
 * also belongs to that budget so the other members' next scan gets it (B5).
 * Two owners, one row each, never one row owned by both.
 *
 * These assert what the DATABASE promises, not what a caller remembers to do:
 *
 *   - exactly one owner per row. A row with two owners makes "whose correction
 *     is this" a question with two answers; a row with none is unreachable, the
 *     same defect migration 134's `has_key` CHECK prevents one level down.
 *   - each identity key is unique PER OWNER, and the two owners' constraints do
 *     not interfere: a person and a budget both remembering trade item
 *     040822346130 is the ordinary case (it is what a correction in a shared
 *     budget writes), not a conflict.
 *   - a person's own memory goes with the person, and a budget's stays with the
 *     budget.
 *
 * Between them those two say the DATABASE PERMITS exactly the shapes R2 needs
 * and no others: the person's row alone, the budget's row alone, both rows for
 * one trade item, and never one row wearing two owners.
 *
 * What they do NOT say is which of those shapes a correction actually WRITES.
 * That is a property of `rememberProductNames`, not of the schema, and no
 * assertion here can reach it - a test that inserts its own row and reads it
 * back proves only that Postgres stored what this file handed it. R2's write
 * rule (a correction in a private budget writes one row, in a shared budget
 * two) is therefore slice A.5's acceptance test, against the repository. Until
 * A.5 moves it, the write path still records every correction as budget-owned,
 * and `receipt-name-memory.test.ts` pins that unchanged shape through the real
 * repository call.
 *
 * DB-direct (no repository, no HTTP) on purpose, matching
 * `receipt-product-name-keys.test.ts`: the subject is the constraint.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';

const RUN_ID = randomUUID().slice(0, 8);
const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

let budgetId: string;
let userId: string;
let otherUserId: string;

interface OwnedRow {
  owner_user_id?: string | null;
  owner_budget_id?: string | null;
  upc?: string | null;
  merchant_normalized?: string | null;
  abbreviation?: string | null;
  name?: string;
}

/** Insert one memory row exactly as given, returning the database's verdict. */
async function insertMemory(row: OwnedRow): Promise<void> {
  await sql`
    INSERT INTO receipt_product_names
      (owner_user_id, owner_budget_id, upc,
       merchant_normalized, abbreviation, name)
    VALUES (
      ${row.owner_user_id ?? null},
      ${row.owner_budget_id ?? null},
      ${row.upc ?? null},
      ${row.merchant_normalized ?? null},
      ${row.abbreviation ?? null},
      ${row.name ?? 'Sabra Roasted Pine Nut Hummus'}
    )
  `;
}

/** The error a rejected insert produced, or null when Postgres accepted it. */
async function rejectionFor(row: OwnedRow): Promise<string | null> {
  try {
    await insertMemory(row);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

async function clearMemory(): Promise<void> {
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id = ${budgetId}::uuid
       OR owner_user_id IN (${userId}::uuid, ${otherUserId}::uuid)
  `;
}

beforeAll(async () => {
  userId = randomUUID();
  otherUserId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email) VALUES
      (${userId}, ${`firebase_${userId}`}, ${`owner-a-${RUN_ID}@example.com`}),
      (${otherUserId}, ${`firebase_${otherUserId}`},
       ${`owner-b-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Name owners shared ${RUN_ID}`}, 'USD')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id IN (${userId}, ${otherUserId})`;
});

describe('receipt_product_names: exactly one owner (R2)', () => {
  test('a row owned by BOTH a person and a budget is rejected', async () => {
    await clearMemory();
    // A correction made in a shared budget writes TWO rows, one per owner. One
    // row wearing both owners would make removing either owner ambiguous, and
    // would let a person's departure from the budget take the budget's memory
    // with it.
    expect(
      await rejectionFor({
        owner_user_id: userId,
        owner_budget_id: budgetId,
        upc: SABRA,
      }),
    ).toContain('receipt_product_names_one_owner');
  });

  test('a row owned by NOBODY is rejected', async () => {
    await clearMemory();
    // Unreachable by construction: every read is scoped by an owner, so an
    // ownerless row would silently absorb a correction the user expects to see
    // again.
    expect(await rejectionFor({ upc: SABRA })).toContain(
      'receipt_product_names_one_owner',
    );
  });

  test('either owner alone is accepted', async () => {
    await clearMemory();
    expect(
      await rejectionFor({ owner_user_id: userId, upc: SABRA }),
    ).toBeNull();
    expect(
      await rejectionFor({ owner_budget_id: budgetId, upc: SABRA }),
    ).toBeNull();
  });
});

describe('receipt_product_names: each key is unique per owner', () => {
  test('a person and a budget may both remember the same trade item', async () => {
    await clearMemory();
    // This is exactly what a correction made INSIDE a shared budget writes
    // (B5): the person's own row, and the budget's. If the two constraints
    // interfered, the second write would fail and the feature would be
    // one-owner-only in practice.
    await insertMemory({
      owner_user_id: userId,
      upc: SABRA,
      name: 'Sabra Roasted Pine Nut Hummus',
    });
    await insertMemory({
      owner_budget_id: budgetId,
      upc: SABRA,
      name: 'Sabra Roasted Pine Nut Hummus',
    });

    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE upc = ${SABRA}
        AND (owner_user_id = ${userId}::uuid
             OR owner_budget_id = ${budgetId}::uuid)
    `;
    expect(rows[0]!.count).toBe('2');
  });

  test('the code key is unique per person, and scoped to them', async () => {
    await clearMemory();
    await insertMemory({ owner_user_id: userId, upc: SABRA });

    expect(
      await rejectionFor({
        owner_user_id: userId,
        upc: SABRA,
        name: 'Something else',
      }),
    ).toContain('receipt_product_names_user_upc_unique');

    // The same code for ANOTHER person is a different memory, not a conflict.
    expect(
      await rejectionFor({ owner_user_id: otherUserId, upc: SABRA }),
    ).toBeNull();
  });

  test('the label key is unique per person AND per merchant', async () => {
    await clearMemory();
    await insertMemory({
      owner_user_id: userId,
      merchant_normalized: 'PUBLIX',
      abbreviation: 'GW ORG LS BLK BNS',
      name: 'Great Value Organic Low Sodium Black Beans',
    });

    expect(
      await rejectionFor({
        owner_user_id: userId,
        merchant_normalized: 'PUBLIX',
        abbreviation: 'GW ORG LS BLK BNS',
        name: 'Something else',
      }),
    ).toContain('receipt_product_names_user_label_unique');

    // The same printed label at another store is another product (I7), and for
    // another person it is another judgment.
    expect(
      await rejectionFor({
        owner_user_id: userId,
        merchant_normalized: 'SPROUTS',
        abbreviation: 'GW ORG LS BLK BNS',
      }),
    ).toBeNull();
    expect(
      await rejectionFor({
        owner_user_id: otherUserId,
        merchant_normalized: 'PUBLIX',
        abbreviation: 'GW ORG LS BLK BNS',
      }),
    ).toBeNull();
  });

  test("a person's code-only and label-only rows coexist", async () => {
    await clearMemory();
    // Five of six sampled chains print no code, so label-only rows are the
    // common case: a UNIQUE treating their NULL upc as one value would let a
    // person remember exactly one uncoded product.
    await insertMemory({
      owner_user_id: userId,
      merchant_normalized: 'PUBLIX',
      abbreviation: 'HONEST KIDS STRWBY',
      name: 'Honest Kids Strawberry',
    });
    await insertMemory({
      owner_user_id: userId,
      merchant_normalized: 'PUBLIX',
      abbreviation: 'SIETE TACO SSNING',
      name: 'Siete Taco Seasoning',
    });
    await insertMemory({ owner_user_id: userId, upc: SABRA });
    await insertMemory({
      owner_user_id: userId,
      upc: PAPER_TOWELS,
      name: 'Great Value Paper Towels',
    });

    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_user_id = ${userId}::uuid
    `;
    expect(rows[0]!.count).toBe('4');
  });
});

describe('receipt_product_names: a memory travels with its owner', () => {
  test("deleting the person removes their rows and leaves the budget's", async () => {
    await clearMemory();
    const leaver = randomUUID();
    await sql`
      INSERT INTO users (id, firebase_uid, email)
      VALUES (${leaver}, ${`firebase_${leaver}`},
              ${`leaver-${RUN_ID}@example.com`})
    `;
    await insertMemory({ owner_user_id: leaver, upc: SABRA });
    await insertMemory({
      owner_user_id: leaver,
      merchant_normalized: 'PUBLIX',
      abbreviation: 'HONEST KIDS STRWBY',
    });
    await insertMemory({ owner_budget_id: budgetId, upc: SABRA });

    await sql`DELETE FROM users WHERE id = ${leaver}`;

    const mine = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_user_id = ${leaver}::uuid
    `;
    expect(mine[0]!.count).toBe('0');
    // The budget's own memory is the budget's: it is what the remaining
    // members' next scan reads, and it must not leave with a member.
    const theirs = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${budgetId}::uuid
    `;
    expect(theirs[0]!.count).toBe('1');
  });

  test("deleting the budget removes its rows and leaves the person's", async () => {
    await clearMemory();
    // The converse, and the reason a correction in a shared budget is two rows
    // rather than one: the person keeps their own name when the budget they
    // corrected in goes away (or they leave it). One row wearing both owners
    // could not do this.
    const closing = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${closing}, ${`Closing ${RUN_ID}`}, 'USD')
    `;
    await insertMemory({ owner_user_id: userId, upc: SABRA });
    await insertMemory({ owner_budget_id: closing, upc: SABRA });

    await sql`DELETE FROM budgets WHERE id = ${closing}`;

    const gone = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${closing}::uuid
    `;
    expect(gone[0]!.count).toBe('0');
    const kept = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_user_id = ${userId}::uuid AND upc = ${SABRA}
    `;
    expect(kept[0]!.count).toBe('1');
  });
});
