/**
 * Migration 135 preserves every remembered name it inherits (barcode identity
 * milestone, slice A.1; R3).
 *
 * R3 is a promise about rows that already exist in production: after the
 * ownership reversal (B4/B5), no remembered name is lost and none is
 * re-attributed to a PERSON. Only the budget owned those rows, so only the
 * budget may own them afterwards; attributing them to whoever happened to be in
 * the budget would invent a judgment nobody made.
 *
 * The only honest way to test a migration's effect on pre-existing rows is to
 * have pre-existing rows, so this replays the real committed migration FILES
 * into a scratch schema: 133 (the code key), 134 (the label key), then rows
 * seeded in the shape production holds today, then 135. Reading the files means
 * the test cannot drift from the migration - editing 135 without preserving its
 * rows fails here, which asserting against the already-migrated public schema
 * could never do, because that schema has no "before" left to compare with.
 *
 * Everything happens inside ONE transaction on ONE connection: `SET LOCAL
 * search_path` puts the scratch schema first, so the unqualified names in the
 * migration files resolve to the copies, while `budgets` and `users` still
 * resolve to the real tables the foreign keys need. The transaction drops the
 * schema at the end, and a failed assertion rolls it back instead - either way
 * nothing survives the test.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { sql } from '../src/db/config';

const RUN_ID = randomUUID().replace(/-/g, '').slice(0, 12);
const MIGRATIONS = join(import.meta.dir, '..', 'migrations');
const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

const migration = (file: string): string =>
  readFileSync(join(MIGRATIONS, file), 'utf-8');

const BEFORE = [
  '133_receipt_product_names.sql',
  '134_receipt_product_names_abbreviation_key.sql',
];
const UNDER_TEST = '135_receipt_product_names_owner.sql';

/** The rows production holds today: both key shapes, in two budgets. */
interface SeedRow {
  budget: () => string;
  upc: string | null;
  merchant: string | null;
  abbreviation: string | null;
  name: string;
}

let budgetId: string;
let otherBudgetId: string;

const seedRows = (): SeedRow[] => [
  {
    budget: () => budgetId,
    upc: SABRA,
    merchant: null,
    abbreviation: null,
    name: 'Sabra Roasted Pine Nut Hummus',
  },
  {
    budget: () => budgetId,
    upc: null,
    merchant: 'PUBLIX',
    abbreviation: 'GW ORG LS BLK BNS',
    name: 'Great Value Organic Low Sodium Black Beans',
  },
  {
    budget: () => budgetId,
    upc: PAPER_TOWELS,
    merchant: 'WALMART',
    abbreviation: 'GV PREM 6M 194346066780',
    name: 'Great Value Premium Paper Towels',
  },
  {
    budget: () => otherBudgetId,
    upc: SABRA,
    merchant: null,
    abbreviation: null,
    name: 'Hummus',
  },
];

interface MigratedRow {
  upc: string | null;
  merchant_normalized: string | null;
  abbreviation: string | null;
  name: string;
  owner_user_id: string | null;
  owner_budget_id: string | null;
}

beforeAll(async () => {
  budgetId = randomUUID();
  otherBudgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency) VALUES
      (${budgetId}, ${`Owner migration ${RUN_ID}`}, 'USD'),
      (${otherBudgetId}, ${`Owner migration other ${RUN_ID}`}, 'USD')
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id IN (${budgetId}, ${otherBudgetId})`;
});

/**
 * Replay 133 -> 134 -> seed -> 135 in a throwaway schema and hand the caller
 * what the table looks like afterwards, plus a way to run 135 again.
 */
async function replayInScratchSchema(
  assertions: (
    rows: MigratedRow[],
    reRun135: () => Promise<MigratedRow[]>,
  ) => Promise<void>,
): Promise<void> {
  const schema = `rpn_owner_${RUN_ID}`;
  await sql.begin(async (tx) => {
    // sql-injection-ignore: `schema` is a hex run id, never caller input
    await tx.unsafe(`CREATE SCHEMA "${schema}"`);
    // sql-injection-ignore: same identifier, quoted
    await tx.unsafe(`SET LOCAL search_path TO "${schema}", public`);

    for (const file of BEFORE) await tx.unsafe(migration(file));

    for (const row of seedRows()) {
      await tx`
        INSERT INTO receipt_product_names
          (budget_id, upc, merchant_normalized, abbreviation, name)
        VALUES (${row.budget()}::uuid, ${row.upc}, ${row.merchant},
                ${row.abbreviation}, ${row.name})
      `;
    }
    const [before] = await tx<Array<{ count: string }>>`
      SELECT COUNT(*)::text AS count FROM receipt_product_names
    `;
    expect(before!.count).toBe(String(seedRows().length));

    const readBack = async (): Promise<MigratedRow[]> =>
      await tx<MigratedRow[]>`
        SELECT upc, merchant_normalized, abbreviation, name,
               owner_user_id::text AS owner_user_id,
               owner_budget_id::text AS owner_budget_id
        FROM receipt_product_names
        ORDER BY name
      `;

    await tx.unsafe(migration(UNDER_TEST));

    await assertions(await readBack(), async () => {
      await tx.unsafe(migration(UNDER_TEST));
      return readBack();
    });

    // sql-injection-ignore: same identifier, quoted
    await tx.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  });
}

describe('migration 135: the rows it inherits (R3)', () => {
  test('every row survives, budget-owned, attributed to no person', async () => {
    await replayInScratchSchema(async (rows) => {
      const seeded = seedRows();
      expect(rows).toHaveLength(seeded.length);
      // Not one row moved to a person. The budget is the only owner those rows
      // ever had, and inventing a user owner would credit a correction to
      // whoever happens to be a member.
      expect(rows.every((r) => r.owner_user_id === null)).toBe(true);
      expect(rows.every((r) => r.owner_budget_id !== null)).toBe(true);

      // Each row still carries the budget it belonged to and the name it
      // remembered: the migration renames the column, it does not re-key rows.
      const byName = new Map(rows.map((r) => [r.name, r]));
      for (const seed of seeded) {
        const row = byName.get(seed.name);
        expect(row).toBeDefined();
        expect(row!.owner_budget_id).toBe(seed.budget());
        expect(row!.upc).toBe(seed.upc);
        expect(row!.merchant_normalized).toBe(seed.merchant);
        expect(row!.abbreviation).toBe(seed.abbreviation);
      }
    });
  });

  test('re-running it changes nothing', async () => {
    await replayInScratchSchema(async (rows, reRun135) => {
      // Every statement is guarded (`IF EXISTS`, `IF NOT EXISTS`, a DO block
      // around the rename that has no such form). A migration that only runs
      // cleanly once is a migration nobody can re-apply to a database that
      // partially took it.
      const again = await reRun135();
      expect(again).toEqual(rows);
    });
  });
});
