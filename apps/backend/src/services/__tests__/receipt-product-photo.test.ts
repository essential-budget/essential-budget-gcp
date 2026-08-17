/**
 * Storing the front-of-package photo (barcode identity milestone, slice C.2;
 * requirement R13, decisions B6 and B8).
 *
 * R13 says a photo is stored ONCE PER BARCODE PER OWNER, never once per
 * purchase, and it is defended in two independent places, which is why it is
 * tested in two:
 *
 *   1. THE PATH. It is derived from the person and the trade item and from
 *      nothing else, so a second purchase has no second address to write to.
 *      That is structural and is proved here.
 *   2. THE LOOKUP. A purchase that finds a stored photo uploads no bytes, so
 *      the shopper standing in the shop pays no data for a photograph that
 *      already exists. That is behavioural, and a test counting objects alone
 *      would pass an implementation that re-uploads over the same path every
 *      week - so the writes are counted, not just the files.
 *
 * The filesystem driver is real (a temp directory), because "one photo" is a
 * claim about objects that exist and it should be settled by looking at them.
 * The repository read is injected, exactly as `object-storage.service` injects
 * its bucket: `mock.module` is applied process-wide by Bun and has leaked into
 * later files in this suite before. The read's own SQL - the row-level checks,
 * the person-before-budget precedence - is asserted against a real Postgres in
 * `integration-tests/receipt-product-photo.test.ts`; nothing here claims it.
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, readFile, readdir } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import sharp from 'sharp';
import {
  productPhotoPaths,
  productPhotoPrefixForUser,
  storeFrontOfPackagePhoto,
  type FrontOfPackagePhotoJob,
} from '../receipt-image.service';
import { uploadObjectPair } from '../object-storage.service';
import type { StoredProductPhoto } from '../../repositories/receipt-product-record.repository';

const PG_USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '44444444-4444-4444-8444-444444444444';
const BUDGET = '22222222-2222-4222-8222-222222222222';

/** Coca-Cola: 14-digit canonical, check digit holds (gtin ground truth 2). */
const COKE = '00049000028911';
/** The same trade item as a UPC-A prints it, unpadded. */
const COKE_UPC_A = '049000028911';
/** A CASE of the same drink: a different trade item, also valid. */
const COKE_CASE = '10049000028918';

let dir: string;

/** One distinguishable JPEG per capture, so "which photo won" is answerable. */
async function packageFront(seed: number): Promise<Buffer> {
  const width = 48;
  const height = 64;
  const data = Buffer.alloc(width * height * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 3;
      data[i] = (x * 7 + seed * 53) % 256;
      data[i + 1] = (y * 5 + seed * 91) % 256;
      data[i + 2] = (x + y + seed * 131) % 256;
    }
  }
  return sharp(data, { raw: { width, height, channels: 3 } })
    .jpeg()
    .toBuffer();
}

/** Deps pinned to the temp directory and to one stubbed lookup answer. */
function depsWith(stored: StoredProductPhoto | null) {
  const lookups: Array<[string, string, string]> = [];
  let uploads = 0;
  return {
    lookups,
    uploadCount: () => uploads,
    deps: {
      productRecords: () => ({
        findStoredPhoto: async (
          pgUserId: string,
          budgetId: string,
          gtin: string,
        ) => {
          lookups.push([pgUserId, budgetId, gtin]);
          return stored;
        },
      }),
      uploadPair: async (
        paths: { imagePath: string; thumbnailPath: string },
        image: Buffer,
        thumbnail: Buffer,
      ) => {
        uploads++;
        await uploadObjectPair(paths, image, thumbnail, {
          storageDir: () => dir,
          getBucket: () => {
            throw new Error('the bucket must not be reached in this test');
          },
        });
      },
    },
  };
}

