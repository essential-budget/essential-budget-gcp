/**
 * Unit coverage for the product name memory's WRITE path (receipt scan accuracy
 * S7a; receipt identity I.2, decisions D1/D3 and I1/I2/I5; barcode identity R2,
 * decisions B4/B5): a line-items save must record the names the user CHANGED,
 * under every key the receipt printed for them, for EACH owner the correction
 * belongs to, and `rememberProductNames` must bind them under the atomic
 * budget_access check.
 *
 * TWO OWNERS, AND THE ORDER IS THE CONTRACT (R2). A correction always writes
 * the person's row and, inside a shared budget, the budget's as well; the two
 * statements differ only in an owner column, an id and a conflict target, which
 * the repository composes as SQL fragments because Postgres takes no parameter
 * for either. The stub tags those fragments, so `owner` on a captured statement
 * is read off the column the statement was BUILT with rather than guessed from
 * its position. WHICH of the two actually writes is a property of the shared
 * test inside the statement, and no stub can evaluate SQL: that count - one row
 * in a private budget, two in a shared one - is proven against a real database
 * in `integration-tests/receipt-name-memory.test.ts`.
 *
 * The database behaviour - the two upserts, the RLS denial, the budget
 * boundary, the constraint that makes a label key belong to one product at a
 * time - is proven against a real database in
 * integration-tests/receipt-name-memory.test.ts. This drives the real
 * repository over the shared dispatching `sql` stub
 * (`support/receipt-edit-sql-stub.ts`, a `transactionClient` binds
 * `this.sqlClient`), so the same code is exercised by the unit suite that
 * collects coverage from, and the stub captures the statements actually issued and
 * the values actually bound, so the assertions are about the real query rather
 * than a canned response.
 *
 * The save's OTHER decision - whether it changed anything that reaches shared
 * data, which sets `user_corrected` (I8/OD-1) - is covered by
 * `receipt-edit-corrected-flag.test.ts`. Nothing here asserts that flag, so the
 * stub answers the before and after line reads with the same rows.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptRepository } from '../receipt.repository';
import { isVersionConflictError } from '../../errors/version-conflict.error';
import { rememberedNamesToken } from '../../services/receipt-name-memory';
import {
  BUDGET,
  PG_USER,
  RECEIPT,
  makeReceiptRow,
  stubbedReceiptRepo,
  type StubConfig,
  type StubStoredLine,
} from './support/receipt-edit-sql-stub';

const SABRA = '040822346130';
const PAPER_TOWELS = '194346066780';

/** Printed lines, and the identity key each one normalizes to (I2). */
const SABRA_RAW = 'SBR 8OZ PN 040822346130 F 2.97 N';
const SABRA_LABEL = 'SBR 8OZ PN 040822346130 F';
const TOWELS_RAW = 'GV PREM 6M 194346066780 8.97 X';
/** Publix: no printed code at all, a multi-buy offer, a trailing tax mark. */
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
/** Publix again: a product name that ENDS in a one-letter word. */
const VEGGIE_LABEL = 'VEGGIE COMBO BRW R';
const WALMART = 'WALMART';
const PUBLIX = 'PUBLIX';

/** A line the receipt held BEFORE the save. `raw` is required: a fixture whose
 * stored printed line does not match the payload would silently switch the
 * label key off and leave every assertion below passing for the wrong reason. */
interface PreviousStoredLine {
  upc: string | null;
  name: string | null;
  raw: string;
}

/** The lines the receipt held BEFORE the save, as stored rows. */
function storedLines(previous: PreviousStoredLine[]): StubStoredLine[] {
  return previous.map((line, index) => ({
    id: `li-${index + 1}`,
    receipt_id: RECEIPT,
    budget_id: BUDGET,
    line_no: index + 1,
    raw_text: line.raw,
    upc: line.upc,
    name_normalized: line.name,
    brand: null,
    product_canonical: null,
    quantity: null,
    unit: null,
    unit_price: null,
    total_price: 297,
    is_discount: false,
    category_hint: null,
    is_taxable: null,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-08-09T12:00:00.000Z'),
  }));
}

function repo(
  previous: PreviousStoredLine[],
  merchantNormalized: string | null = WALMART,
  /** What this budget already calls these products, as the save's memory read
   * returns it (I.5). Default: a budget that has named nothing. */
  rememberedRows: StubConfig['rememberedRows'] = [],
  /** What the receipt's labels already pair to (B.2). Default: nothing. */
  pairedRows: StubConfig['pairedRows'] = [],
  /** Make the save's pairing read fail (review finding R1-4). */
  pairingReadFails = false,
) {
  const lines = storedLines(previous);
  return stubbedReceiptRepo({
    rememberedRows,
    pairedRows,
    pairingReadFails,
    // A receipt whose printed money matches the fixture lines below.
    current: makeReceiptRow({
      merchant_normalized: merchantNormalized,
      subtotal_amount: 1194,
      tax_amount: 0,
      tip_amount: null,
      total_amount: 1194,
      needs_review: false,
    }),
    lineRows: [],
    previousLines: lines,
    nextLines: lines,
  });
}

