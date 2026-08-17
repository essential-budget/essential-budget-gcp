/**
 * The product-record WRITE (photo-first product capture, slice B.2;
 * requirements P3, P4, P6; decisions D3, D5).
 *
 * ONE write for both shapes the barcode step sends: the capture write (a
 * photograph, the read the server is holding for it, and the values the person
 * confirmed) and the barcode-only write (identity and the store pairing, no
 * photograph, no facts). The route validates the shape and calls this; nothing
 * else in it decides anything.
 *
 * WHAT THE SERVER TRUSTS, AND WHAT IT DERIVES. The client never states where a
 * value came from (the request shape is strict and has no `nmSrc` or
 * `sizeSrc`). Every provenance is derived HERE, by comparing the confirmed
 * value with the read the server held for this photograph: equal and the read
 * had a value, `camera_read`; different, added where the read had none, or on
 * a capture with no read at all, `typed`. A read that is another person's,
 * already used, older than an hour or bound to different bytes is refused
 * before anything moves (P3), so a client cannot gain `camera_read` for a
 * value the camera did not read - which is the one provenance that may leave
 * a budget (B10).
 *
 * THE ORDER INSIDE THE TRANSACTION, which is load-bearing (plan review 6):
 *
 *   1. the line, access-checked: a line the caller may not write to answers
 *      "not found" and NOTHING has moved (no photograph uploaded over the
 *      person's existing one for a line that does not exist);
 *   2. the held read, LOCKED (`FOR UPDATE`) and validated in one statement:
 *      caller's own, this budget, still an editor, same photograph, under an
 *      hour old. Null answers 409 and NOTHING has moved;
 *   3. the provenance, derived by comparison (pure);
 *   4. the photograph, uploaded at the derived path, REPLACING whatever is
 *      there (D3, P4). A barcode-only write uploads nothing and still inherits
 *      a household photograph (B6);
 *   5. the record and the pairing (`recordScan`, the existing write, in this
 *      transaction);
 *   6. `replaceLineName` (P6): the line's name-memory rows for the caller, both
 *      owners, deleted through the SAME method that records a clear;
 *   7. the read CONSUMED (`DELETE ... RETURNING`), so it is single-use;
 *   8. commit.
 *
 * A refusal at 1 or 2 has written nothing anywhere. A failure after 4 rolls the
 * rows back and leaves the uploaded object where it is: an object under the
 * person's own prefix at the address this trade item would use anyway, which is
 * the state the storage slice already documents a failed record write leaving,
 * and no worse than it. The read stays locked until the transaction ends, so
 * two writes racing on one read serialise and the second finds nothing.
 *
 * ONE TRANSACTION ACROSS THREE REPOSITORIES. `BaseRepository.withTransaction`
 * hands every repository the same `transactionClient` (the seam every child
 * repository in the tree uses), so the lock, the record write, the name-memory
 * delete and the consume commit or roll back together. A child constructed
 * without it would silently leave the transaction (the memory's "child repos in
 * transactions without transactionClient bypass the transaction").
 *
 * INJECTED, LIKE THE PHOTO STORE. The collaborators are a table of factories
 * (`productCaptureDeps`), so the unit test reaches every branch by handing in
 * doubles rather than `mock.module`, which Bun applies process-wide and which
 * has leaked into later files in this suite before. Production wiring is the
 * default table; the integration test drives it against a real Postgres and a
 * real filesystem store.
 */

import { createHash } from 'node:crypto';
import type {
  PackageReadFacts,
  ReceiptNameOrSizeProvenance,
  ReceiptProductRecord,
  ReceiptProductRecordFacts,
  RecordProductScanRequest,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  BaseRepository,
  type RepositoryOptions,
} from '../repositories/base.repository';
import { createReceiptRepository } from '../repositories/receipt.repository';
import { createReceiptPackageReadRepository } from '../repositories/receipt-package-read.repository';
import {
  createReceiptProductRecordRepository,
  type ReceiptProductScanTarget,
  type ScannedLine,
} from '../repositories/receipt-product-record.repository';
import { storeFrontOfPackagePhoto } from './receipt-image.service';
import {
  rememberedNameQuery,
  type RememberedProductName,
} from './receipt-name-memory';

/** What a person is told when the held read cannot be consumed (P3). */
export const CAPTURE_READ_UNUSABLE_MESSAGE =
  'This capture has expired or was already used. Take the photo again.';

/** The refusals the write can answer with, each with nothing written. */
export type RecordProductCaptureRefusal =
  /** The line is not one this caller may write to (404). */
  | 'line_not_found'
  /** The held read is another's, used, expired or another photograph (409). */
  | 'read_unusable';

export type RecordProductCaptureResult =
  | { ok: true; record: ReceiptProductRecord }
  | { ok: false; refusal: RecordProductCaptureRefusal };