/** Every object filed under this person's product prefix, sorted. */
async function storedObjects(pgUserId: string): Promise<string[]> {
  try {
    return (
      await readdir(join(dir, productPhotoPrefixForUser(pgUserId)))
    ).sort();
  } catch {
    return [];
  }
}

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'product-photo-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('productPhotoPaths: the address carries the identity (R13, B6)', () => {
  test('is derived from the person and the trade item, and nothing else', () => {
    expect(productPhotoPaths(PG_USER, COKE)).toEqual({
      imagePath: `products/${PG_USER}/${COKE}.jpg`,
      thumbnailPath: `products/${PG_USER}/${COKE}_thumb.jpg`,
    });
  });

  test('the same barcode twice gives the same pair, however often it is bought', () => {
    // This is R13 as a structural claim: there is no receipt, no line and no
    // date in the address, so a second purchase has nowhere else to write.
    expect(productPhotoPaths(PG_USER, COKE)).toEqual(
      productPhotoPaths(PG_USER, COKE),
    );
  });

  test('a different trade item and a different person each get their own', () => {
    const mine = productPhotoPaths(PG_USER, COKE).imagePath;
    expect(productPhotoPaths(PG_USER, COKE_CASE).imagePath).not.toBe(mine);
    expect(productPhotoPaths(OTHER_USER, COKE).imagePath).not.toBe(mine);
  });

  test('an unpadded UPC-A addresses the SAME object as its canonical form', () => {
    // Two spellings of one trade item must not become two photographs of one
    // package: the canonicalization happens at the derivation, so no caller
    // can skip it.
    expect(productPhotoPaths(PG_USER, COKE_UPC_A)).toEqual(
      productPhotoPaths(PG_USER, COKE),
    );
  });

  test('refuses anything that is not a verified GTIN', () => {
    // A path segment is the one place a bad value stops being a wrong answer
    // and becomes a way to address somebody else's object.
    expect(() => productPhotoPaths(PG_USER, '../../receipts/x')).toThrow();
    expect(() => productPhotoPaths(PG_USER, `${COKE}/../..`)).toThrow();
    // Two digits transposed: a valid-LOOKING key for a different product (B1).
    expect(() => productPhotoPaths(PG_USER, '00049000082911')).toThrow();
  });

  test('the deletion prefix covers every object the paths produce (R15)', () => {
    const prefix = productPhotoPrefixForUser(PG_USER);
    const paths = productPhotoPaths(PG_USER, COKE);
    expect(paths.imagePath.startsWith(prefix)).toBe(true);
    expect(paths.thumbnailPath.startsWith(prefix)).toBe(true);
  });
});