describe('product name memory write path (S7a)', () => {
  it('records the name the save CHANGED, and only that one', async () => {
    const { receipts, memoryWrites, memoryInserts } = repo([
      { upc: SABRA, name: "Sweet Baby Ray's Barbecue Sauce", raw: SABRA_RAW },
      { upc: PAPER_TOWELS, name: 'Great Value Paper Towels', raw: TOWELS_RAW },
    ]);

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      {
        line: 1,
        raw: SABRA_RAW,
        upc: SABRA,
        nm: 'Sabra Roasted Pine Nut Hummus',
        tot: 297,
      },
      {
        line: 2,
        raw: TOWELS_RAW,
        upc: PAPER_TOWELS,
        nm: 'Great Value Paper Towels',
        tot: 897,
      },
    ]);

    const writes = memoryWrites();
    // ONE correction, TWO owners: the person's row and the budget's, in that
    // order (R2). Only the first value differs - the owner the row is keyed on.
    expect(writes).toHaveLength(2);
    expect(memoryInserts().map((i) => i.owner)).toEqual(['user', 'budget']);
    for (const [index, owner] of [PG_USER, BUDGET].entries()) {
      // owner, code, name, merchant, label - and nothing else the row could
      // carry (D3) - then the budget and user of the atomic permission check.
      expect(writes[index]).toEqual([
        owner,
        SABRA,
        'Sabra Roasted Pine Nut Hummus',
        WALMART,
        SABRA_LABEL,
        BUDGET,
        PG_USER,
      ]);
    }
  });

  it('writes nothing when the save changed no name', async () => {
    const { receipts, memoryWrites } = repo([
      { upc: SABRA, name: 'Sabra Hummus', raw: SABRA_RAW },
    ]);

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: SABRA_RAW, upc: SABRA, nm: 'Sabra Hummus', tot: 299 },
    ]);

    expect(memoryWrites()).toEqual([]);
  });

  it("binds the permission check into every owner's statement (R5)", async () => {
    // The permission check is embedded in the INSERT itself, so the budget and
    // the user are bound INTO the statement rather than checked before it -
    // for the person's row as much as the budget's, because the authority to
    // record a correction is edit access on the budget it was made in.
    const { receipts, memoryInserts } = repo([]);

    await receipts.rememberProductNames(PG_USER, BUDGET, [
      { upc: SABRA, name: 'Sabra Hummus' },
    ]);
    const inserts = memoryInserts();
    expect(inserts.map((i) => i.owner)).toEqual(['user', 'budget']);
    expect(inserts[0]!.values[0]).toBe(PG_USER);
    expect(inserts[1]!.values[0]).toBe(BUDGET);
    for (const insert of inserts) {
      expect(insert.text).toContain('FROM budget_access ba');
      expect(insert.text).toContain(
        "ba.permission IN ('edit', 'owner')".replace(/\s+/g, ' '),
      );
      expect(insert.values).toContain(PG_USER);
      expect(insert.values).toContain(BUDGET);
    }
  });

  it('never writes a key that is not a printed product code (D1)', async () => {
    const { receipts, memoryWrites } = repo([]);

    await receipts.rememberProductNames(PG_USER, BUDGET, [
      { upc: 'not-a-code', name: 'Junk key' },
      { upc: '1234', name: 'Outside the PLU band' },
      { upc: '', name: 'Nothing at all' },
      { upc: null, name: 'No key of any kind' },
    ]);
    expect(memoryWrites()).toEqual([]);
  });

  it('a denied write is silent: no row, no throw, the save stands', async () => {
    // The atomic EXISTS check fails by writing nothing, which must not turn
    // into an error that fails the line-items save the correction came from.
    const denied = (() => {
      const fn = () => Promise.resolve([]);
      return createReceiptRepository({
        transactionClient: fn as unknown as postgres.TransactionSql,
        firebaseUid: 'fb-uid',
        eventQueue: [],
      });
    })();

    expect(
      await denied.rememberProductNames(PG_USER, BUDGET, [
        { upc: SABRA, name: 'Sabra Hummus' },
      ]),
    ).toBeUndefined();
  });
});

/**
 * The second key on the write path (I.2): the merchant plus the label the
 * register printed.
 *
 * Five of six sampled chains print no usable product code, so before this key
 * existed those corrections were recorded against nothing at all.
 */
