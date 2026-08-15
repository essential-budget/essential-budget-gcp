/**
 * The two identity keys the name memory can be found by, proved against a real
 * Postgres (receipt identity plan I.1, migration 134, decisions I1/I3/I5).
 *
 * Migration 133 keyed `receipt_product_names` on the printed product code
 * alone, which exists at one sampled chain in six. Migration 134 adds
 * (merchant, abbreviation) beside it. Everything that keeps that second key
 * honest is a SCHEMA rule rather than a caller's discipline, and a schema rule
 * is only worth what a live database enforces:
 *
 *   - both uniqueness rules hold, independently, and neither one blocks the
 *     other's rows (a code-only row and an abbreviation-only row are ordinary
 *     and must coexist by the thousand);
 *   - a row with NO usable key is rejected outright: a name remembered against
 *     nothing can never be read back;
 *   - an empty string is not a key, and half of the two-part key is not a key.
 *     An empty merchant would put every store into one namespace, which is
 *     precisely the collapse decision I5 exists to prevent.
 *
 * Written DB-direct (no repository, no HTTP) on purpose: the subject is the
 * constraint, and routing through a writer that filters bad shapes in code
 * would test the writer instead. The write path that USES these keys is
 * slice I.2 and is covered by `receipt-name-memory.test.ts`.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { sql } from '../src/db/config';

const RUN_ID = randomUUID().slice(0, 8);
const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

let budgetId: string;
let otherBudgetId: string;

interface MemoryRow {
  upc?: string | null;
  merchant_normalized?: string | null;
  abbreviation?: string | null;
  name?: string;
  budget?: string;
}

/** Insert one memory row exactly as given, returning the database's verdict. */
async function insertMemory(row: MemoryRow): Promise<void> {
  await sql`
    INSERT INTO receipt_product_names
      (owner_budget_id, upc, merchant_normalized, abbreviation, name)
    VALUES (
      ${row.budget ?? budgetId}::uuid,
      ${row.upc ?? null},
      ${row.merchant_normalized ?? null},
      ${row.abbreviation ?? null},
      ${row.name ?? 'Sabra Roasted Pine Nut Hummus'}
    )
  `;
}

