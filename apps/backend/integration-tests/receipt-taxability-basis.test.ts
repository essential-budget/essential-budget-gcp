/**
 * Migration 138 and the rows it inherits: what happens to receipts stored
 * before their taxability was ever checked (slice E.7, R24, defect D-074).
 *
 * Two halves, because there are two claims:
 *
 * 1. THE MIGRATION, replayed over pre-existing rows. The only honest way to
 *    test what a migration does to rows that already exist is to have rows that
 *    already exist, so this replays the committed migration FILES into a
 *    scratch schema: 074 (the receipts table), then rows in the shape the
 *    estate holds today, then 138. Reading the files means the test cannot
 *    drift from the migration.
 * 2. THE REPORT, over seeded pre-fix rows in the real schema. A grocery receipt
 *    whose food lines carry the food / SNAP flag in `is_taxable` allocates its
 *    printed tax onto too small a base; labelled `unchecked`, the report
 *    re-corroborates it, refuses the claim and falls back to the honest
 *    proportional estimate, and stops calling any of it printed-code precise.
 *
 * The scratch schema lives inside one transaction on one connection: `SET LOCAL
 * search_path` puts it first, so unqualified names in the migration file
 * resolve to the copies while `budgets` still resolves to the real table the
 * foreign key needs. The transaction drops the schema at the end, and a failed
 * assertion rolls it back instead.
 */

import { describe, test, expect, beforeAll, afterAll } from 'bun:test';
import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { sql } from '../src/db/config';
import { createReceiptRepository } from '../src/repositories/receipt.repository';
import {
  buildTaxReport,
  taxReportToCsv,
} from '../src/services/receipt-tax-report.service';

const RUN_ID = randomUUID().replace(/-/g, '').slice(0, 12);
const FIREBASE_UID = (id: string) => `firebase_${id}`;
const MIGRATIONS = join(import.meta.dir, '..', 'migrations');
const migration = (file: string): string =>
  readFileSync(join(MIGRATIONS, file), 'utf-8');

const BEFORE = ['074_receipts.sql'];
const UNDER_TEST = '138_receipt_taxability_basis.sql';

let userId: string;
let budgetId: string;

beforeAll(async () => {
  userId = randomUUID();
  await sql`
    INSERT INTO users (id, firebase_uid, email)
    VALUES (${userId}, ${FIREBASE_UID(userId)}, ${`taxbasis-${RUN_ID}@example.com`})
  `;
  budgetId = randomUUID();
  await sql`
    INSERT INTO budgets (id, name, currency)
    VALUES (${budgetId}, ${`Taxability basis ${RUN_ID}`}, 'USD')
  `;
  await sql`
    INSERT INTO budget_access (budget_id, shared_with_user_id, shared_with_email,
                               permission, accepted_at)
    VALUES (${budgetId}, ${userId}, ${`taxbasis-${RUN_ID}@example.com`}, 'owner', NOW())
  `;
});

afterAll(async () => {
  await sql`DELETE FROM budgets WHERE id = ${budgetId}`;
  await sql`DELETE FROM users WHERE id = ${userId}`;
});

// ---------------------------------------------------------------------------
// 1. The migration, over rows that already exist
// ---------------------------------------------------------------------------

interface LabelledRow {
  fingerprint: string | null;
  user_corrected: boolean;
  taxability_basis: string;
}

/** The rows the estate holds before 138: one ordinary receipt, and one the
 * user has corrected by hand (the case the report must not second-guess). */
const SEED = [
  { fp: `fp-plain-${RUN_ID}`, corrected: false },
  { fp: `fp-corrected-${RUN_ID}`, corrected: true },
];