describe('product name memory write path: the merchant + label key (I.2)', () => {
  it('a coded line writes ONE row per owner carrying both keys', async () => {
    const { receipts, memoryInserts } = repo([
      { upc: SABRA, name: 'Wrong', raw: SABRA_RAW },
    ]);

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: SABRA_RAW, upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
    ]);

    const inserts = memoryInserts();
    // One row PER OWNER, each carrying both keys (R2).
    expect(inserts).toHaveLength(2);
    // The code is the stronger identity, so it is the conflict target; the
    // label rides along on the same row rather than starting a second one.
    expect(inserts[0]!.fragments).toContain('(owner_user_id, upc)');
    expect(inserts[1]!.fragments).toContain('(owner_budget_id, upc)');
    for (const [index, owner] of [PG_USER, BUDGET].entries()) {
      expect(inserts[index]!.values).toEqual([
        owner,
        SABRA,
        'Sabra Hummus',
        WALMART,
        SABRA_LABEL,
        BUDGET,
        PG_USER,
      ]);
    }
  });

  it('an uncoded line writes a row keyed on the label alone', async () => {
    const { receipts, memoryInserts } = repo(
      [{ upc: null, name: 'Green Beans', raw: BEANS_RAW }],
      PUBLIX,
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      {
        line: 1,
        raw: BEANS_RAW,
        nm: 'Greenwise Organic Low-Sodium Black Beans',
        tot: 100,
      },
    ]);

    const inserts = memoryInserts();
    expect(inserts).toHaveLength(2);
    expect(inserts[0]!.fragments).toContain(
      '(owner_user_id, merchant_normalized, abbreviation)',
    );
    expect(inserts[1]!.fragments).toContain(
      '(owner_budget_id, merchant_normalized, abbreviation)',
    );
    // No `upc` column at all: there is no code to write, and a NULL one would
    // be indistinguishable from a code the line failed to yield. The owner
    // column is the fragment; the rest of the list is the statement's own text.
    expect(inserts[0]!.fragments).toContain('owner_user_id');
    expect(inserts[0]!.text).toContain(
      ', name, merchant_normalized, abbreviation)',
    );
    // And the upsert refuses to touch a CODED row. The release that runs first
    // clears the coded holders this transaction can SEE, but a concurrent coded
    // claim can commit between the two statements, and this upsert conflicts on
    // the label itself - Postgres resolves that onto the winner's row down the
    // `DO UPDATE` path rather than raising. The guard is what keeps a
    // correction with no code from renaming the product a code is remembered
    // by; without it the invariant rests on the ORDER of two statements.
    expect(inserts[0]!.text).toContain(
      'DO UPDATE SET name = EXCLUDED.name WHERE receipt_product_names.upc IS NULL',
    );
    for (const [index, owner] of [PG_USER, BUDGET].entries()) {
      expect(inserts[index]!.values).toEqual([
        owner,
        'Greenwise Organic Low-Sodium Black Beans',
        PUBLIX,
        BEANS_LABEL,
        BUDGET,
        PG_USER,
      ]);
    }
  });

  it('a receipt that named no merchant writes the code key alone (I5)', async () => {
    const { receipts, memoryInserts } = repo(
      [{ upc: SABRA, name: 'Wrong', raw: SABRA_RAW }],
      null,
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: SABRA_RAW, upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
    ]);

    const inserts = memoryInserts();
    expect(inserts).toHaveLength(2);
    for (const [index, owner] of [PG_USER, BUDGET].entries()) {
      expect(inserts[index]!.values).toEqual([
        owner,
        SABRA,
        'Sabra Hummus',
        null,
        null,
        BUDGET,
        PG_USER,
      ]);
    }
  });

  it('an unnamed merchant on an uncoded line writes nothing at all (I5)', async () => {
    // No code and no merchant to scope the label by: there is no identity to
    // attach the name to, and a shared "unnamed merchant" namespace would put
    // every store's abbreviations in one bucket.
    const { receipts, memoryInserts } = repo(
      [{ upc: null, name: 'Green Beans', raw: BEANS_RAW }],
      null,
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: BEANS_RAW, nm: 'Black Beans', tot: 100 },
    ]);

    expect(memoryInserts()).toEqual([]);
  });

  it('half a two-part key is not a key', async () => {
    // The schema states this as a CHECK; the write path must meet it by
    // skipping the label rather than by raising a constraint error inside the
    // transaction that carries the user's save.
    const { receipts, memoryInserts } = repo([]);

    await receipts.rememberProductNames(PG_USER, BUDGET, [
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: 'Merchant only',
      },
      {
        upc: SABRA,
        merchant: null,
        abbreviation: SABRA_LABEL,
        name: 'Label only',
      },
      {
        upc: SABRA,
        merchant: '  ',
        abbreviation: SABRA_LABEL,
        name: 'Blank merchant',
      },
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: '  ',
        name: 'Blank label',
      },
      {
        upc: null,
        merchant: WALMART,
        abbreviation: null,
        name: 'Nothing usable',
      },
    ]);

    const inserts = memoryInserts();
    // Four coded entries still write their code key, once per owner; the
    // keyless one writes nothing. None of the five carries a half-formed label.
    expect(inserts).toHaveLength(8);
    for (const insert of inserts) {
      expect(insert.fragments).toContain(
        insert.owner === 'user'
          ? '(owner_user_id, upc)'
          : '(owner_budget_id, upc)',
      );
      expect(insert.values.slice(3, 5)).toEqual([null, null]);
    }
  });

  it('a CODED correction releases the label key, then claims it', async () => {
    const { receipts, memoryReleases } = repo([
      { upc: SABRA, name: 'Wrong', raw: SABRA_RAW },
    ]);

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: SABRA_RAW, upc: SABRA, nm: 'Sabra Hummus', tot: 297 },
    ]);

    const releases = memoryReleases();
    // Two statements per owner: a label belongs to one product at a time WITHIN
    // one owner's rows, so the person's rows and the budget's are released
    // separately (R2).
    expect(releases).toHaveLength(4);
    expect(releases.map((r) => r.owner)).toEqual([
      'user',
      'user',
      'budget',
      'budget',
    ]);
    for (const [update, remove] of [
      [releases[0]!, releases[1]!],
      [releases[2]!, releases[3]!],
    ]) {
      // A row that also holds a code keeps its code and its name: the code is
      // the stronger identity, so surrendering the label costs it nothing. The
      // claiming code is excluded, because the upsert below updates that row.
      expect(update.text).toContain('UPDATE receipt_product_names');
      expect(update.text).toContain(
        'SET merchant_normalized = NULL, abbreviation = NULL',
      );
      expect(update.text).toContain('rpn.upc IS NOT NULL');
      expect(update.text).toContain('rpn.upc IS DISTINCT FROM');
      expect(update.values).toEqual([
        WALMART,
        SABRA_LABEL,
        SABRA,
        BUDGET,
        PG_USER,
      ]);
      // A row with no code has nothing left to be found by, and the schema
      // refuses a keyless row, so it goes.
      expect(remove.text).toContain('DELETE FROM receipt_product_names');
      expect(remove.text).toContain('rpn.upc IS NULL');
      expect(remove.values).toEqual([WALMART, SABRA_LABEL, BUDGET, PG_USER]);
    }
    // Every release carries the same atomic permission check as the write.
    for (const release of releases) {
      expect(release.text).toContain('FROM budget_access ba');
      expect(release.values).toContain(PG_USER);
    }
  });

  it('an UNCODED correction releases the label from a coded row, and keeps that row', async () => {
    // The other direction, and the one the label upsert cannot survive on its
    // own: its conflict target IS the label, so a coded row holding it would be
    // renamed to this product in place - keeping its code, losing its name.
    const { receipts, memoryReleases } = repo(
      [{ upc: null, name: 'Wrong', raw: BEANS_RAW }],
      PUBLIX,
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: BEANS_RAW, nm: 'Organic Black Beans', tot: 100 },
    ]);

    const releases = memoryReleases();
    // ONE statement per owner: the coded holder gives the label up, and the row
    // with no code is the conflict target the upsert renames in place, so
    // deleting it would throw away the row the write is aiming at.
    expect(releases).toHaveLength(2);
    expect(releases.map((r) => r.owner)).toEqual(['user', 'budget']);
    for (const release of releases) {
      expect(release.text).toContain('UPDATE receipt_product_names');
      expect(release.text).toContain(
        'SET merchant_normalized = NULL, abbreviation = NULL',
      );
      expect(release.text).toContain('rpn.upc IS NOT NULL');
      // No code of its own, so no coded row is spared: `IS DISTINCT FROM NULL`
      // holds for every one of them, where `<> NULL` would hold for none.
      expect(release.text).toContain('rpn.upc IS DISTINCT FROM');
      expect(release.values).toEqual([
        PUBLIX,
        BEANS_LABEL,
        null,
        BUDGET,
        PG_USER,
      ]);
      expect(release.text).toContain('FROM budget_access ba');
    }
  });

  it('a code-only correction displaces nothing', async () => {
    // It claims no label, so nothing can be holding one it wants and the
    // release statements must not run at all.
    const { receipts, memoryReleases, memoryInserts } = repo([]);

    await receipts.rememberProductNames(PG_USER, BUDGET, [
      { upc: SABRA, name: 'Code only' },
    ]);

    expect(memoryReleases()).toEqual([]);
    expect(memoryInserts()).toHaveLength(2);
  });

  it('a code-only correction never erases a label key already recorded', async () => {
    // The same product corrected again from a receipt whose merchant did not
    // parse must not cost the budget the label key an earlier receipt gave it.
    const { receipts, memoryInserts } = repo([]);

    await receipts.rememberProductNames(PG_USER, BUDGET, [
      { upc: SABRA, name: 'Sabra Hummus' },
    ]);

    for (const insert of memoryInserts()) {
      expect(insert.text).toContain(
        'merchant_normalized = COALESCE( EXCLUDED.merchant_normalized, receipt_product_names.merchant_normalized )',
      );
      expect(insert.text).toContain(
        'abbreviation = COALESCE( EXCLUDED.abbreviation, receipt_product_names.abbreviation )',
      );
    }
  });
});

/**
 * The write path's other direction: a name the user CLEARED (I.5, I9).
 *
 * The memory holds a name and the column is NOT NULL, so "this budget has no
 * name for this product" is the row not being there. A clear that wrote nothing
 * left the read re-deriving the deleted name straight back onto the screen -
 * the record lost the name, the receipt left the community pool, and the user
 * saw the same card they started with.
 */