describe('storeFrontOfPackagePhoto: one photo per barcode per owner (R13)', () => {
  const job = (
    over: Partial<FrontOfPackagePhotoJob> = {},
  ): FrontOfPackagePhotoJob => ({
    pgUserId: PG_USER,
    budgetId: BUDGET,
    gtin: COKE,
    ...over,
  });

  test('a new product with a photograph writes the pair once, camera_read', async () => {
    const { deps, uploadCount } = depsWith(null);

    const stored = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(1) }),
      deps,
    );

    expect(stored).toEqual({
      photo: `products/${PG_USER}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: true,
    });
    expect(uploadCount()).toBe(1);
    expect(await storedObjects(PG_USER)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
  });

  test('the SAME product bought twice writes ONE photo (R13)', async () => {
    // The second purchase is the whole requirement. It arrives with a
    // photograph in hand - a client that took one anyway must not be able to
    // spend an upload with it - and the record already holds one, so nothing
    // moves: no second object, and the bytes already stored are the FIRST
    // capture's, untouched.
    const first = depsWith(null);
    const week1 = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(1) }),
      first.deps,
    );
    const bytesAfterFirst = await readFile(join(dir, week1!.photo));

    const second = depsWith({
      path: week1!.photo,
      provenance: 'camera_read',
      mine: true,
    });
    const week2 = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(2) }),
      second.deps,
    );

    expect(week2).toEqual({
      photo: week1!.photo,
      photoSrc: 'camera_read',
      uploaded: false,
    });
    expect(second.uploadCount()).toBe(0);
    expect(await storedObjects(PG_USER)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    expect(await readFile(join(dir, week1!.photo))).toEqual(bytesAfterFirst);
  });

  test('a photo held only by the BUDGET is inherited, not re-taken (B6)', async () => {
    // A household member scanning a package somebody else photographed is
    // decode-only (R11): they inherit the same object, and the origin they
    // record says so.
    const { deps, uploadCount } = depsWith({
      path: `products/${OTHER_USER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });

    const stored = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(3) }),
      deps,
    );

    expect(stored).toEqual({
      photo: `products/${OTHER_USER}/${COKE}.jpg`,
      photoSrc: 'remembered',
      uploaded: false,
    });
    expect(uploadCount()).toBe(0);
    expect(await storedObjects(OTHER_USER)).toEqual([]);
  });

  test("a photo on the caller's OWN row keeps the origin it already had", async () => {
    // Re-recording a photograph this person took must not relabel it as
    // inherited: `remembered` here would say somebody else took it.
    const { deps } = depsWith({
      path: `products/${PG_USER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: true,
    });

    expect(await storeFrontOfPackagePhoto(job(), deps)).toEqual({
      photo: `products/${PG_USER}/${COKE}.jpg`,
      photoSrc: 'camera_read',
      uploaded: false,
    });
  });

  test('a scan with no photograph and nothing stored records no photo (B8)', async () => {
    // A photo is the price of contributing, never a condition of using: the
    // scan still records the trade item, with the photo columns left alone.
    const { deps, uploadCount } = depsWith(null);

    expect(await storeFrontOfPackagePhoto(job(), deps)).toBeNull();
    expect(uploadCount()).toBe(0);
    expect(await storedObjects(PG_USER)).toEqual([]);
  });

  test('the lookup is asked before any bytes move, with the caller and budget', async () => {
    const { deps, lookups } = depsWith(null);

    await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(4) }),
      deps,
    );

    expect(lookups).toEqual([[PG_USER, BUDGET, COKE]]);
  });

  test('a CAPTURE replaces: writes over the stored photograph without asking (P4, D3)', async () => {
    // Photo-first capture B.2. The barcode-only path above looks the existing
    // photograph up and re-uploads nothing; a capture is the person's
    // deliberate act about THIS package - photographed, read, confirmed - so
    // the bytes in hand supersede whatever the address holds. The lookup is
    // not even asked: with `replace` there is nothing it could change.
    const first = depsWith(null);
    const week1 = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(1) }),
      first.deps,
    );
    const bytesAfterFirst = await readFile(join(dir, week1!.photo));

    const again = depsWith({
      path: week1!.photo,
      provenance: 'camera_read',
      mine: true,
    });
    const replaced = await storeFrontOfPackagePhoto(
      job({ rawUpload: await packageFront(2), replace: true }),
      again.deps,
    );

    expect(replaced).toEqual({
      photo: week1!.photo,
      photoSrc: 'camera_read',
      uploaded: true,
    });
    expect(again.uploadCount()).toBe(1);
    expect(again.lookups).toEqual([]);
    // One address, one object pair, NEW bytes.
    expect(await storedObjects(PG_USER)).toEqual([
      `${COKE}.jpg`,
      `${COKE}_thumb.jpg`,
    ]);
    expect(
      (await readFile(join(dir, week1!.photo))).equals(bytesAfterFirst),
    ).toBe(false);
  });

  test('replace with nothing in hand is the ordinary lookup', async () => {
    // A flag with no bytes has nothing to replace, so the existing photograph
    // answers exactly as it does for a barcode-only write.
    const { deps, lookups, uploadCount } = depsWith({
      path: `products/${OTHER_USER}/${COKE}.jpg`,
      provenance: 'camera_read',
      mine: false,
    });
    expect(
      await storeFrontOfPackagePhoto(job({ replace: true }), deps),
    ).toEqual({
      photo: `products/${OTHER_USER}/${COKE}.jpg`,
      photoSrc: 'remembered',
      uploaded: false,
    });
    expect(lookups).toHaveLength(1);
    expect(uploadCount()).toBe(0);
  });

  test('a stored capture is re-encoded, not passed through', async () => {
    // Every upload goes through the same sharp pipeline the receipt images
    // use, so EXIF is stripped and the dimensions are capped whatever the
    // client sent.
    const { deps } = depsWith(null);
    const raw = await packageFront(5);

    const stored = await storeFrontOfPackagePhoto(
      job({ rawUpload: raw }),
      deps,
    );

    const written = await readFile(join(dir, stored!.photo));
    expect(written).not.toEqual(raw);
    expect((await sharp(written).metadata()).format).toBe('jpeg');
  });

  // THE DEFAULT DEPS ARE NOT ASSERTED HERE, deliberately. They are bare
  // references to the real repository factory and the real uploader, and
  // another file in this suite calls `mock.module` on the repository module,
  // which Bun applies process-wide: an identity check on them passes alone and
  // fails in a full run, depending on which file loaded first. The default
  // wiring is proved instead in `integration-tests/receipt-product-photo.test.ts`,
  // which drives it against the real database in its own process.
});
