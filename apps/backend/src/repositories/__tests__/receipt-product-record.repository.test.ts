/**
 * Unit coverage for the product-record repository (barcode identity milestone,
 * slice A.5; requirements R2, R4, R5, decisions B1 to B5).
 *
 * What a stub CAN prove is which statements a scan issues, in what order, with
 * what bound - and that is most of what goes wrong here. The write shape is two
 * owners in a fixed order, the pairing key is derived from the receipt rather
 * than taken from the payload, and every statement carries its own permission
 * check; each of those fails silently in production if it fails at all.
 *
 * What a stub CANNOT prove is anything the database decides: whether the shared
 * test admits the budget-owned write, whether the atomic `budget_access` check
 * matches, whether `DISTINCT ON` returns the person's row. Those are asserted
 * against a real Postgres in `integration-tests/receipt-product-scan.test.ts`,
 * and nothing here claims them.
 *
 * The repository composes SQL FRAGMENTS for the parts Postgres takes no
 * parameter for - the owner column, the conflict target, the shared test - so
 * the stub tags what it hands back for those and a test reads the owner a
 * statement was BUILT with rather than inferring it from position.
 */

import { describe, it, expect } from 'bun:test';
import type postgres from 'postgres';
import { createReceiptProductRecordRepository } from '../receipt-product-record.repository';
import type { ReceiptProductRecordFacts } from '@my-eb-app/shared/schemas/budget-tracker';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '44444444-4444-4444-8444-444444444444';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';

/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
/** A case of the same drink: a DIFFERENT trade item, and also valid. */
const COKE_CASE = '10049000028918';

/** Publix prints no barcode, so the label is the line's whole identity. */
const BEANS_RAW = 'GW ORG LS BLK BNS 1 @ 10 FOR 10.00 1.00 F';
const BEANS_LABEL = 'GW ORG LS BLK BNS';
const PUBLIX = 'PUBLIX';

/** The `updated_at` every stubbed row carries: the photograph's version (P4). */
const ROW_CLOCK = new Date('2026-08-16T09:30:00.000Z');

const FRAGMENT = Symbol('fragment');
type Tagged = Promise<unknown[]> & { [FRAGMENT]: string };
const tagOf = (value: unknown): string | null =>
  typeof value === 'object' && value !== null && FRAGMENT in value
    ? (value as Tagged)[FRAGMENT]
    : null;

interface Captured {
  text: string;
  values: unknown[];
  fragments: string[];
  owner: 'user' | 'budget';
}

interface StubConfig {
  /** The scanned line, or none at all (the caller may not write to it). */
  line?: {
    raw_text: string | null;
    upc?: string | null;
    merchant_normalized: string | null;
  };
  /** The lines a receipt read returns. */
  lines?: Array<{
    line_no: number;
    raw_text: string | null;
    merchant_normalized: string | null;
  }>;
  /** The rows the pairing read returns. */
  paired?: Array<Record<string, unknown>>;
  /** The row the stored-photo read returns (C.2). */
  photo?: Array<Record<string, unknown>>;
  /** The ids the inheritor touch's UPDATE ... RETURNING answers (D-090). */
  touched?: Array<{ id: string }>;
}

/** A product-record row as the INSERT's RETURNING and the pairing join see it. */
function recordRow(
  over: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: 'rec-1',
    owner_user_id: PG_USER,
    gtin: COKE,
    gtin_provenance: 'decoder_verified',
    name: null,
    name_provenance: null,
    size_quantity: null,
    size_unit: null,
    pack_count: null,
    size_provenance: null,
    photo_object_path: null,
    photo_provenance: null,
    updated_at: ROW_CLOCK,
    ...over,
  };
}