describe('product name memory write path: a name CLEARED (I.5, I9)', () => {
  it('deletes the row the CODE identifies, and writes nothing', async () => {
    const { receipts, memoryReleases, memoryInserts } = repo(
      [{ upc: SABRA, name: 'Sbr 8oz Pn', raw: SABRA_RAW }],
      WALMART,
      [
        {
          upc: SABRA,
          merchant: WALMART,
          abbreviation: SABRA_LABEL,
          name: 'Sabra Hummus 8oz',
        },
      ],
    );

    // The payload the editor sends for a line whose name input was emptied.
    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: SABRA_RAW, upc: SABRA, tot: 297 },
    ]);

    const releases = memoryReleases();
    // A clear withdraws BOTH owners' answers: leaving the budget's row standing
    // would put the name the person just deleted straight back on the next read.
    expect(releases).toHaveLength(2);
    expect(releases.map((r) => r.owner)).toEqual(['user', 'budget']);
    for (const release of releases) {
      expect(release.text).toContain('DELETE FROM receipt_product_names');
      expect(release.text).toContain('rpn.upc = ');
      // That row carries its label with it, so the line stops resolving on
      // either key at once - and the permission check is embedded in the
      // statement, exactly as it is in the write.
      expect(release.values).toEqual([SABRA, BUDGET, PG_USER]);
      expect(release.text).toContain('FROM budget_access ba');
    }
    expect(memoryInserts()).toEqual([]);
  });

  it('withdraws the LABEL, sparing the NAME a coded row holds', async () => {
    // Five chains in six print no code, so this is the ordinary clear. The row
    // whose only identity is the label goes; a row that also carries a code is
    // a product remembered by that code, and only surrenders the label.
    const { receipts, memoryReleases, memoryInserts } = repo(
      [{ upc: null, name: 'Green Beans', raw: BEANS_RAW }],
      PUBLIX,
      [
        {
          upc: null,
          merchant: PUBLIX,
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Organic Black Beans',
        },
      ],
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: BEANS_RAW, tot: 100 },
    ]);

    const releases = memoryReleases();
    expect(releases).toHaveLength(4);
    expect(releases.map((r) => r.owner)).toEqual([
      'user',
      'user',
      'budget',
      'budget',
    ]);
    for (const [update, remove] of [
      [releases[0]!, releases[1]!],
      [releases[2]!, releases[3]!],
    ]) {
      expect(update.text).toContain('UPDATE receipt_product_names');
      expect(update.text).toContain(
        'SET merchant_normalized = NULL, abbreviation = NULL',
      );
      expect(update.text).toContain('rpn.upc IS NOT NULL');
      // No code of its own, so every coded holder gives the label up: the clear
      // has to reach the row that was ANSWERING for this line.
      expect(update.values).toEqual([
        PUBLIX,
        BEANS_LABEL,
        null,
        BUDGET,
        PG_USER,
      ]);
      expect(remove.text).toContain('DELETE FROM receipt_product_names');
      expect(remove.text).toContain('rpn.upc IS NULL');
      expect(remove.values).toEqual([PUBLIX, BEANS_LABEL, BUDGET, PG_USER]);
    }
    expect(memoryInserts()).toEqual([]);
  });

  it('touches nothing when the memory never named the line', async () => {
    // The screen was showing the row's own stored name, so the record taking
    // the blank is the whole edit. A delete here would be aimed at a key
    // nobody ever corrected.
    const { receipts, memoryReleases, memoryInserts } = repo(
      [{ upc: null, name: 'Green Beans', raw: BEANS_RAW }],
      PUBLIX,
    );

    await receipts.replaceLineItems(PG_USER, BUDGET, RECEIPT, [
      { line: 1, raw: BEANS_RAW, tot: 100 },
    ]);

    expect(memoryReleases()).toEqual([]);
    expect(memoryInserts()).toEqual([]);
  });
});

