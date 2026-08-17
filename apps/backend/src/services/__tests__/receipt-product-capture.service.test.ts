/**
 * The product-record write (photo-first capture B.2; P3, P4, P6; D3, D5).
 *
 * Two halves. The PURE half is the provenance derivation, which is the whole
 * security claim of the capture path: a client can never name a provenance,
 * so every `camera_read` in the record has to have been earned by comparison
 * with a read the server held. Every branch of that comparison is pinned here
 * (equal, different, added, absent, no read at all, the size as one fact).
 *
 * The COMPOSED half is the order inside the transaction, driven over doubles
 * of the four collaborators (the plan's "order: no upload when the lock
 * fails; `transactionClient` passed to both child repositories"). What a
 * double can prove is WHICH calls were made, in what order, with what, and on
 * whose transaction; what it cannot prove - the lock, the rollback, the row
 * counts, the object on disk - is proved against a real Postgres and a real
 * filesystem store in `integration-tests/receipt-product-capture.test.ts`.
 */

import { describe, expect, test } from 'bun:test';
import { createHash } from 'crypto';
import type postgres from 'postgres';
import type {
  PackageReadFacts,
  ProductCapture,
  RecordProductScanRequest,
} from '@my-eb-app/shared/schemas/budget-tracker';
import type { RepositoryOptions } from '../../repositories/base.repository';
import {
  CAPTURE_READ_UNUSABLE_MESSAGE,
  deriveCaptureFacts,
  lineNameClears,
  photoBytesOf,
  recordProductCapture,
  type ProductCaptureDeps,
} from '../receipt-product-capture.service';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const BUDGET = '22222222-2222-4222-8222-222222222222';
const RECEIPT = '33333333-3333-4333-8333-333333333333';
const READ_ID = '55555555-5555-4555-8555-555555555555';
/** Coca-Cola, whose check digit holds (gtin ground truth section 2). */
const COKE = '00049000028911';
const TARGET = { receiptId: RECEIPT, lineNo: 1 };

const PHOTO_BYTES = Buffer.from(
  'the front of a package, long enough to clear the base64 field guard the ' +
    'schema puts on the photograph a client sends with a capture, twice over',
);
const PHOTO = {
  mimeType: 'image/jpeg' as const,
  base64: PHOTO_BYTES.toString('base64'),
};
const PHOTO_SHA256 = createHash('sha256').update(PHOTO_BYTES).digest('hex');

/** What the model read: a name, a measure, no pack count. */
const HELD: PackageReadFacts = {
  nm: 'Coca-Cola Classic',
  sizeQuantity: 12,
  sizeUnit: 'floz',
  packCount: null,
};

const barcodeOnly = (): RecordProductScanRequest => ({
  gtin: COKE,
  gtinSrc: 'decoder_verified',
});
const withCapture = (
  capture: Partial<ProductCapture> = {},
  extra: Partial<RecordProductScanRequest> = {},
): RecordProductScanRequest => ({
  gtin: COKE,
  gtinSrc: 'decoder_verified',
  capture: { photoData: PHOTO, ...capture },
  ...extra,
});

describe('photoBytesOf: the bytes and their hash', () => {
  test('hashes the DECODED bytes, so a re-spelled base64 is the same photograph', () => {
    const plain = photoBytesOf(PHOTO);
    expect(plain.bytes.equals(PHOTO_BYTES)).toBe(true);
    expect(plain.sha256).toBe(PHOTO_SHA256);
    // Base64 with a trailing newline decodes to the same octets.
    const respelled = photoBytesOf({ ...PHOTO, base64: `${PHOTO.base64}\n` });
    expect(respelled.sha256).toBe(PHOTO_SHA256);
  });
});