async function replayInScratchSchema(
  assertions: (
    rows: LabelledRow[],
    reRun: () => Promise<LabelledRow[]>,
    insertAfterMigration: (fp: string) => Promise<LabelledRow>,
  ) => Promise<void>,
): Promise<void> {
  const schema = `taxbasis_${RUN_ID}`;
  await sql.begin(async (tx) => {
    // sql-injection-ignore: `schema` is a hex run id, never caller input
    await tx.unsafe(`CREATE SCHEMA "${schema}"`);
    // sql-injection-ignore: same identifier, quoted
    await tx.unsafe(`SET LOCAL search_path TO "${schema}", public`);

    for (const file of BEFORE) await tx.unsafe(migration(file));

    const insertReceipt = async (fp: string, corrected: boolean) => {
      await tx`
        INSERT INTO receipts (budget_id, parse_status, merchant_raw, receipt_date,
                              tax_amount, total_amount, fingerprint, user_corrected)
        VALUES (${budgetId}::uuid, 'C', 'Publix', '2026-06-15', 70, 1070,
                ${fp}, ${corrected})
      `;
    };
    for (const row of SEED) await insertReceipt(row.fp, row.corrected);

    const readBack = async (): Promise<LabelledRow[]> =>
      await tx<LabelledRow[]>`
        SELECT fingerprint, user_corrected, taxability_basis
        FROM receipts ORDER BY fingerprint
      `;

    await tx.unsafe(migration(UNDER_TEST));

    await assertions(
      await readBack(),
      async () => {
        await tx.unsafe(migration(UNDER_TEST));
        return readBack();
      },
      async (fp: string) => {
        await insertReceipt(fp, false);
        const [row] = await tx<LabelledRow[]>`
          SELECT fingerprint, user_corrected, taxability_basis
          FROM receipts WHERE fingerprint = ${fp}
        `;
        return row!;
      },
    );

    // sql-injection-ignore: same identifier, quoted
    await tx.unsafe(`DROP SCHEMA "${schema}" CASCADE`);
  });
}

describe('migration 138: labelling the rows it inherits (R24)', () => {
  test('every receipt stored before it is labelled unchecked', async () => {
    await replayInScratchSchema(async (rows) => {
      expect(rows).toHaveLength(SEED.length);
      // Including the hand-corrected one: the label is a statement about what
      // CHECKED those values, and nothing checked either of them. What the
      // correction buys that receipt is decided by the report, which never
      // withdraws a value from it.
      expect(rows.map((r) => r.taxability_basis)).toEqual([
        'unchecked',
        'unchecked',
      ]);
      expect(rows.map((r) => r.user_corrected)).toEqual([true, false]);
    });
  });

  test('a receipt written after it is corroborated, and re-running changes nothing', async () => {
    await replayInScratchSchema(async (rows, reRun, insertAfterMigration) => {
      // The DEFAULT moves with the pipeline: a row written from here on comes
      // from the parse that corroborates taxability against the receipt's own
      // printed tax, so that is what it inherits.
      const fresh = await insertAfterMigration(`fp-fresh-${RUN_ID}`);
      expect(fresh.taxability_basis).toBe('corroborated');

      // Re-running must not re-label anything: a migration that only runs once
      // cannot be re-applied to a database that partially took it, and a second
      // pass that re-labelled would overwrite the state of every row written
      // between the two runs.
      const again = await reRun();
      expect(again).toEqual([...rows, fresh].sort(byFingerprint));
    });
  });
});

const byFingerprint = (a: LabelledRow, b: LabelledRow) =>
  (a.fingerprint ?? '').localeCompare(b.fingerprint ?? '');

// ---------------------------------------------------------------------------
// 2. The tax report, over seeded pre-fix rows
// ---------------------------------------------------------------------------

/**
 * A grocery basket taxed at 7% on the whole 10.00 of it. The register printed
 * the food / SNAP flag before the price and the tax mark after it, and the
 * pre-fix prompt read the first one, so both food lines are stored NOT taxable.
 * Trusted as stored, the 0.70 lands entirely on the 3.00 of soap: an implied
 * 23.3% no register charges.
 */