describe('product name memory read path (S7b/S8/I.3)', () => {
  /** One remembered row as the read's SELECT returns it. `merchant` is the
   * row's own `merchant_normalized`: the code arm of the query is deliberately
   * not merchant-scoped, so a returned row can belong to another store (I7). */
  interface MemoryRow {
    upc: string | null;
    merchant: string | null;
    abbreviation: string | null;
    name: string;
    /** True on the person's own row, false on the budget's (R2 precedence). */
    mine?: boolean;
  }

  /** A repository whose memory read answers with `rows`, capturing the query
   * text and the values it bound. */
  function readingRepo(rows: MemoryRow[]) {
    const reads: Array<{ text: string; values: unknown[] }> = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      if (/FROM receipt_product_names rpn/.test(q)) {
        reads.push({ text: q.replace(/\s+/g, ' ').trim(), values });
        return Promise.resolve(rows);
      }
      return Promise.resolve([]);
    };
    return {
      reads,
      receipts: createReceiptRepository({
        transactionClient: fn as unknown as postgres.TransactionSql,
        firebaseUid: 'fb-uid',
        eventQueue: [],
      }),
    };
  }

  it('asks about both keys in ONE query, deduped (S7b, I.3)', async () => {
    const { reads, receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: SABRA_LABEL,
        name: 'Sabra Hummus',
      },
      {
        upc: null,
        merchant: WALMART,
        abbreviation: BEANS_LABEL,
        name: 'Greenwise Black Beans',
      },
    ]);

    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: SABRA, name: null, rawText: SABRA_RAW }, // printed twice
        { upc: 'not-a-code', name: null, rawText: BEANS_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );

    expect(found.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(found.byLabel.get(BEANS_LABEL)).toBe('Greenwise Black Beans');
    // One query, not one per key and not one per line.
    expect(reads).toHaveLength(1);
    expect(reads[0]!.values).toContain(BUDGET);
    expect(reads[0]!.values).toContain(PG_USER);
    expect(reads[0]!.values).toContainEqual([SABRA]);
    expect(reads[0]!.values).toContainEqual([SABRA_LABEL, BEANS_LABEL]);
  });

  it("reads BOTH owners, and the person's answer wins (R2, B4/B5)", async () => {
    // The same product named twice: once by this person, once by the budget
    // they share. The person corrected it, so the person's name is what they
    // see - in this budget and in every other one they open (B4). The budget's
    // row is what the OTHER members get, and what this person falls back to for
    // a product they have never named themselves.
    const { reads, receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: "The household's name",
        mine: false,
      },
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: 'My own name',
        mine: true,
      },
      {
        upc: null,
        merchant: WALMART,
        abbreviation: BEANS_LABEL,
        name: "The household's beans",
        mine: false,
      },
    ]);

    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );

    expect(found.byCode.get(SABRA)).toBe('My own name');
    // Per KEY, not per row: the budget still answers the label this person
    // never corrected.
    expect(found.byLabel.get(BEANS_LABEL)).toBe("The household's beans");
    // Still ONE query, and it selects both owners under one membership check.
    expect(reads).toHaveLength(1);
    expect(reads[0]!.text).toContain('rpn.owner_user_id =');
    expect(reads[0]!.text).toContain('rpn.owner_budget_id =');
    expect(reads[0]!.text).toContain('(rpn.owner_user_id IS NOT NULL) AS mine');
    expect(reads[0]!.text).toContain('FROM budget_access ba');
  });

  it("keeps the BUDGET'S own answers reachable apart from the merge (B5)", async () => {
    // The merge above is what a person SEES. What may be WRITTEN into a row the
    // whole household reads is narrower: only a correction made in THIS budget.
    // So the read hands back both, and a caller that persists a resolved name
    // (the parse worker, into `name_normalized`) takes this arm - without it,
    // the person's private name is indistinguishable from the budget's once the
    // two are merged, and the parse would store it for every member to read.
    const { receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: "The household's name",
        mine: false,
      },
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: 'My own name',
        mine: true,
      },
      {
        upc: null,
        merchant: WALMART,
        abbreviation: BEANS_LABEL,
        name: 'My own beans',
        mine: true,
      },
    ]);

    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );

    expect(found.byCode.get(SABRA)).toBe('My own name');
    expect(found.budgetOwned.byCode.get(SABRA)).toBe("The household's name");
    // A key only the PERSON has named is absent from the budget's arm entirely,
    // rather than falling back to their answer.
    expect(found.byLabel.get(BEANS_LABEL)).toBe('My own beans');
    expect(found.budgetOwned.byLabel.get(BEANS_LABEL)).toBeUndefined();
  });

  it('falls back to the budget when the person has named nothing', async () => {
    // Falsifies the test above: with no row of their own the person reads the
    // budget's, so precedence is a preference and never a filter.
    const { receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: null,
        name: "The household's name",
        mine: false,
      },
    ]);
    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      WALMART,
    );
    expect(found.byCode.get(SABRA)).toBe("The household's name");
  });

  it("reads each row's OWN merchant, not just its keys (I7)", async () => {
    // The column that makes the merchant comparison below possible at all: a
    // SELECT that returned the two keys and the name could not tell a label
    // recorded here from one recorded at another store.
    const { reads, receipts } = readingRepo([]);
    await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      WALMART,
    );
    expect(reads[0]!.text).toContain('rpn.merchant_normalized AS merchant');
  });

  it('scopes the label arm to the merchant IN THE QUERY (I7)', async () => {
    // The label ARM never even fetches another store's row: the merchant is
    // bound, and the predicate that uses it is in the statement. (The CODE arm
    // is unscoped on purpose, which is why the merchant is also compared when
    // the rows are indexed - the two tests below.)
    const { reads, receipts } = readingRepo([]);
    await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      PUBLIX,
    );
    expect(reads[0]!.text).toContain('rpn.merchant_normalized =');
    expect(reads[0]!.values).toContain(PUBLIX);
  });

  it('indexes a row only under the key it was ASKED about', async () => {
    // A row matched on its code also carries the label the coded line printed
    // when it was corrected. This receipt never printed that label, so putting
    // it in the label map would let a line resolve on a key the receipt did not
    // derive - a lookup nothing asked for.
    const { receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: VEGGIE_LABEL,
        name: 'Sabra Hummus',
      },
    ]);
    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [{ upc: SABRA, name: null, rawText: SABRA_RAW }],
      WALMART,
    );
    expect(found.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(found.byLabel.size).toBe(0);
  });

  it("a row pulled in by its CODE never lends another store's label (I7)", async () => {
    // The row the SHIPPED query really returns: the code arm is not
    // merchant-scoped, so a Publix correction carrying BOTH keys comes back for
    // this Walmart receipt's coded line. Its Publix label must not then answer
    // for the uncoded Walmart line that prints the same abbreviation - that
    // line was never named at this store.
    const { receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: PUBLIX,
        abbreviation: BEANS_LABEL,
        name: 'Named at Publix',
      },
    ]);
    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );
    // The code still resolves: a printed code is the same product anywhere.
    expect(found.byCode.get(SABRA)).toBe('Named at Publix');
    expect([...found.byLabel]).toEqual([]);
  });

  it("a row pulled in by its CODE DOES lend this store's label", async () => {
    // The control: the same row, the same call, only the merchant it was
    // recorded at changed. The silence above is the merchant comparison, not a
    // label that never matched.
    const { receipts } = readingRepo([
      {
        upc: SABRA,
        merchant: WALMART,
        abbreviation: BEANS_LABEL,
        name: 'Named at Walmart',
      },
    ]);
    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );
    expect(found.byLabel.get(BEANS_LABEL)).toBe('Named at Walmart');
  });

  it('a receipt with neither key costs no query at all', async () => {
    let queries = 0;
    const fn = () => {
      queries += 1;
      return Promise.resolve([]);
    };
    const receipts = createReceiptRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
      eventQueue: [],
    });

    // No usable code, and no merchant to scope a label by (I5).
    const found = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: '', name: null, rawText: BEANS_RAW },
        { upc: 'x', name: null, rawText: BEANS_RAW },
      ],
      null,
    );
    expect(found.byCode.size).toBe(0);
    expect(found.byLabel.size).toBe(0);
    expect(queries).toBe(0);
  });

  /**
   * A repository whose LINE read answers with `lines` and whose MEMORY read
   * answers with `memory`, capturing what the memory read was asked.
   *
   * The capture is the point: since I.4 the flag is resolved in TypeScript over
   * `findRememberedProductNames`, so what the line read hands it - each line's
   * printed text and the RECEIPT's merchant - is what decides whether the label
   * key can be asked about at all. A wiring that dropped either would leave the
   * flag silently code-only again, which is the state this slice ends.
   */
  function lineReadingRepo(
    lines: Array<Record<string, unknown>>,
    memory: MemoryRow[],
    /** The rows the PAIRING read returns: a label joined to its record (B.2). */
    paired: Array<Record<string, unknown>> = [],
    /** Make the pairing read reject, as an outage of that table would. */
    pairingReadFails = false,
  ) {
    const asked: Array<{ values: unknown[] }> = [];
    const pairingAsked: Array<{ values: unknown[] }> = [];
    const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
      const q = strings.join(' ');
      if (/FROM receipt_line_items rli/.test(q)) return Promise.resolve(lines);
      if (/FROM receipt_product_names rpn/.test(q)) {
        asked.push({ values });
        return Promise.resolve(memory);
      }
      if (/DISTINCT ON \(p\.abbreviation\)/.test(q)) {
        pairingAsked.push({ values });
        if (pairingReadFails) {
          return Promise.reject(new Error('pairing read down'));
        }
        return Promise.resolve(paired);
      }
      return Promise.resolve([]);
    };
    return {
      asked,
      pairingAsked,
      receipts: createReceiptRepository({
        transactionClient: fn as unknown as postgres.TransactionSql,
        firebaseUid: 'fb-uid',
        eventQueue: [],
      }),
    };
  }

  /** A pairing row as the pairing read's join returns it (B.2). */
  const pairedRow = (
    over: Partial<Record<string, unknown>> & { abbreviation: string },
  ): Record<string, unknown> => ({
    merchant_normalized: WALMART,
    id: 'rec-1',
    owner_user_id: PG_USER,
    gtin: '00049000028911',
    gtin_provenance: 'decoder_verified',
    name: null,
    name_provenance: null,
    size_quantity: null,
    size_unit: null,
    pack_count: null,
    size_provenance: null,
    photo_object_path: null,
    photo_provenance: null,
    updated_at: new Date('2026-08-16T09:30:00.000Z'),
    ...over,
  });

  /** One stored line as the receipt's line read returns it. */
  const storedLine = (
    over: Partial<Record<string, unknown>> & { id: string; line_no: number },
  ): Record<string, unknown> => ({
    receipt_id: RECEIPT,
    budget_id: BUDGET,
    raw_text: SABRA_RAW,
    upc: null,
    name_normalized: null,
    total_price: 297,
    is_discount: false,
    is_tax_deductible: false,
    taxonomy_version: 1,
    created_at: new Date('2026-08-09T12:00:00.000Z'),
    receipt_merchant: WALMART,
    ...over,
  });

  it('flags the lines whose name this budget gave them, on EITHER key (S8, I.4)', async () => {
    // The flag is derived by resolving each stored line through the memory -
    // code first, then this receipt's merchant plus the printed label - and
    // comparing the answer with the name the line stores.
    const { receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: SABRA_RAW,
          upc: SABRA,
          name_normalized: 'Sabra Roasted Pine Nut Hummus',
        }),
        storedLine({
          id: 'li-2',
          line_no: 2,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Greenwise Organic Black Beans',
        }),
        storedLine({
          id: 'li-3',
          line_no: 3,
          raw_text: TOWELS_RAW,
          upc: PAPER_TOWELS,
          name_normalized: 'Great Value Paper Towels',
        }),
      ],
      [
        {
          upc: SABRA,
          merchant: null,
          abbreviation: null,
          name: 'Sabra Roasted Pine Nut Hummus',
        },
        {
          upc: null,
          merchant: WALMART,
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Organic Black Beans',
        },
      ],
    );

    const lines = await receipts.getLineItems(PG_USER, BUDGET, RECEIPT);
    expect(lines[0]!.rem).toBe(true);
    // The line that prints NO code: unreachable by the code-only join this
    // slice replaces, and the case at five of the six sampled chains.
    expect(lines[1]!.rem).toBe(true);
    // Absent, not false: the flag marks the exception, and the wire row stays
    // the same shape it was for every line the parser named.
    expect('rem' in lines[2]!).toBe(false);
  });

  it("asks the memory with the STORED lines' keys and the RECEIPT's merchant", async () => {
    const { asked, receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: SABRA_RAW,
          upc: SABRA,
          name_normalized: 'Sabra Hummus',
        }),
        storedLine({
          id: 'li-2',
          line_no: 2,
          raw_text: BEANS_RAW,
          name_normalized: 'Greenwise Black Beans',
        }),
      ],
      [],
    );

    await receipts.getLineItems(PG_USER, BUDGET, RECEIPT);

    // One read for the whole receipt, not one per line, and it carries both
    // key sets plus the merchant that scopes the label one (I5/I7).
    expect(asked).toHaveLength(1);
    expect(asked[0]!.values).toContain(BUDGET);
    expect(asked[0]!.values).toContain(PG_USER);
    expect(asked[0]!.values).toContain(WALMART);
    expect(asked[0]!.values).toContainEqual([SABRA]);
    expect(asked[0]!.values).toContainEqual([SABRA_LABEL, BEANS_LABEL]);
  });

  it('a receipt whose merchant did not parse asks about its codes alone (I5)', async () => {
    // Without a merchant there is no label scope, and one shared namespace
    // would collapse every store's abbreviations together.
    const { asked, receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: SABRA_RAW,
          upc: SABRA,
          name_normalized: 'Sabra Hummus',
        }),
      ],
      [],
    );
    const noMerchant = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: SABRA_RAW,
          upc: SABRA,
          name_normalized: 'Sabra Hummus',
          receipt_merchant: null,
        }),
      ],
      [],
    );

    await receipts.getLineItems(PG_USER, BUDGET, RECEIPT);
    await noMerchant.receipts.getLineItems(PG_USER, BUDGET, RECEIPT);

    expect(asked[0]!.values).toContainEqual([SABRA_LABEL]);
    expect(noMerchant.asked[0]!.values).toContainEqual([]);
    expect(noMerchant.asked[0]!.values).not.toContain(WALMART);
  });

  it('a receipt with no lines costs no memory read at all', async () => {
    const { asked, receipts } = lineReadingRepo([], []);
    expect(await receipts.getLineItems(PG_USER, BUDGET, RECEIPT)).toEqual([]);
    expect(asked).toHaveLength(0);
  });

  it('hands the editor a token for the ANSWERS it resolved (I.5, D-I5-c)', async () => {
    // The card renders resolved names and sends every line back, so the save
    // can only tell an untouched line's echo from a typed name against the same
    // answers. The read pins them here; the save presents the token back.
    const { receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
      ],
      [
        {
          upc: null,
          merchant: WALMART,
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Organic Black Beans',
        },
      ],
    );

    const view = await receipts.getLineItemsView(PG_USER, BUDGET, RECEIPT);
    expect(view.lines[0]!.nm).toBe('Greenwise Organic Black Beans');
    expect(view.nameToken).toBe(
      rememberedNamesToken({
        byCode: new Map(),
        byLabel: new Map([[BEANS_LABEL, 'Greenwise Organic Black Beans']]),
        byPairing: new Map(),
      }),
    );

    // A budget that has named nothing is pinned too, and to something ELSE: a
    // read taken before its first correction must not pass as one taken after.
    const { receipts: unnamed } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
      ],
      [],
    );
    const before = await unnamed.getLineItemsView(PG_USER, BUDGET, RECEIPT);
    expect(before.lines[0]!.nm).toBe('Green Beans');
    expect(before.nameToken).not.toBe(view.nameToken);

    // `getLineItems` is the same read for a caller that never saves them back.
    expect(await receipts.getLineItems(PG_USER, BUDGET, RECEIPT)).toEqual(
      view.lines,
    );
  });

  // -------------------------------------------------------------------------
  // The paired record's name: the resolver's third layer (photo-first capture
  // B.2; P5, D8)
  // -------------------------------------------------------------------------

  it('shows the paired record’s name, marks it scanned, and hands the record on (P5)', async () => {
    const { receipts, pairingAsked } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
        storedLine({
          id: 'li-2',
          line_no: 2,
          raw_text: TOWELS_RAW,
          upc: PAPER_TOWELS,
          name_normalized: 'Great Value Paper Towels',
        }),
      ],
      [],
      [
        pairedRow({
          abbreviation: BEANS_LABEL,
          name: 'Greenwise Organic Black Beans',
          name_provenance: 'camera_read',
        }),
      ],
    );

    const view = await receipts.getLineItemsView(PG_USER, BUDGET, RECEIPT);

    // The name shown is the record's, marked `scn` and NOT `rem`: the two are
    // exclusive by the resolver's precedence.
    expect(view.lines[0]!.nm).toBe('Greenwise Organic Black Beans');
    expect(view.lines[0]!.scn).toBe(true);
    expect('rem' in view.lines[0]!).toBe(false);
    // The unpaired line keeps the parse's name and neither mark.
    expect(view.lines[1]!.nm).toBe('Great Value Paper Towels');
    expect('scn' in view.lines[1]!).toBe(false);
    // The records themselves ride with the lines, by line number, from the
    // SAME read the resolver drew on, so the detail route ranks its hints
    // over them without a parallel read of its own.
    expect([...view.pairedByLine.keys()]).toEqual([1]);
    expect(view.pairedByLine.get(1)?.nm).toBe('Greenwise Organic Black Beans');
    // One pairing read for the whole receipt, keyed on the receipt's labels
    // and merchant, under this caller's membership.
    expect(pairingAsked).toHaveLength(1);
    expect(pairingAsked[0]!.values).toContain(WALMART);
    expect(pairingAsked[0]!.values).toContain(PG_USER);
    expect(pairingAsked[0]!.values).toContain(BUDGET);
    // And the token pins the pairing answer too: a scan mid-edit moves it.
    expect(view.nameToken).toBe(
      rememberedNamesToken({
        byCode: new Map(),
        byLabel: new Map(),
        byPairing: new Map([[BEANS_LABEL, 'Greenwise Organic Black Beans']]),
      }),
    );
  });

  it('a typed name outranks the record and marks the line remembered, not scanned (D8)', async () => {
    const { receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
      ],
      [
        {
          upc: null,
          merchant: WALMART,
          abbreviation: BEANS_LABEL,
          name: 'Our Beans',
        },
      ],
      [pairedRow({ abbreviation: BEANS_LABEL, name: 'Greenwise Beans' })],
    );

    const view = await receipts.getLineItemsView(PG_USER, BUDGET, RECEIPT);
    expect(view.lines[0]!.nm).toBe('Our Beans');
    expect(view.lines[0]!.rem).toBe(true);
    expect('scn' in view.lines[0]!).toBe(false);
    // The record is still handed on: the line IS a known product.
    expect(view.pairedByLine.get(1)?.nm).toBe('Greenwise Beans');
  });

  it('a paired record with NO name marks nothing and the parse shows through', async () => {
    // A barcode-only scan of a never-photographed product: the pairing tells
    // the hint ranking the line is known, but there is no name to show.
    const { receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
      ],
      [],
      [pairedRow({ abbreviation: BEANS_LABEL })],
    );

    const view = await receipts.getLineItemsView(PG_USER, BUDGET, RECEIPT);
    expect(view.lines[0]!.nm).toBe('Green Beans');
    expect('scn' in view.lines[0]!).toBe(false);
    expect(view.pairedByLine.has(1)).toBe(true);
  });

  it('the resolver read returns the pairing layer beside the memory, and never in budgetOwned', async () => {
    const { receipts } = lineReadingRepo(
      [],
      [
        {
          upc: SABRA,
          merchant: null,
          abbreviation: null,
          name: 'Sabra Hummus',
          mine: false,
        },
      ],
      [pairedRow({ abbreviation: BEANS_LABEL, name: 'Greenwise Beans' })],
    );

    const resolved = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [
        { upc: SABRA, name: null, rawText: SABRA_RAW },
        { upc: null, name: null, rawText: BEANS_RAW },
      ],
      WALMART,
    );
    expect(resolved.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(resolved.byPairing.get(BEANS_LABEL)).toBe('Greenwise Beans');
    expect(resolved.pairedByLabel.get(BEANS_LABEL)?.gtin).toBe(
      '00049000028911',
    );
    // A record's name is a display layer and is never persisted into a line:
    // the arm a parse writes from carries no pairing.
    expect(resolved.budgetOwned.byCode.get(SABRA)).toBe('Sabra Hummus');
    expect(resolved.budgetOwned.byPairing.size).toBe(0);
  });

  it('a READ still serves the receipt when the pairing read fails: names degrade, hints go quiet', async () => {
    // A page that 500s because one accessory read failed is not a page. With
    // the third layer missing the row shows the memory's or the parse's name,
    // no line is marked scanned, and the pairing map is empty (so the detail
    // route's hints go quiet rather than the receipt going away).
    const { receipts } = lineReadingRepo(
      [
        storedLine({
          id: 'li-1',
          line_no: 1,
          raw_text: BEANS_RAW,
          upc: null,
          name_normalized: 'Green Beans',
        }),
      ],
      [],
      [pairedRow({ abbreviation: BEANS_LABEL, name: 'Greenwise Beans' })],
      true,
    );
    const view = await receipts.getLineItemsView(PG_USER, BUDGET, RECEIPT);
    expect(view.lines[0]!.nm).toBe('Green Beans');
    expect('scn' in view.lines[0]!).toBe(false);
    expect(view.pairedByLine.size).toBe(0);
  });

  it('the resolver THROWS on a failed pairing read unless told to degrade', async () => {
    // The default is what a SAVE gets: with the layer missing, a payload that
    // merely echoes a record's name would be recorded as a typed correction,
    // so the save fails instead and the person retries against a working read.
    const { receipts } = lineReadingRepo([], [], [], true);
    await expect(
      receipts.findRememberedProductNames(
        PG_USER,
        BUDGET,
        [{ upc: null, name: null, rawText: BEANS_RAW }],
        WALMART,
      ),
    ).rejects.toThrow('pairing read down');
    const degraded = await receipts.findRememberedProductNames(
      PG_USER,
      BUDGET,
      [{ upc: null, name: null, rawText: BEANS_RAW }],
      WALMART,
      { pairingFailure: 'degrade' },
    );
    expect(degraded.byPairing.size).toBe(0);
    expect(degraded.pairedByLabel.size).toBe(0);
  });
});

