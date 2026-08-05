/**
 * The receipt-named storage wrappers in `receipt-image.service.ts` (recipe
 * photos plan, slice P.3a).
 *
 * The storage I/O moved to `object-storage.service.ts` and these six wrappers
 * are what keep every existing receipt caller working. They are the
 * compatibility surface, so a test that each one really delegates is what stops
 * a future edit from quietly breaking the receipt upload, serve, cleanup or
 * orphan-sweep paths.
 *
 * They are deliberately FUNCTIONS rather than `export { x as y } from`: a
 * re-export let `mock.module` from another suite follow the edge into the
 * neutral module and poison it for the rest of the run. See the slice notes.
 *
 * Exercised through the filesystem driver against a temp directory, which is
 * the same driver the e2e capture flow uses.
 */

import { describe, test, expect, beforeEach, afterEach } from 'bun:test';
import { mkdtemp, rm, readFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  uploadReceiptImages,
  uploadReceiptObject,
  deleteReceiptImages,
  deleteStorageObjectsReporting,
  listReceiptObjectPaths,
} from '../receipt-image.service';

let dir: string;
let previous: string | undefined;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'receipt-shim-'));
  previous = process.env.RECEIPT_STORAGE_DIR;
  process.env.RECEIPT_STORAGE_DIR = dir;
});

afterEach(async () => {
  if (previous === undefined) delete process.env.RECEIPT_STORAGE_DIR;
  else process.env.RECEIPT_STORAGE_DIR = previous;
  await rm(dir, { recursive: true, force: true });
});

describe('receipt storage wrappers delegate to the neutral module', () => {
  test('uploadReceiptImages writes the image and its thumbnail', async () => {
    await uploadReceiptImages(
      {
        imagePath: 'receipts/b1/r1.jpg',
        thumbnailPath: 'receipts/b1/r1_thumb.jpg',
      },
      Buffer.from('image'),
      Buffer.from('thumb'),
    );

    expect((await readFile(join(dir, 'receipts/b1/r1.jpg'))).toString()).toBe(
      'image',
    );
    expect(
      (await readFile(join(dir, 'receipts/b1/r1_thumb.jpg'))).toString(),
    ).toBe('thumb');
  });

  test('uploadReceiptObject writes a segment object', async () => {
    // Read back from disk rather than through `downloadReceiptImage`.
    // `receipt-tax-report.zip.test.ts` calls `mock.module` on this module and
    // replaces exactly that export, process-wide, so whether a call here gets
    // the real function or the tax-report double depends on test FILE ORDER.
    // `downloadObject` is covered directly in object-storage.service.test.ts,
    // where no such mock exists.
    await uploadReceiptObject('receipts/b1/seg2.jpg', Buffer.from('segment'));
    expect((await readFile(join(dir, 'receipts/b1/seg2.jpg'))).toString()).toBe(
      'segment',
    );
  });

  test('deleteReceiptImages removes objects', async () => {
    await uploadReceiptObject('receipts/b1/gone.jpg', Buffer.from('x'));
    await deleteReceiptImages(['receipts/b1/gone.jpg']);
    expect(await listReceiptObjectPaths()).toEqual([]);
  });

  test('deleteStorageObjectsReporting reports per-path outcomes', async () => {
    // The storage-deletion drain injects this function, so nothing else in the
    // suite executes the wrapper itself. It is the drain's only source of truth
    // about what was really removed.
    await uploadReceiptObject('receipts/b1/a.jpg', Buffer.from('a'));

    const outcomes = await deleteStorageObjectsReporting([
      'receipts/b1/a.jpg',
      'receipts/b1/missing.jpg',
    ]);

    expect(outcomes).toEqual([
      { path: 'receipts/b1/a.jpg', ok: true },
      { path: 'receipts/b1/missing.jpg', ok: true },
    ]);
  });

  test('listReceiptObjectPaths defaults to the receipts/ prefix', async () => {
    // The default lives in this wrapper, not in the neutral module, so that a
    // caller cannot sweep the wrong tree by omitting an argument. This is the
    // test that pins where the default lives.
    await uploadReceiptObject('receipts/b1/keep.jpg', Buffer.from('r'));
    await uploadReceiptObject('recipes/b1/other.jpg', Buffer.from('p'));

    expect(await listReceiptObjectPaths()).toEqual(['receipts/b1/keep.jpg']);
  });

  test('listReceiptObjectPaths accepts an explicit prefix', async () => {
    await uploadReceiptObject('recipes/b1/other.jpg', Buffer.from('p'));
    expect(await listReceiptObjectPaths('recipes/')).toEqual([
      'recipes/b1/other.jpg',
    ]);
  });
});