describe('deriveCaptureFacts: every provenance derived by comparison (P3)', () => {
  test('a barcode-only request yields the key and its origin, nothing else', () => {
    expect(deriveCaptureFacts(barcodeOnly(), null)).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
    });
    // Even with a read held (which the write never has for a barcode-only
    // request), nothing is compared: there is nothing confirmed to compare.
    expect(deriveCaptureFacts(barcodeOnly(), HELD)).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
    });
  });

  test('a confirmed value EQUAL to the read is camera_read', () => {
    const facts = deriveCaptureFacts(
      withCapture({
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
      }),
      HELD,
    );
    expect(facts).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Coca-Cola Classic',
      nmSrc: 'camera_read',
      sizeQuantity: 12,
      sizeUnit: 'floz',
      sizeSrc: 'camera_read',
    });
  });

  test('a confirmed value that DIFFERS from the read is typed', () => {
    const facts = deriveCaptureFacts(
      withCapture({
        nm: 'Coke Twelve Pack',
        sizeQuantity: 16,
        sizeUnit: 'floz',
      }),
      HELD,
    );
    expect(facts.nm).toBe('Coke Twelve Pack');
    expect(facts.nmSrc).toBe('typed');
    // ONE part of the size differs, so the whole size fact is typed.
    expect(facts.sizeQuantity).toBe(16);
    expect(facts.sizeUnit).toBe('floz');
    expect(facts.sizeSrc).toBe('typed');
  });

  test('a value ADDED where the read held nothing is typed', () => {
    // The read had no pack count; the person typed one. The name and measure
    // they kept stay camera_read - each provenance is its own comparison, and
    // the size is one fact: an added pack count beside a matching measure is
    // still a size the camera did not read in full.
    const facts = deriveCaptureFacts(
      withCapture({
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
        packCount: 12,
      }),
      HELD,
    );
    expect(facts.nmSrc).toBe('camera_read');
    expect(facts.packCount).toBe(12);
    expect(facts.sizeSrc).toBe('typed');
  });

  test('a capture with NO read makes every present value typed (D5)', () => {
    // "Continue without details": the read failed, the photograph is kept and
    // the person may still type. Nothing here can be camera_read.
    const facts = deriveCaptureFacts(
      withCapture({
        nm: 'Coca-Cola Classic',
        sizeQuantity: 12,
        sizeUnit: 'floz',
      }),
      null,
    );
    expect(facts.nmSrc).toBe('typed');
    expect(facts.sizeSrc).toBe('typed');
  });

  test('a field the person did not send is not compared; a partial size is restated as sent', () => {
    // No `nm` here, so no name and no name provenance (the record keeps the
    // name it holds: the existing upsert rule). The size is ONE fact: the
    // parts sent are what the record stores under one `sizeSrc`, and the
    // parts not sent are stored as null by `upsertRecord`'s CASE (pinned in
    // integration-tests/receipt-product-capture.test.ts, "a partial size").
    const facts = deriveCaptureFacts(withCapture({ packCount: 12 }), HELD);
    expect(facts).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      packCount: 12,
      sizeSrc: 'typed',
    });
    // A capture carrying only the photograph writes no fact at all.
    expect(deriveCaptureFacts(withCapture(), HELD)).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
    });
  });

  test('the size is camera_read only when EVERY part sent matches the read', () => {
    // The person kept the measure and sent nothing else: what they sent, the
    // camera read.
    const kept = deriveCaptureFacts(
      withCapture({ sizeQuantity: 12, sizeUnit: 'floz' }),
      HELD,
    );
    expect(kept.sizeSrc).toBe('camera_read');
    // A pack count alone against a read that held none: typed.
    const added = deriveCaptureFacts(withCapture({ packCount: 6 }), HELD);
    expect(added.sizeSrc).toBe('typed');
    // A pack count alone that the read DID hold: camera_read.
    const heldPack = deriveCaptureFacts(withCapture({ packCount: 6 }), {
      ...HELD,
      packCount: 6,
    });
    expect(heldPack.sizeSrc).toBe('camera_read');
  });

  test('compares the name after the read’s own normalisation, and stores that', () => {
    // The held name was trimmed before it was held; a confirmed name with the
    // same characters and surrounding whitespace is the same name, and the
    // record holds the trimmed spelling the held row did.
    const facts = deriveCaptureFacts(
      withCapture({ nm: '  Coca-Cola Classic ' }),
      HELD,
    );
    expect(facts.nm).toBe('Coca-Cola Classic');
    expect(facts.nmSrc).toBe('camera_read');
  });
});