function stubbedRepo(cfg: StubConfig = {}) {
  const statements: Captured[] = [];
  const collapse = (q: string) => q.replace(/\s+/g, ' ').trim();
  const capture = (q: string, raw: unknown[]): Captured => {
    const fragments: string[] = [];
    const values: unknown[] = [];
    for (const value of raw) {
      const tag = tagOf(value);
      if (tag === null) values.push(value);
      else fragments.push(tag);
    }
    const captured: Captured = {
      text: collapse(q),
      values,
      fragments,
      owner: fragments.some((f) => f.includes('owner_user_id'))
        ? 'user'
        : 'budget',
    };
    statements.push(captured);
    return captured;
  };
  const fn = (strings: TemplateStringsArray, ...values: unknown[]) => {
    const q = strings.join(' ');
    if (/INSERT INTO receipt_product_records/.test(q)) {
      const captured = capture(q, values);
      return Promise.resolve([
        recordRow(
          captured.owner === 'user'
            ? {}
            : { id: 'rec-budget', owner_user_id: null },
        ),
      ]);
    }
    if (/INSERT INTO receipt_product_pairings/.test(q)) {
      capture(q, values);
      return Promise.resolve([]);
    }
    if (/SELECT rli\.raw_text/.test(q)) {
      capture(q, values);
      return Promise.resolve(cfg.line ? [cfg.line] : []);
    }
    if (/SELECT rli\.line_no/.test(q)) {
      capture(q, values);
      return Promise.resolve(cfg.lines ?? []);
    }
    if (/DISTINCT ON \(p\.abbreviation\)/.test(q)) {
      capture(q, values);
      return Promise.resolve(cfg.paired ?? []);
    }
    if (/SELECT rec\.photo_object_path/.test(q)) {
      capture(q, values);
      return Promise.resolve(cfg.photo ?? []);
    }
    if (/UPDATE receipt_product_records r\s+SET updated_at/.test(q)) {
      capture(q, values);
      return Promise.resolve(cfg.touched ?? []);
    }
    // Everything else is a composed fragment, tagged so the parent statement's
    // capture can tell it from a bound value.
    return Object.assign(Promise.resolve([] as unknown[]), {
      [FRAGMENT]: collapse(q),
    }) as Tagged;
  };
  return {
    statements,
    of: (pattern: RegExp) => statements.filter((s) => pattern.test(s.text)),
    repo: createReceiptProductRecordRepository({
      transactionClient: fn as unknown as postgres.TransactionSql,
      firebaseUid: 'fb-uid',
      eventQueue: [],
    }),
  };
}

/** A decode with nothing else: what a rescan of a known product sends (R11). */
const DECODE_ONLY: ReceiptProductRecordFacts = {
  gtin: COKE,
  gtinSrc: 'decoder_verified',
};