/** The error a rejected insert produced, or null when Postgres accepted it. */
async function rejectionFor(row: MemoryRow): Promise<string | null> {
  try {
    await insertMemory(row);
    return null;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

beforeAll(async () => {
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${budgetId}, ${`Identity keys ${RUN_ID}`}, 'USD'),
      (${otherBudgetId}, ${`Identity keys other ${RUN_ID}`}, 'USD')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
});

async function clearMemory(): Promise<void> {
  await sql`
    DELETE FROM receipt_product_names
    WHERE owner_budget_id IN (${budgetId}, ${otherBudgetId})
  `;
}

describe('receipt_product_names: both unique keys hold', () => {
  test('the code key is unique per budget, and scoped to it', async () => {
    await clearMemory();
    await insertMemory({ upc: SABRA, name: 'Sabra Hummus' });

    const duplicate = await rejectionFor({
      upc: SABRA,
      name: 'Something else',
    });
    expect(duplicate).toContain('receipt_product_names_budget_upc_unique');

    // The same code in ANOTHER budget is a different memory, not a conflict.
    await insertMemory({
      upc: SABRA,
      name: 'Hummus',
      budget: otherBudgetId,
    });
    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE upc = ${SABRA}
        AND owner_budget_id IN (${budgetId}, ${otherBudgetId})
    `;
    expect(rows[0]!.count).toBe('2');
  });

  test('the abbreviation key is unique per budget AND per merchant', async () => {
    await clearMemory();
    await insertMemory({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'GW ORG LS BLK BNS',
      name: 'Great Value Organic Low Sodium Black Beans',
    });

    const duplicate = await rejectionFor({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'GW ORG LS BLK BNS',
      name: 'Something else',
    });
    expect(duplicate).toContain('receipt_product_names_budget_label_unique');

    // The SAME abbreviation at a different merchant is a different product
    // (I7: there is no cross-merchant join to make), and in a different budget
    // it is a different household's judgment (I3).
    await insertMemory({
      merchant_normalized: 'SPROUTS',
      abbreviation: 'GW ORG LS BLK BNS',
      name: 'A different store, a different product',
    });
    await insertMemory({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'GW ORG LS BLK BNS',
      name: 'Another household',
      budget: otherBudgetId,
    });
    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE abbreviation = 'GW ORG LS BLK BNS'
        AND owner_budget_id IN (${budgetId}, ${otherBudgetId})
    `;
    expect(rows[0]!.count).toBe('3');
  });

  test("neither key blocks the other key's rows", async () => {
    await clearMemory();
    // Five of six sampled chains print no code, so abbreviation-only rows are
    // the COMMON case: a UNIQUE that treated their NULL upc as one value would
    // let a budget remember exactly one uncoded product.
    await insertMemory({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'HONEST KIDS STRWBY',
      name: 'Honest Kids Strawberry',
    });
    await insertMemory({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'SIETE TACO SSNING',
      name: 'Siete Taco Seasoning',
    });
    // Symmetrically, code-only rows all carry a NULL abbreviation.
    await insertMemory({ upc: SABRA, name: 'Sabra Hummus' });
    await insertMemory({ upc: PAPER_TOWELS, name: 'Great Value Paper Towels' });
    // And a line that prints both keys is ONE row carrying both (I1).
    await insertMemory({
      upc: '767707002140',
      merchant_normalized: 'WALMART',
      abbreviation: 'KG SLTD STX 767707002140 F',
      name: "Snyder's Salted Pretzel Sticks",
    });

    const rows = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${budgetId}
    `;
    expect(rows[0]!.count).toBe('5');
  });
});

describe('receipt_product_names: a row must carry a usable key', () => {
  test('a row with neither key is rejected', async () => {
    await clearMemory();
    expect(
      await rejectionFor({ name: 'Remembered against nothing' }),
    ).toContain('receipt_product_names_has_key');
  });

  test('an empty string is not a key', async () => {
    await clearMemory();
    // Each of these would otherwise become a namespace every unnamed thing
    // falls into, matching lines it has nothing to do with.
    expect(await rejectionFor({ upc: '' })).toContain(
      'receipt_product_names_key_shape',
    );
    expect(
      await rejectionFor({ merchant_normalized: '', abbreviation: 'BANANAS' }),
    ).toContain('receipt_product_names_key_shape');
    expect(
      await rejectionFor({ merchant_normalized: 'PUBLIX', abbreviation: '' }),
    ).toContain('receipt_product_names_key_shape');
  });

  test('half of the two-part key is not a key (I5)', async () => {
    await clearMemory();
    // An abbreviation with no merchant is the dangerous half: unscoped, it
    // would match the same printed string at every store, which is exactly the
    // collapse I5 forbids. It satisfies `has_key` on its own, so the pairing
    // rule is the only one left that can reject it.
    expect(
      await rejectionFor({ abbreviation: 'HONEST KIDS STRWBY' }),
    ).toContain('receipt_product_names_key_shape');
    // A merchant with no abbreviation, beside a valid code so the row is not
    // keyless either: a code-keyed row cannot smuggle half a second key in
    // behind it.
    expect(
      await rejectionFor({ upc: SABRA, merchant_normalized: 'PUBLIX' }),
    ).toContain('receipt_product_names_key_shape');
    // A merchant on its own breaks BOTH rules (it is unpaired and it is
    // keyless). Postgres names whichever check it evaluates first, so this
    // asserts the rejection came from one of the two key rules rather than
    // pinning an evaluation order the database does not promise.
    expect(await rejectionFor({ merchant_normalized: 'PUBLIX' })).toMatch(
      /receipt_product_names_(has_key|key_shape)/,
    );
  });

  test('the shapes a correction actually produces are all accepted', async () => {
    await clearMemory();
    // The control for the four rejections above: the constraints reject the
    // keyless shapes and NOTHING the write path legitimately produces.
    expect(await rejectionFor({ upc: SABRA })).toBeNull();
    expect(
      await rejectionFor({
        merchant_normalized: 'PUBLIX',
        abbreviation: 'HONEST KIDS STRWBY',
      }),
    ).toBeNull();
    expect(
      await rejectionFor({
        upc: PAPER_TOWELS,
        merchant_normalized: 'WALMART',
        abbreviation: 'GV PREM 6M 194346066780',
      }),
    ).toBeNull();
  });
});

describe('receipt_product_names: the memory still travels with its budget', () => {
  test('deleting the budget deletes both kinds of remembered name', async () => {
    const throwaway = randomUUID();
    await sql`
      INSERT INTO budgets (id, name, currency)
      VALUES (${throwaway}, ${`Throwaway ${RUN_ID}`}, 'USD')
    `;
    await insertMemory({ upc: SABRA, budget: throwaway });
    await insertMemory({
      merchant_normalized: 'PUBLIX',
      abbreviation: 'HONEST KIDS STRWBY',
      budget: throwaway,
    });

    const before = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${throwaway}
    `;
    expect(before[0]!.count).toBe('2');

    await sql`DELETE FROM budgets WHERE id = ${throwaway}`;

    const after = await sql<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
      WHERE owner_budget_id = ${throwaway}
    `;
    expect(after[0]!.count).toBe('0');
  });
});