describe('lineNameClears: the keys "Use the package name" withdraws (P6)', () => {
  test('one clear per key the line prints, through the shared derivation', () => {
    // A coded line at a merchant: the code key and the label key, each as
    // its own clear, so the coded row goes under the code and the label is
    // released from whatever else holds it.
    expect(
      lineNameClears({
        upc: '049000028911',
        rawText: 'COKE CLASSIC 12PK 049000028911 7.49 T F',
        merchant: 'PUBLIX',
      }),
    ).toEqual([
      { upc: '049000028911', name: null },
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: 'COKE CLASSIC 12PK 049000028911',
        name: null,
      },
    ]);
  });

  test('a code that is not a printed product code is no key', () => {
    expect(
      lineNameClears({
        upc: '12',
        rawText: 'GW ORG LS BLK BNS',
        merchant: 'PUBLIX',
      }),
    ).toEqual([
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: 'GW ORG LS BLK BNS',
        name: null,
      },
    ]);
  });

  test('a receipt that named no merchant has no label key to withdraw (I5)', () => {
    expect(
      lineNameClears({
        upc: null,
        rawText: 'GW ORG LS BLK BNS',
        merchant: null,
      }),
    ).toEqual([]);
    expect(
      lineNameClears({ upc: null, rawText: '2.97', merchant: 'PUBLIX' }),
    ).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The composed write, over doubles of its collaborators
// ---------------------------------------------------------------------------

interface Recorded {
  order: string[];
  optionsSeen: Record<string, RepositoryOptions | undefined>;
  storeJobs: Array<Record<string, unknown>>;
  recordedFacts: unknown[];
  clears: unknown[];
  consumed: string[];
}

interface DoubleConfig {
  line?: {
    rawText: string | null;
    upc: string | null;
    merchant: string | null;
  } | null;
  lock?: PackageReadFacts | null;
  recordScan?: 'record' | null;
  consume?: 'consumed' | null;
}

const TX = {
  tag: 'the transaction client',
} as unknown as postgres.TransactionSql;
const RECORD = {
  id: 'rec-1',
  own: 'user' as const,
  gtin: COKE,
  gtinSrc: 'decoder_verified' as const,
};

/** The four collaborators as doubles, recording every call in order. */
function doubles(cfg: DoubleConfig = {}): {
  deps: ProductCaptureDeps;
  recorded: Recorded;
} {
  const recorded: Recorded = {
    order: [],
    optionsSeen: {},
    storeJobs: [],
    recordedFacts: [],
    clears: [],
    consumed: [],
  };
  const line =
    cfg.line === undefined
      ? { rawText: 'COKE CLASSIC 12PK', upc: null, merchant: 'PUBLIX' }
      : cfg.line;
  const deps: ProductCaptureDeps = {
    withTransaction: (async (
      callback: (
        tx: postgres.TransactionSql,
        options: RepositoryOptions,
      ) => Promise<unknown>,
      options?: RepositoryOptions,
    ) => {
      recorded.order.push('begin');
      const result = await callback(TX, {
        ...options,
        transactionClient: TX,
        eventQueue: [],
      });
      recorded.order.push('commit');
      return result;
    }) as unknown as ProductCaptureDeps['withTransaction'],
    productRecords: ((options?: RepositoryOptions) => {
      recorded.optionsSeen.productRecords = options;
      return {
        findScannedLine: async () => {
          recorded.order.push('findScannedLine');
          return line;
        },
        recordScan: async (
          _u: string,
          _b: string,
          _t: unknown,
          facts: unknown,
        ) => {
          recorded.order.push('recordScan');
          recorded.recordedFacts.push(facts);
          return cfg.recordScan === null ? null : RECORD;
        },
        touchPhotoInheritors: async (_u: string, gtin: string) => {
          recorded.order.push(`touchPhotoInheritors:${gtin}`);
          return 0;
        },
      };
    }) as unknown as ProductCaptureDeps['productRecords'],
    packageReads: ((options?: RepositoryOptions) => {
      recorded.optionsSeen.packageReads = options;
      return {
        lockUsable: async (
          _u: string,
          _b: string,
          readId: string,
          sha: string,
        ) => {
          recorded.order.push(`lockUsable:${readId}:${sha}`);
          return cfg.lock === undefined || cfg.lock === null
            ? null
            : {
                id: readId,
                photoSha256: sha,
                facts: cfg.lock,
                model: 'stub',
                createdAt: new Date(),
                expiresAt: new Date(),
              };
        },
        consume: async (_u: string, readId: string) => {
          recorded.order.push(`consume:${readId}`);
          recorded.consumed.push(readId);
          return cfg.consume === null ? null : { id: readId };
        },
      };
    }) as unknown as ProductCaptureDeps['packageReads'],
    receipts: ((options?: RepositoryOptions) => {
      recorded.optionsSeen.receipts = options;
      return {
        rememberProductNames: async (
          _u: string,
          _b: string,
          entries: unknown,
        ) => {
          recorded.order.push('rememberProductNames');
          recorded.clears.push(entries);
        },
      };
    }) as unknown as ProductCaptureDeps['receipts'],
    storePhoto: (async (job: Record<string, unknown>) => {
      recorded.order.push('storePhoto');
      recorded.storeJobs.push(job);
      if (job.rawUpload === undefined) return null;
      return {
        photo: `products/${PG_USER}/${COKE}.jpg`,
        photoSrc: 'camera_read',
        uploaded: true,
      };
    }) as unknown as ProductCaptureDeps['storePhoto'],
  };
  return { deps, recorded };
}

const run = (request: RecordProductScanRequest, cfg?: DoubleConfig) => {
  const { deps, recorded } = doubles(cfg);
  return recordProductCapture(
    {
      pgUserId: PG_USER,
      budgetId: BUDGET,
      target: TARGET,
      request,
      options: { firebaseUid: 'fb-uid', correlationId: 'cid' },
    },
    deps,
  ).then((result) => ({ result, recorded }));
};

describe('recordProductCapture: the order inside the transaction', () => {
  test('a capture with a read: line, lock, upload (replacing), record, consume, commit', async () => {
    const { result, recorded } = await run(
      withCapture({ readId: READ_ID, nm: 'Coca-Cola Classic' }),
      { lock: HELD },
    );

    expect(result).toEqual({ ok: true, record: RECORD });
    expect(recorded.order).toEqual([
      'begin',
      'findScannedLine',
      `lockUsable:${READ_ID}:${PHOTO_SHA256}`,
      'storePhoto',
      'recordScan',
      // The bytes changed under an address other rows point at: their clocks
      // move too (D-090), after the record so the anchor row is the new one.
      `touchPhotoInheritors:${COKE}`,
      `consume:${READ_ID}`,
      'commit',
    ]);
    // The photograph is written REGARDLESS of what the address holds (D3).
    expect(recorded.storeJobs[0]).toMatchObject({
      pgUserId: PG_USER,
      budgetId: BUDGET,
      gtin: COKE,
      replace: true,
    });
    expect(
      (recorded.storeJobs[0]!.rawUpload as Buffer).equals(PHOTO_BYTES),
    ).toBe(true);
    // The record carries the derived facts AND the stored photograph.
    expect(recorded.recordedFacts[0]).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
      nm: 'Coca-Cola Classic',
      nmSrc: 'camera_read',
      photo: `products/${PG_USER}/${COKE}.jpg`,
      photoSrc: 'camera_read',
    });
  });

  test('every child repository, and the photo store, runs on the ONE transaction', async () => {
    // A child constructed without the transaction client silently leaves the
    // transaction: its lock would release at statement end and its consume
    // could not roll back with the write.
    const { recorded } = await run(
      withCapture({ readId: READ_ID }, { replaceLineName: true }),
      { lock: HELD },
    );
    for (const seam of ['productRecords', 'packageReads', 'receipts']) {
      expect(recorded.optionsSeen[seam]?.transactionClient).toBe(TX);
      expect(recorded.optionsSeen[seam]?.firebaseUid).toBe('fb-uid');
      expect(recorded.optionsSeen[seam]?.correlationId).toBe('cid');
    }
    expect(
      (recorded.storeJobs[0]!.options as RepositoryOptions).transactionClient,
    ).toBe(TX);
  });

  test('a lock that fails refuses 409 and NOTHING moves: no upload, no record, no consume', async () => {
    const { result, recorded } = await run(
      withCapture({ readId: READ_ID, nm: 'Coca-Cola Classic' }),
      { lock: null },
    );
    expect(result).toEqual({ ok: false, refusal: 'read_unusable' });
    expect(recorded.order).toEqual([
      'begin',
      'findScannedLine',
      `lockUsable:${READ_ID}:${PHOTO_SHA256}`,
      'commit',
    ]);
    expect(recorded.storeJobs).toEqual([]);
    expect(recorded.recordedFacts).toEqual([]);
    expect(recorded.consumed).toEqual([]);
    expect(CAPTURE_READ_UNUSABLE_MESSAGE).toContain('Take the photo again');
  });

  test('a line the caller may not write to refuses BEFORE the lock and the upload', async () => {
    const { result, recorded } = await run(withCapture({ readId: READ_ID }), {
      line: null,
      lock: HELD,
    });
    expect(result).toEqual({ ok: false, refusal: 'line_not_found' });
    expect(recorded.order).toEqual(['begin', 'findScannedLine', 'commit']);
    expect(recorded.storeJobs).toEqual([]);
  });

  test('a capture with NO read id locks nothing, consumes nothing, and still replaces the photo', async () => {
    // "Continue without details" (D5): the photograph is kept and every value
    // is typed; there is no held read to lock or consume.
    const { result, recorded } = await run(
      withCapture({ nm: 'Coke Twelve Pack' }),
      { lock: HELD },
    );
    expect(result.ok).toBe(true);
    expect(recorded.order).toEqual([
      'begin',
      'findScannedLine',
      'storePhoto',
      'recordScan',
      `touchPhotoInheritors:${COKE}`,
      'commit',
    ]);
    expect(recorded.storeJobs[0]).toMatchObject({ replace: true });
    expect(recorded.recordedFacts[0]).toMatchObject({
      nm: 'Coke Twelve Pack',
      nmSrc: 'typed',
    });
  });

  test('a barcode-only write uploads nothing, replaces nothing, and still asks the store (B6)', async () => {
    // The store is asked so a household member INHERITS a photograph somebody
    // else took; with nothing stored and nothing in hand it answers null and
    // the record is written with its photo columns untouched.
    const { result, recorded } = await run(barcodeOnly());
    expect(result.ok).toBe(true);
    expect(recorded.order).toEqual([
      'begin',
      'findScannedLine',
      'storePhoto',
      'recordScan',
      'commit',
    ]);
    expect(recorded.storeJobs[0]).not.toHaveProperty('rawUpload');
    expect(recorded.storeJobs[0]).not.toHaveProperty('replace');
    expect(recorded.recordedFacts[0]).toEqual({
      gtin: COKE,
      gtinSrc: 'decoder_verified',
    });
    // Nothing was uploaded, so no inheritor's clock moves: an unchanged
    // object must not cost every household member a refetch.
    expect(recorded.order.join(' ')).not.toContain('touchPhotoInheritors');
  });

  test('replaceLineName withdraws the line’s typed name in the same transaction (P6)', async () => {
    const { recorded } = await run(
      withCapture({ readId: READ_ID }, { replaceLineName: true }),
      {
        lock: HELD,
        line: {
          rawText: 'COKE CLASSIC 12PK 049000028911 7.49 T F',
          upc: '049000028911',
          merchant: 'PUBLIX',
        },
      },
    );
    expect(recorded.order).toEqual([
      'begin',
      'findScannedLine',
      `lockUsable:${READ_ID}:${PHOTO_SHA256}`,
      'storePhoto',
      'recordScan',
      `touchPhotoInheritors:${COKE}`,
      'rememberProductNames',
      `consume:${READ_ID}`,
      'commit',
    ]);
    // A clear under each key the line prints; `rememberProductNames` runs
    // each for both owners with its own access check.
    expect(recorded.clears[0]).toEqual([
      { upc: '049000028911', name: null },
      {
        upc: null,
        merchant: 'PUBLIX',
        abbreviation: 'COKE CLASSIC 12PK 049000028911',
        name: null,
      },
    ]);
  });

  test('without the flag, no memory row is touched', async () => {
    const { recorded } = await run(withCapture({ readId: READ_ID }), {
      lock: HELD,
    });
    expect(recorded.order).not.toContain('rememberProductNames');
    expect(recorded.clears).toEqual([]);
  });

  test('a write the repository refuses after the line read is not found, and consumes nothing', async () => {
    // The membership moved between the line read and the write; the write's
    // own embedded check refused it. The read is left unconsumed and the
    // transaction commits nothing.
    const { result, recorded } = await run(withCapture({ readId: READ_ID }), {
      lock: HELD,
      recordScan: null,
    });
    expect(result).toEqual({ ok: false, refusal: 'line_not_found' });
    expect(recorded.consumed).toEqual([]);
  });

  test('a read that vanishes under its lock fails the write rather than committing it', async () => {
    // Nothing but a cascade can delete a locked row; a read that cannot be
    // consumed could be consumed again, so the write does not commit on it.
    const { deps } = doubles({ lock: HELD, consume: null });
    await expect(
      recordProductCapture(
        {
          pgUserId: PG_USER,
          budgetId: BUDGET,
          target: TARGET,
          request: withCapture({ readId: READ_ID }),
        },
        deps,
      ),
    ).rejects.toThrow('vanished under its lock');
  });
});

// THE DEFAULT DEPS ARE NOT ASSERTED BY IDENTITY HERE, deliberately (the same
// reason `receipt-product-photo.test.ts` gives): they are bare references to
// the real repository factories and the real photo store, and other files in
// this suite call `mock.module` on those repository modules, which Bun applies
// process-wide - an identity check passes alone and fails in the pinned
// full-suite order depending on which file loaded first. The default wiring is
// proved instead in `integration-tests/receipt-product-capture.test.ts`, which
// drives `recordProductCapture` with the default table against a real
// Postgres and a real filesystem store in its own process.