export interface RecordProductCaptureArgs {
  /** The PostgreSQL user id. Never a Firebase UID. */
  pgUserId: string;
  budgetId: string;
  target: ReceiptProductScanTarget;
  /** The validated request: the barcode, with or without a capture. */
  request: RecordProductScanRequest;
  /** Carries `firebaseUid` / `correlationId` into every repository. */
  options?: Pick<RepositoryOptions, 'firebaseUid' | 'correlationId'>;
}

/**
 * The collaborators the write composes, and nothing else. Every repository
 * factory receives the TRANSACTION's options so all three run inside it.
 */
export interface ProductCaptureDeps {
  withTransaction: typeof BaseRepository.withTransaction;
  productRecords: typeof createReceiptProductRecordRepository;
  packageReads: typeof createReceiptPackageReadRepository;
  receipts: typeof createReceiptRepository;
  storePhoto: typeof storeFrontOfPackagePhoto;
}

/** Production wiring: bare references, so no line here goes untested. */
export const productCaptureDeps: ProductCaptureDeps = {
  withTransaction: BaseRepository.withTransaction,
  productRecords: createReceiptProductRecordRepository,
  packageReads: createReceiptPackageReadRepository,
  receipts: createReceiptRepository,
  storePhoto: storeFrontOfPackagePhoto,
};

/**
 * The photograph as bytes, and the ONE spelling of the hash the held read is
 * bound to: SHA-256 hex over the DECODED bytes, never over the base64 text
 * (re-encoding the same bytes must not unbind a read). The package-reads
 * route calls this on the way IN and the capture write on the way OUT, so
 * the two sides agree by construction rather than by two `createHash` calls
 * that happen to match.
 */
export function photoBytesOf(photoData: { base64: string }): {
  bytes: Buffer;
  sha256: string;
} {
  const bytes = Buffer.from(photoData.base64, 'base64');
  return {
    bytes,
    sha256: createHash('sha256').update(bytes).digest('hex'),
  };
}

/**
 * The provenance of one confirmed value against the held read (P3,
 * representation decision 2): equal to a value the read HELD is `camera_read`;
 * anything else - different, present where the read had null, or no read at
 * all - is `typed`.
 */
function provenanceOf<T>(
  confirmed: T,
  held: T | null | undefined,
): ReceiptNameOrSizeProvenance {
  return held !== null && held !== undefined && held === confirmed
    ? 'camera_read'
    : 'typed';
}

/**
 * The record facts a request writes, with every provenance DERIVED (P3).
 *
 * `held` is the facts of the read the transaction just locked, or null for a
 * capture with no read (the read failed and the person continued without
 * details, D5) and for the barcode-only write. Pure, and the one place the
 * comparison is stated.
 *
 * THE NAME is compared after the same normalisation the held read applied
 * (`trim`; `productNameSchema` already refused a blank or a size on both
 * sides), and the trimmed value is what is stored, so "equal to the read"
 * compares two normalised values and the record holds the same spelling the
 * held row did.
 *
 * THE SIZE is one fact with one provenance, as the record stores it (the
 * triple moves together under `size_provenance`). Every present part is
 * compared with the held part: `typed` if ANY present part differs from the
 * read (or the read held nothing for it), `camera_read` only when every part
 * the person sent is a part the camera read. A part the person did not send
 * is not compared, and because the triple is ONE fact the record stores it
 * as the capture restated it: `upsertRecord` keys all three size columns on
 * `EXCLUDED.size_provenance`, so a capture that sends only a pack count
 * writes the quantity and unit as null (the person cleared them; the latest
 * deliberate act wins, D8). A capture that sends NO size part leaves the
 * record's size untouched, which is the existing "a fact only moves when the
 * scan carries it" rule.
 *
 * A confirmed field that is ABSENT is absent from the facts: the existing
 * `upsertRecord` rule ("a fact only moves when the scan carries it") applies
 * unchanged. The barcode-only write yields the GTIN and its origin alone.
 */
export function deriveCaptureFacts(
  request: Pick<RecordProductScanRequest, 'gtin' | 'gtinSrc' | 'capture'>,
  held: PackageReadFacts | null,
): ReceiptProductRecordFacts {
  const facts: ReceiptProductRecordFacts = {
    gtin: request.gtin,
    gtinSrc: request.gtinSrc,
  };
  const capture = request.capture;
  if (capture === undefined) return facts;

  if (capture.nm !== undefined) {
    const nm = capture.nm.trim();
    facts.nm = nm;
    facts.nmSrc = provenanceOf(nm, held?.nm);
  }

  const sizeParts: Array<
    ['sizeQuantity' | 'sizeUnit' | 'packCount', number | string | undefined]
  > = [
    ['sizeQuantity', capture.sizeQuantity],
    ['sizeUnit', capture.sizeUnit],
    ['packCount', capture.packCount],
  ];
  const present = sizeParts.filter(([, value]) => value !== undefined);
  if (present.length === 0) return facts;

  let sizeSrc: ReceiptNameOrSizeProvenance = 'camera_read';
  for (const [key, value] of present) {
    if (key === 'sizeQuantity') facts.sizeQuantity = value as number;
    else if (key === 'sizeUnit') facts.sizeUnit = value as string;
    else facts.packCount = value as number;
    if (provenanceOf(value, held?.[key]) === 'typed') sizeSrc = 'typed';
  }
  facts.sizeSrc = sizeSrc;
  return facts;
}