/**
 * The save is only readable against the memory its payload was DRAWN from
 * (I.5, decision D-I5-c).
 *
 * The line-items card shows this budget's own name for a product where it has
 * one, and the editor sends every line back, so both of the save's judgments -
 * is this name the screen's own answer, and did the user change it - are
 * questions about what the READ resolved. A correction made elsewhere in the
 * budget since then moves those answers, and an untouched line would arrive
 * looking like a rename with nobody having typed anything. So the read hands
 * out a token for its answers and the save presents it back, exactly as it
 * presents the receipt version.
 */
describe('the save against the memory the read resolved (I.5, D-I5-c)', () => {
  const BEANS_STORED = 'Green Beans';
  const BEANS_CORRECTED = 'Greenwise Organic Low-Sodium Black Beans';
  /** What the budget calls the beans when the editor opens. */
  const remembered: StubConfig['rememberedRows'] = [
    {
      upc: null,
      merchant: PUBLIX,
      abbreviation: BEANS_LABEL,
      name: BEANS_CORRECTED,
    },
  ];
  const tokenFor = (name: string | null) =>
    rememberedNamesToken({
      byCode: new Map(),
      byLabel: name === null ? new Map() : new Map([[BEANS_LABEL, name]]),
      byPairing: new Map(),
    });
  /** One receipt line, stored with the scanner's read, displaying the budget's
   * correction - which is the gap the save has to read across. */
  const beansReceipt = () =>
    repo([{ upc: null, name: BEANS_STORED, raw: BEANS_RAW }], PUBLIX, [
      ...remembered,
    ]);
  const beansPayload = (nm: string) => [
    { line: 1, raw: BEANS_RAW, nm, tot: 100 },
  ];

  it('a save whose pairing read fails does not save: no line is written, no name is remembered', async () => {
    // With the third layer missing, a payload that echoes a scanned name would
    // read as a typed correction; the save fails whole rather than recording
    // one, and the person retries against a working read.
    const { receipts, memoryWrites, lineInserts } = repo(
      [{ upc: null, name: BEANS_STORED, raw: BEANS_RAW }],
      PUBLIX,
      [],
      [],
      true,
    );
    await expect(
      receipts.replaceLineItems(
        PG_USER,
        BUDGET,
        RECEIPT,
        beansPayload('Greenwise Beans'),
      ),
    ).rejects.toThrow('pairing read down');
    expect(lineInserts()).toEqual([]);
    expect(memoryWrites()).toEqual([]);
  });

  it('records an edit that returns the line to the name the ROW stores', async () => {
    // The screen showed the correction, so retyping the scanner's read IS a
    // change, and the memory has to take it. Diffing against `name_normalized`
    // could never see this one: the typed name matches the stored column, so
    // nothing was written and the next read put the old correction straight
    // back on screen - the save reported success and the edit vanished.
    const { receipts, memoryWrites } = beansReceipt();

    await receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload(BEANS_STORED),
      undefined,
      tokenFor(BEANS_CORRECTED),
    );

    expect(memoryWrites()).toEqual([
      [PG_USER, BEANS_STORED, PUBLIX, BEANS_LABEL, BUDGET, PG_USER],
      [BUDGET, BEANS_STORED, PUBLIX, BEANS_LABEL, BUDGET, PG_USER],
    ]);
  });

  it('writes nothing for the line that came back exactly as the screen showed it', async () => {
    const { receipts, memoryWrites, memoryReleases } = beansReceipt();

    await receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload(BEANS_CORRECTED),
      undefined,
      tokenFor(BEANS_CORRECTED),
    );

    expect(memoryWrites()).toEqual([]);
    // Nothing claimed the printed label either, and a claim DELETES the row
    // holding it.
    expect(memoryReleases()).toEqual([]);
  });

  // -------------------------------------------------------------------------
  // The paired record's name across the save (photo-first capture B.2, P5)
  // -------------------------------------------------------------------------

  /** A pairing row: the beans label resolves to a named trade item. */
  const beansPaired = (name: string | null): Record<string, unknown> => ({
    merchant_normalized: PUBLIX,
    abbreviation: BEANS_LABEL,
    id: 'rec-1',
    owner_user_id: PG_USER,
    gtin: '00049000028911',
    gtin_provenance: 'decoder_verified',
    name,
    name_provenance: name === null ? null : 'camera_read',
    size_quantity: null,
    size_unit: null,
    pack_count: null,
    size_provenance: null,
    photo_object_path: null,
    photo_provenance: null,
    updated_at: new Date('2026-08-16T09:30:00.000Z'),
  });
  const SCANNED = 'Greenwise Organic Black Beans';
  const scannedToken = () =>
    rememberedNamesToken({
      byCode: new Map(),
      byLabel: new Map(),
      byPairing: new Map([[BEANS_LABEL, SCANNED]]),
    });

  it('a save echoing the SCANNED name writes no memory row and keeps name_normalized (P5)', async () => {
    // The card shows the record's name (`scn`) and the editor sends every
    // line back. Without the pairing layer at the write boundary this would be
    // read as a rename: a memory row for a name nobody typed, and the record's
    // name written into `name_normalized`.
    const { receipts, memoryWrites, memoryReleases, lineInserts } = repo(
      [{ upc: null, name: BEANS_STORED, raw: BEANS_RAW }],
      PUBLIX,
      [],
      [beansPaired(SCANNED)],
    );

    await receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload(SCANNED),
      undefined,
      scannedToken(),
    );

    expect(memoryWrites()).toEqual([]);
    expect(memoryReleases()).toEqual([]);
    // The record took the STORED name back, not the record's.
    expect(lineInserts()).toHaveLength(1);
    expect(lineInserts()[0]).toContain(BEANS_STORED);
    expect(lineInserts()[0]).not.toContain(SCANNED);
  });

  it('a name typed OVER the scanned one is remembered, and typed then wins (P5, D8)', async () => {
    const { receipts, memoryWrites } = repo(
      [{ upc: null, name: BEANS_STORED, raw: BEANS_RAW }],
      PUBLIX,
      [],
      [beansPaired(SCANNED)],
    );

    await receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload('Our Beans'),
      undefined,
      scannedToken(),
    );

    // One correction, under the label key, per owner.
    expect(memoryWrites().map((v) => v[1])).toEqual(['Our Beans', 'Our Beans']);
  });

  it('refuses a save whose token predates a scan (the pairing moved it)', async () => {
    // The editor loaded before the product was scanned; a scan since paired
    // the label to a named record and every untouched line would now read
    // as a rename of the record's name.
    const { receipts, sawLineDelete } = repo(
      [{ upc: null, name: BEANS_STORED, raw: BEANS_RAW }],
      PUBLIX,
      [],
      [beansPaired(SCANNED)],
    );

    await expect(
      receipts.replaceLineItems(
        PG_USER,
        BUDGET,
        RECEIPT,
        beansPayload(BEANS_STORED),
        undefined,
        tokenFor(null),
      ),
    ).rejects.toThrow('The names on this receipt changed');
    expect(sawLineDelete()).toBe(false);
  });

  it('refuses a save whose token is older than the last correction', async () => {
    // The editor loaded while the beans were still the scanner's read; someone
    // corrected them from another receipt in between. The untouched line now
    // carries a name that is neither the stored one nor the resolved one, so
    // taken at face value it is a rename: it would rewrite the stored name,
    // claim the printed label (deleting whatever row holds it) and withdraw the
    // receipt from the community pool.
    const { receipts, memoryWrites, memoryReleases } = beansReceipt();

    const refused = await receipts
      .replaceLineItems(
        PG_USER,
        BUDGET,
        RECEIPT,
        beansPayload(BEANS_STORED),
        undefined,
        tokenFor(null),
      )
      .catch((e: unknown) => e);

    expect(isVersionConflictError(refused)).toBe(true);
    expect(memoryWrites()).toEqual([]);
    expect(memoryReleases()).toEqual([]);
  });

  it('checks the token BEFORE the receipt is touched', async () => {
    // A refusal that had already deleted the lines would be worse than the bug
    // it guards: the save must fail with the receipt exactly as it was. The
    // replace's bulk DELETE is the first statement that destroys anything.
    const { receipts, sawLineDelete } = beansReceipt();

    await receipts
      .replaceLineItems(
        PG_USER,
        BUDGET,
        RECEIPT,
        beansPayload('Something else'),
        undefined,
        tokenFor(null),
      )
      .catch(() => undefined);

    expect(sawLineDelete()).toBe(false);

    // Control: the same save with the token the read handed out does reach it,
    // so the silence above is the guard rather than a statement never issued.
    const current = beansReceipt();
    await current.receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload('Something else'),
      undefined,
      tokenFor(BEANS_CORRECTED),
    );
    expect(current.sawLineDelete()).toBe(true);
  });

  it('presents the version conflict with the receipt as it stands', async () => {
    const { receipts } = beansReceipt();

    const refused = (await receipts
      .replaceLineItems(
        PG_USER,
        BUDGET,
        RECEIPT,
        beansPayload(BEANS_STORED),
        undefined,
        tokenFor(null),
      )
      .catch((e: unknown) => e)) as { currentVersion: number };

    expect(refused.currentVersion).toBe(2);
  });

  it('checks nothing when no token is presented, as with no version', async () => {
    // Same contract as `expectedVersion`: a caller that presents one gets it
    // enforced. The line-items editor presents both.
    const { receipts, memoryWrites } = beansReceipt();

    await receipts.replaceLineItems(
      PG_USER,
      BUDGET,
      RECEIPT,
      beansPayload(BEANS_STORED),
    );

    expect(memoryWrites()).toHaveLength(2);
  });
});