describe('product record write path: a barcode scanned on a line (R2, R4)', () => {
  it("writes the person's record and the budget's, in that order", async () => {
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(PG_USER, BUDGET, { receiptId: RECEIPT, lineNo: 1 }, {
      ...DECODE_ONLY,
      nm: 'Greenwise Organic Low-Sodium Black Beans',
      nmSrc: 'camera_read',
    } as ReceiptProductRecordFacts);

    const records = of(/INSERT INTO receipt_product_records/);
    expect(records.map((r) => r.owner)).toEqual(['user', 'budget']);
    // The owner column and the conflict target are the ONLY difference, and
    // both are fragments because Postgres takes a parameter for neither.
    expect(records[0]!.fragments).toContain('owner_user_id');
    expect(records[0]!.fragments).toContain('(owner_user_id, gtin)');
    expect(records[1]!.fragments).toContain('owner_budget_id');
    expect(records[1]!.fragments).toContain('(owner_budget_id, gtin)');
    // The owner id is the first bound value; everything after it is identical.
    expect(records[0]!.values[0]).toBe(PG_USER);
    expect(records[1]!.values[0]).toBe(BUDGET);
    expect(records[0]!.values.slice(1)).toEqual(records[1]!.values.slice(1));
  });

  it('pairs the label the RECEIPT printed, never one the payload named', async () => {
    // The abbreviation comes from the line's stored printed text through the
    // one shared normalizer, so a client cannot invent an identity to attach a
    // trade item to, and the key written is the key the read derives.
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      DECODE_ONLY,
    );

    const pairings = of(/INSERT INTO receipt_product_pairings/);
    expect(pairings.map((p) => p.owner)).toEqual(['user', 'budget']);
    for (const [index, owner] of [PG_USER, BUDGET].entries()) {
      // owner, merchant, label, gtin, then the two ids of the atomic check and
      // the gtin the record-existence term repeats.
      expect(pairings[index]!.values.slice(0, 4)).toEqual([
        owner,
        PUBLIX,
        BEANS_LABEL,
        COKE,
      ]);
    }
    // A label resolves to ONE trade item per owner, so a later scan replaces
    // the pairing rather than adding a rival to it.
    expect(pairings[0]!.fragments).toContain(
      '(owner_user_id, merchant_normalized, abbreviation)',
    );
    expect(pairings[0]!.text).toContain('DO UPDATE SET gtin = EXCLUDED.gtin');
  });

  it('records the trade item but no pairing when the merchant did not parse', async () => {
    // Without a merchant every store would share one namespace of
    // abbreviations (I5). The product is still known; it simply cannot be
    // recognised again from this store's paper.
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: null },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      DECODE_ONLY,
    );

    expect(of(/INSERT INTO receipt_product_records/)).toHaveLength(2);
    expect(of(/INSERT INTO receipt_product_pairings/)).toEqual([]);
  });

  it('records no pairing when the printed line yields no usable label', async () => {
    const { repo, of } = stubbedRepo({
      line: { raw_text: '1.00', merchant_normalized: PUBLIX },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      DECODE_ONLY,
    );

    expect(of(/INSERT INTO receipt_product_records/)).toHaveLength(2);
    expect(of(/INSERT INTO receipt_product_pairings/)).toEqual([]);
  });

  it('writes nothing at all for a line the caller may not write to', async () => {
    // The line read carries the same atomic check the writes do, so a foreign
    // user, a viewer and a line that does not exist all arrive here as no row.
    const { repo, of, statements } = stubbedRepo({});

    expect(
      await repo.recordScan(
        OTHER_USER,
        BUDGET,
        { receiptId: RECEIPT, lineNo: 1 },
        DECODE_ONLY,
      ),
    ).toBeNull();
    expect(statements).toHaveLength(1);
    expect(of(/INSERT INTO/)).toEqual([]);
  });

  it('refuses a GTIN whose check digit does not hold (B1)', async () => {
    // A transposed GTIN is a valid-LOOKING key for somebody else's product, so
    // it fails loudly rather than keying a record on it. The route's schema
    // says the same thing; this says it again because a repository is reached
    // by more than one route.
    const { repo, statements } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await expect(
      repo.recordScan(PG_USER, BUDGET, { receiptId: RECEIPT, lineNo: 1 }, {
        // The hummus fixture used across this feature: shape-valid, and its
        // check digit computes 9 against a printed 0 (gtin ground truth 4).
        gtin: '00040822346130',
        gtinSrc: 'decoder_verified',
      } as ReceiptProductRecordFacts),
    ).rejects.toThrow('check-digit-verified');
    expect(statements).toEqual([]);
  });

  it('never erases a fact the scan does not carry (R11)', async () => {
    // A known product is decode-only: the second scan sends the GTIN and
    // nothing else, and the name, size and photo an earlier scan established
    // have to survive it. Each fact moves WITH its own provenance, so the two
    // can never separate and leave an origin describing a different value.
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      DECODE_ONLY,
    );

    const [insert] = of(/INSERT INTO receipt_product_records/);
    expect(insert!.text).toContain(
      'name = CASE WHEN EXCLUDED.name IS NOT NULL THEN EXCLUDED.name ELSE receipt_product_records.name END',
    );
    expect(insert!.text).toContain(
      'name_provenance = CASE WHEN EXCLUDED.name IS NOT NULL',
    );
    expect(insert!.text).toContain(
      'size_quantity = CASE WHEN EXCLUDED.size_provenance IS NOT NULL',
    );
    expect(insert!.text).toContain(
      'photo_object_path = CASE WHEN EXCLUDED.photo_object_path IS NOT NULL',
    );
    // Nothing but the key was sent, so every fact column binds null.
    expect(insert!.values.slice(1)).toEqual([
      COKE,
      'decoder_verified',
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      null,
      BUDGET,
      PG_USER,
    ]);
  });

  it('binds a size only with the provenance that covers all three columns', async () => {
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(PG_USER, BUDGET, { receiptId: RECEIPT, lineNo: 1 }, {
      ...DECODE_ONLY,
      sizeQuantity: 12,
      sizeUnit: 'floz',
      packCount: 12,
      sizeSrc: 'camera_read',
    } as ReceiptProductRecordFacts);

    const [insert] = of(/INSERT INTO receipt_product_records/);
    // quantity, unit, pack count, then the ONE provenance the column CHECK
    // names all three of.
    expect(insert!.values.slice(5, 9)).toEqual([12, 'floz', 12, 'camera_read']);
  });

  it('carries the atomic permission check in every statement it issues (R5)', async () => {
    const { repo, statements } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      DECODE_ONLY,
    );

    expect(statements).toHaveLength(5);
    for (const statement of statements) {
      expect(statement.text).toContain('budget_access ba');
      expect(statement.text).toContain("ba.permission IN ('edit', 'owner')");
      expect(statement.values).toContain(PG_USER);
      expect(statement.values).toContain(BUDGET);
    }
  });
});