/**
 * The name-memory entries that WITHDRAW this line's typed name for the caller
 * (P6, `replaceLineName`): a clear under each key the line prints, derived
 * through the same `rememberedNameQuery` the read and the write already use,
 * so the rows deleted are exactly the rows that would have answered for the
 * line. One entry per key rather than one entry carrying both, because a clear
 * withdraws the key it names and only that key (`forgetProductName`): the coded
 * row (which carries its label with it) under the code, and the label from
 * whatever else holds it under the label. `rememberProductNames` runs each for
 * both owners, the person's and the budget's, with its own access check.
 */
export function lineNameClears(line: ScannedLine): RememberedProductName[] {
  const query = rememberedNameQuery(
    [{ upc: line.upc, name: null, rawText: line.rawText }],
    line.merchant,
  );
  return [
    ...query.codes.map((upc): RememberedProductName => ({ upc, name: null })),
    ...query.labels.map(
      (abbreviation): RememberedProductName => ({
        upc: null,
        merchant: query.merchant,
        abbreviation,
        name: null,
      }),
    ),
  ];
}

/**
 * Record a barcode on a receipt line, with or without a capture: the ONE
 * write behind `POST .../lines/:lineNo/product-record` (P3, P4, P6).
 *
 * See the file header for the order and what each refusal leaves. Returns the
 * person's record on success; a refusal names itself and has written nothing.
 */
export async function recordProductCapture(
  args: RecordProductCaptureArgs,
  deps: ProductCaptureDeps = productCaptureDeps,
): Promise<RecordProductCaptureResult> {
  const { pgUserId, budgetId, target, request } = args;
  const capture = request.capture;
  const photo = capture === undefined ? null : photoBytesOf(capture.photoData);

  return deps.withTransaction(async (_tx, txOptions) => {
    const productRecords = deps.productRecords(txOptions);

    // 1. The line, before any byte moves.
    const line = await productRecords.findScannedLine(
      pgUserId,
      budgetId,
      target,
    );
    if (line === null) return { ok: false, refusal: 'line_not_found' };

    // 2. The held read, locked and validated in one statement, or refused
    //    with nothing moved. A capture with no read id skips this: every
    //    value it carries is typed (D5).
    const packageReads = deps.packageReads(txOptions);
    let heldId: string | null = null;
    let held: PackageReadFacts | null = null;
    if (capture?.readId !== undefined && photo !== null) {
      const locked = await packageReads.lockUsable(
        pgUserId,
        budgetId,
        capture.readId,
        photo.sha256,
      );
      if (locked === null) return { ok: false, refusal: 'read_unusable' };
      heldId = locked.id;
      held = locked.facts;
    }

    // 3. Every provenance, derived by comparison. 4. The photograph.
    const facts = deriveCaptureFacts(request, held);
    const stored = await deps.storePhoto({
      pgUserId,
      budgetId,
      gtin: request.gtin,
      ...(photo !== null && { rawUpload: photo.bytes, replace: true }),
      options: txOptions,
    });

    // 5. The record and the pairing.
    const record = await productRecords.recordScan(pgUserId, budgetId, target, {
      ...facts,
      ...(stored !== null && {
        photo: stored.photo,
        photoSrc: stored.photoSrc,
      }),
    });
    // The membership moved between the line read and the write: the write's
    // own check refused it. Nothing committed; the object, if one was written,
    // sits under the person's own prefix as documented.
    if (record === null) return { ok: false, refusal: 'line_not_found' };

    // 5b. The bytes changed under an address other rows point at (D-090). A
    //     household member who scanned Barcode only earlier holds a row of
    //     their OWN that inherited this object, and their `photoVer` is that
    //     row's clock; without this their `?v=` never moves and their browser
    //     serves the old thumbnail for a day. Only when THIS write uploaded:
    //     an inherited or unchanged object bumps nobody.
    if (stored?.uploaded === true) {
      await productRecords.touchPhotoInheritors(pgUserId, request.gtin);
    }

    // 6. "Use the package name": the line's typed name withdrawn for both
    //    owners, in this transaction, so the record's name shows through with
    //    its own provenance (P6).
    if (request.replaceLineName === true) {
      await deps
        .receipts(txOptions)
        .rememberProductNames(pgUserId, budgetId, lineNameClears(line));
    }

    // 7. The read, consumed: single-use. It was locked above in this
    //    transaction, so a null here is a row that vanished under the lock,
    //    which nothing but a cascade could do; the write does not commit on
    //    it, because a read that cannot be consumed could be consumed again.
    if (heldId !== null) {
      const consumed = await packageReads.consume(pgUserId, heldId);
      if (consumed === null) {
        throw new Error('The held package read vanished under its lock');
      }
    }
    return { ok: true, record };
  }, args.options);
}