const GROCERY_LINES = [
  {
    line: 1,
    raw: 'GV MILK 1GAL F 4.00 F',
    nm: 'Milk',
    tot: 400,
    taxable: false,
  },
  {
    line: 2,
    raw: 'SARA LEE BREAD F 3.00 F',
    nm: 'Bread',
    tot: 300,
    taxable: false,
  },
  { line: 3, raw: 'DIAL SOAP BAR 3.00 T', nm: 'Soap', tot: 300, taxable: true },
];

let uncheckedId: string;
let correctedId: string;
let corroboratedId: string;

/** Seed three receipts that differ ONLY in what has ever checked them. */
async function seedReceipts(): Promise<void> {
  const repo = createReceiptRepository({ firebaseUid: FIREBASE_UID(userId) });
  const create = async (merchant: string, suffix: string) => {
    const receipt = await repo.create(userId, budgetId, {
      pst: 'C',
      mer: merchant,
      merN: merchant.toUpperCase(),
      dt: '2026-06-15',
      sub: 1000,
      tax: 70,
      tot: 1070,
      fp: `fp-${suffix}-${RUN_ID}`,
      createdBy: userId,
    });
    await repo.insertLineItems(
      userId,
      budgetId,
      receipt!.id,
      GROCERY_LINES.map((l) => ({ ...l, ded: true, catHint: 'Supplies' })),
    );
    return receipt!.id;
  };

  uncheckedId = await create('Publix', 'unchecked');
  correctedId = await create('Sprouts', 'corrected');
  corroboratedId = await create('Winn Dixie', 'corroborated');

  // Two of them are rows from before the fix. One of those the user has since
  // corrected by hand. The third keeps the label a fresh parse writes.
  await sql`
    UPDATE receipts SET taxability_basis = 'unchecked'
    WHERE id IN (${uncheckedId}::uuid, ${correctedId}::uuid)
  `;
  await sql`
    UPDATE receipts SET user_corrected = true WHERE id = ${correctedId}::uuid
  `;
}

describe('the tax report over rows stored before the taxability fix (D-074)', () => {
  beforeAll(seedReceipts);

  test('an unchecked receipt loses the claim its own tax refuses', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const lines = report.lines.filter((l) => l.receiptId === uncheckedId);
    const share = (name: string) =>
      lines.find((l) => l.lineName === name)!.allocatedTaxCents;

    // Spread across the basket the 0.70 was actually charged on, not heaped
    // onto the one line the food flag left flagged taxable.
    expect(share('Milk')).toBe(28);
    expect(share('Bread')).toBe(21);
    expect(share('Soap')).toBe(21);
    expect(lines.every((l) => l.taxBasis === 'estimate')).toBe(true);
    expect(report.anyEstimated).toBe(true);
  });

  test('a receipt corroborated at parse time is taken as stored', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const lines = report.lines.filter((l) => l.receiptId === corroboratedId);
    expect(lines.find((l) => l.lineName === 'Soap')!.allocatedTaxCents).toBe(
      70,
    );
    expect(lines.find((l) => l.lineName === 'Milk')!.allocatedTaxCents).toBe(0);
    expect(lines.every((l) => l.taxBasis === 'checked')).toBe(true);
  });

  test('a hand-corrected receipt keeps its values and is called unverified', async () => {
    const report = await buildTaxReport(userId, budgetId, 2026);
    const lines = report.lines.filter((l) => l.receiptId === correctedId);
    // Same stored numbers the unchecked receipt was refused for: nothing is
    // withdrawn from a receipt the user corrected.
    expect(lines.find((l) => l.lineName === 'Soap')!.allocatedTaxCents).toBe(
      70,
    );
    expect(lines.every((l) => l.taxBasis === 'unverified')).toBe(true);
  });

  test('the CSV states the real basis and never claims printed codes', async () => {
    const csv = taxReportToCsv(await buildTaxReport(userId, budgetId, 2026));
    expect(csv).not.toContain('printed codes');
    expect(csv).toContain('checked against receipt tax');
    expect(csv).toContain('unverified');
    expect(csv).toContain('estimate');
  });
});