describe('the line a scan is recorded on (photo-first capture B.2)', () => {
  it('reads the printed text, the code and the merchant under an edit check', async () => {
    // The capture write asks this FIRST, before any byte moves, and the two
    // name-memory keys "Use the package name" withdraws are derived from what
    // it returns: the printed text (the label key), the printed code (the
    // code key) and the receipt's merchant (the label key's scope).
    const { repo, of } = stubbedRepo({
      line: {
        raw_text: BEANS_RAW,
        upc: '049000028911',
        merchant_normalized: PUBLIX,
      },
    });

    const line = await repo.findScannedLine(PG_USER, BUDGET, {
      receiptId: RECEIPT,
      lineNo: 1,
    });

    expect(line).toEqual({
      rawText: BEANS_RAW,
      upc: '049000028911',
      merchant: PUBLIX,
    });
    const [read] = of(/SELECT rli\.raw_text/);
    expect(read!.text).toContain('rli.upc');
    expect(read!.text).toContain('INNER JOIN budget_access ba');
    expect(read!.text).toContain("ba.permission IN ('edit', 'owner')");
    expect(read!.values).toEqual([RECEIPT, BUDGET, 1, PG_USER]);
  });

  it('answers null for a line the caller may not write to', async () => {
    const { repo } = stubbedRepo({});
    expect(
      await repo.findScannedLine(OTHER_USER, BUDGET, {
        receiptId: RECEIPT,
        lineNo: 1,
      }),
    ).toBeNull();
  });
});

describe('product record read path: what a line already resolves to (R4)', () => {
  const receiptLines = [
    { line_no: 1, raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    { line_no: 2, raw_text: '2.97', merchant_normalized: PUBLIX },
  ];

  it('resolves a paired line to its trade item, with no second scan', async () => {
    const { repo, of } = stubbedRepo({
      lines: receiptLines,
      paired: [
        {
          ...recordRow({
            name: 'Greenwise Organic Low-Sodium Black Beans',
            name_provenance: 'camera_read',
            size_quantity: '15.5000',
            size_unit: 'oz',
            pack_count: 2,
            size_provenance: 'camera_read',
            photo_object_path: 'receipts/product/coke.jpg',
            photo_provenance: 'camera_read',
          }),
          merchant_normalized: PUBLIX,
          abbreviation: BEANS_LABEL,
        },
      ],
    });

    const byLine = await repo.findPairedProductsForReceipt(
      PG_USER,
      BUDGET,
      RECEIPT,
    );

    expect(byLine.get(1)).toEqual({
      id: 'rec-1',
      own: 'user',
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Greenwise Organic Low-Sodium Black Beans',
      nmSrc: 'camera_read',
      // `numeric` arrives as a string and becomes a number exactly once, here.
      sizeQuantity: 15.5,
      sizeUnit: 'oz',
      packCount: 2,
      sizeSrc: 'camera_read',
      photo: 'receipts/product/coke.jpg',
      photoSrc: 'camera_read',
      // The photograph's version rides with the photograph (photo-first
      // capture B.2, P4): the row's `updated_at`, which every capture write
      // bumps, as the ISO string the client appends to the photo URL.
      photoVer: ROW_CLOCK.toISOString(),
    });
    // Line 2 prints only a price, so it has no identity to resolve and its
    // absence is what says it is still worth scanning.
    expect(byLine.has(2)).toBe(false);
    // The read asks the person's rows and the budget's in ONE statement, the
    // person's first, under one membership check.
    const [read] = of(/DISTINCT ON/);
    expect(read!.text).toContain(
      'ORDER BY p.abbreviation, (p.owner_user_id IS NULL)',
    );
    expect(read!.text).toContain('p.owner_user_id =');
    expect(read!.text).toContain('p.owner_budget_id =');
    expect(read!.text).toContain('FROM budget_access ba');
    expect(read!.values).toContainEqual([BEANS_LABEL]);
  });

  it('versions nothing on a record that holds no photograph', async () => {
    // `photoVer` exists so a REPLACED photograph at the same address shows at
    // once; a record with no photograph has nothing to version, and the wire
    // does not carry a clock for it.
    const { repo } = stubbedRepo({
      lines: receiptLines,
      paired: [
        {
          ...recordRow({ name: 'Beans', name_provenance: 'typed' }),
          merchant_normalized: PUBLIX,
          abbreviation: BEANS_LABEL,
        },
      ],
    });

    const byLine = await repo.findPairedProductsForReceipt(
      PG_USER,
      BUDGET,
      RECEIPT,
    );
    expect(byLine.get(1)).not.toHaveProperty('photoVer');
    expect(byLine.get(1)).not.toHaveProperty('photo');
  });

  it('answers the labels of lines it is handed, without a receipt read (B.2)', async () => {
    // `findPairedProducts` is what the receipt line view feeds its display
    // resolver from: it already holds the lines, so it asks about them
    // directly and the receipt is not read a second time. Keyed by the same
    // abbreviation key the pairing table uses.
    const { repo, of } = stubbedRepo({
      paired: [
        {
          ...recordRow({ name: 'Beans', name_provenance: 'camera_read' }),
          merchant_normalized: PUBLIX,
          abbreviation: BEANS_LABEL,
        },
      ],
    });

    const byLabel = await repo.findPairedProducts(
      PG_USER,
      BUDGET,
      [{ rawText: BEANS_RAW }, { rawText: '2.97' }],
      PUBLIX,
    );

    expect([...byLabel.keys()]).toEqual([BEANS_LABEL]);
    expect(byLabel.get(BEANS_LABEL)?.nm).toBe('Beans');
    expect(of(/SELECT rli\.line_no/)).toEqual([]);
    const [read] = of(/DISTINCT ON/);
    expect(read!.values).toContainEqual([BEANS_LABEL]);
    expect(read!.values).toContain(PG_USER);
    expect(read!.values).toContain(BUDGET);
  });

  it('asks nothing for lines that yield no label, or no merchant (B.2)', async () => {
    const { repo, of } = stubbedRepo({});
    expect(
      (
        await repo.findPairedProducts(
          PG_USER,
          BUDGET,
          [{ rawText: BEANS_RAW }],
          null,
        )
      ).size,
    ).toBe(0);
    expect(
      (
        await repo.findPairedProducts(
          PG_USER,
          BUDGET,
          [{ rawText: '2.97' }],
          PUBLIX,
        )
      ).size,
    ).toBe(0);
    expect(of(/DISTINCT ON/)).toEqual([]);
  });

  it("reports a budget-owned record as the budget's", async () => {
    const { repo } = stubbedRepo({
      lines: receiptLines,
      paired: [
        {
          ...recordRow({ id: 'rec-b', owner_user_id: null, gtin: COKE_CASE }),
          merchant_normalized: PUBLIX,
          abbreviation: BEANS_LABEL,
        },
      ],
    });

    const byLine = await repo.findPairedProductsForReceipt(
      PG_USER,
      BUDGET,
      RECEIPT,
    );
    // The client needs to know which it got: correcting the household's record
    // and correcting your own are different acts.
    expect(byLine.get(1)?.own).toBe('budget');
    expect(byLine.get(1)?.gtin).toBe(COKE_CASE);
  });

  it('costs no pairing query when no line yields a key', async () => {
    // A receipt whose merchant did not parse, or whose lines print nothing
    // usable, must not pay for a lookup that can only come back empty.
    const { repo, of } = stubbedRepo({
      lines: [{ line_no: 1, raw_text: BEANS_RAW, merchant_normalized: null }],
    });

    expect(
      (await repo.findPairedProductsForReceipt(PG_USER, BUDGET, RECEIPT)).size,
    ).toBe(0);
    expect(of(/DISTINCT ON/)).toEqual([]);
  });

  it('reads the lines under an accepted membership of this budget (R5)', async () => {
    const { repo, of } = stubbedRepo({ lines: receiptLines });

    await repo.findPairedProductsForReceipt(PG_USER, BUDGET, RECEIPT);

    const [read] = of(/SELECT rli\.line_no/);
    expect(read!.text).toContain('INNER JOIN budget_access ba');
    expect(read!.text).toContain('ba.accepted_at IS NOT NULL');
    expect(read!.values).toContain(PG_USER);
    expect(read!.values).toContain(BUDGET);
  });
});

describe('the stored photo a scan reuses (C.2, R13, B6)', () => {
  const PHOTO = `products/${PG_USER}/${COKE}.jpg`;

  it('asks one statement for the person’s row and the budget’s, person first', async () => {
    const { repo, of } = stubbedRepo({
      photo: [
        {
          photo_object_path: PHOTO,
          photo_provenance: 'camera_read',
          mine: true,
        },
      ],
    });

    expect(await repo.findStoredPhoto(PG_USER, BUDGET, COKE)).toEqual({
      path: PHOTO,
      provenance: 'camera_read',
      mine: true,
    });
    const [read] = of(/SELECT rec\.photo_object_path/);
    // Precedence resolved in the read, exactly as the pairing read resolves
    // it: false sorts before true, so the person's row wins where both hold a
    // photo of the same trade item.
    expect(read!.text).toContain('ORDER BY (rec.owner_user_id IS NULL)');
    expect(read!.text).toContain('rec.owner_user_id =');
    expect(read!.text).toContain('rec.owner_budget_id =');
  });

  it('carries its own access check, and requires edit rather than membership (R5)', async () => {
    // The only caller is deciding whether to write bytes for a scan, so a
    // member who may not record a scan must not be handed a path.
    const { repo, of } = stubbedRepo({ photo: [] });

    await repo.findStoredPhoto(PG_USER, BUDGET, COKE);

    const [read] = of(/SELECT rec\.photo_object_path/);
    expect(read!.text).toContain('EXISTS ( SELECT 1 FROM budget_access ba');
    expect(read!.text).toContain('ba.accepted_at IS NOT NULL');
    expect(read!.text).toContain("ba.permission IN ('edit', 'owner')");
    expect(read!.values).toContain(PG_USER);
    expect(read!.values).toContain(BUDGET);
  });

  it('reports a budget-owned photo as not the caller’s own', async () => {
    const { repo } = stubbedRepo({
      photo: [
        {
          photo_object_path: `products/${OTHER_USER}/${COKE}.jpg`,
          photo_provenance: 'camera_read',
          mine: false,
        },
      ],
    });

    expect(await repo.findStoredPhoto(PG_USER, BUDGET, COKE)).toEqual({
      path: `products/${OTHER_USER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });
  });

  it('answers null when no row holds a photo for this barcode', async () => {
    const { repo } = stubbedRepo({ photo: [] });
    expect(await repo.findStoredPhoto(PG_USER, BUDGET, COKE)).toBeNull();
  });

  it('canonicalizes the key, so one trade item is looked up one way', async () => {
    // `049000028911` and `00049000028911` are the same package. Looking up the
    // unpadded form would miss the stored row and report a photographed
    // product as new, which is a second upload of a photo that exists.
    const { repo, of } = stubbedRepo({ photo: [] });

    await repo.findStoredPhoto(PG_USER, BUDGET, '049000028911');

    expect(of(/SELECT rec\.photo_object_path/)[0]!.values).toContain(COKE);
  });

  it('costs no query at all for a key that could never have been stored', async () => {
    // Two digits transposed is a valid-looking key for somebody else's product
    // (B1); nothing is stored under it, so nothing is asked.
    const { repo, of } = stubbedRepo({ photo: [] });

    expect(
      await repo.findStoredPhoto(PG_USER, BUDGET, '00049000082911'),
    ).toBeNull();
    expect(of(/SELECT rec\.photo_object_path/)).toEqual([]);
  });
});

describe('the clock bump after a replaced photograph (D-090, P4)', () => {
  it('moves every OTHER row pointing at the caller’s own object, anchored on the caller’s row', async () => {
    const { repo, of } = stubbedRepo({
      touched: [{ id: 'rec-member' }, { id: 'rec-budget' }],
    });
    const count = await repo.touchPhotoInheritors(PG_USER, COKE);
    expect(count).toBe(2);
    const [touch] = of(/UPDATE receipt_product_records r SET updated_at/);
    // The anchor is the caller's own user-owned record of this GTIN, bound as
    // values: a caller can only move the clock of rows that point at THEIR
    // object, and only the clock.
    expect(touch!.values).toEqual([PG_USER, COKE]);
    expect(touch!.text).toContain('mine.owner_user_id =');
    expect(touch!.text).toContain('mine.gtin =');
    expect(touch!.text).toContain('mine.photo_object_path IS NOT NULL');
    expect(touch!.text).toContain(
      'r.photo_object_path = mine.photo_object_path',
    );
    expect(touch!.text).toContain('r.gtin = mine.gtin');
    expect(touch!.text).toContain('r.id <> mine.id');
    expect(touch!.text).toContain('RETURNING r.id');
  });

  it('answers 0 when nobody else points at the object', async () => {
    const { repo } = stubbedRepo();
    expect(await repo.touchPhotoInheritors(PG_USER, COKE)).toBe(0);
  });

  it('refuses a GTIN whose check digit does not hold, issuing nothing (B1)', async () => {
    const { repo, statements } = stubbedRepo();
    await expect(
      repo.touchPhotoInheritors(PG_USER, '00049000028912'),
    ).rejects.toThrow('check-digit-verified');
    expect(statements).toEqual([]);
  });
});

describe('a photograph’s origin is settled once (C.2, R13)', () => {
  it('never relabels a row that already holds the same object path', async () => {
    // The path is derived from the person and the trade item, so the same
    // object comes back on every later scan carried by whichever row answered
    // the lookup. Without this branch, a member inheriting a household photo
    // would stamp `remembered` over the `camera_read` of the row belonging to
    // whoever actually took it.
    const { repo, of } = stubbedRepo({
      line: { raw_text: BEANS_RAW, merchant_normalized: PUBLIX },
    });

    await repo.recordScan(
      PG_USER,
      BUDGET,
      { receiptId: RECEIPT, lineNo: 1 },
      {
        gtin: COKE,
        gtinSrc: 'decoder_verified',
        photo: `products/${OTHER_USER}/${COKE}.jpg`,
        photoSrc: 'remembered',
      },
    );

    for (const write of of(/INSERT INTO receipt_product_records/)) {
      expect(write.text).toContain(
        'WHEN EXCLUDED.photo_object_path IS NOT DISTINCT FROM ' +
          'receipt_product_records.photo_object_path THEN ' +
          'receipt_product_records.photo_provenance',
      );
    }
  });
});
