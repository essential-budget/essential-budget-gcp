/**
 * Preparing dropped or browsed files as recipe photos (slice P.8c).
 */
import { describe, it, expect, vi } from 'vitest';

const { prepareReceiptFiles } = vi.hoisted(() => ({
  prepareReceiptFiles: vi.fn(),
}));
vi.mock('@/features/receipts/hooks/useReceiptCapture', () => ({
  prepareReceiptFiles,
}));

import {
  prepareRecipePhotoFiles,
  flattenPreparedPhotos,
} from './prepareRecipePhotoFiles';

const file = (type: string) => new File(['x'], 'f', { type });

describe('prepareRecipePhotoFiles', () => {
  it('drops non-images silently rather than sending them to be refused', async () => {
    // A recipe photo has no PDF path. A dropped folder of mixed files should
    // add the pictures, not fail wholesale on the first spreadsheet.
    prepareReceiptFiles.mockResolvedValueOnce([
      { images: [{ base64: 'A', mimeType: 'image/jpeg' }] },
    ]);

    const out = await prepareRecipePhotoFiles([
      file('image/jpeg'),
      file('application/pdf'),
      file('text/csv'),
    ]);

    expect(prepareReceiptFiles).toHaveBeenCalledTimes(1);
    expect(prepareReceiptFiles.mock.calls[0]![0]).toHaveLength(1);
    expect(out).toEqual([{ base64: 'A', mimeType: 'image/jpeg' }]);
  });

  it('does no work at all when nothing dropped was an image', async () => {
    prepareReceiptFiles.mockClear();
    expect(await prepareRecipePhotoFiles([file('application/pdf')])).toEqual(
      [],
    );
    expect(prepareReceiptFiles).not.toHaveBeenCalled();
  });
});

describe('flattenPreparedPhotos', () => {
  it('turns every captured image into its own photo', () => {
    // A PreparedReceipt can carry several images (a long receipt); a recipe
    // photo is one picture, so they flatten rather than collapse.
    expect(
      flattenPreparedPhotos([
        { images: [{ base64: 'A', mimeType: 'image/jpeg' }] },
        {
          images: [
            { base64: 'B', mimeType: 'image/jpeg' },
            { base64: 'C', mimeType: 'image/png' },
          ],
        },
      ]),
    ).toEqual([
      { base64: 'A', mimeType: 'image/jpeg' },
      { base64: 'B', mimeType: 'image/jpeg' },
      { base64: 'C', mimeType: 'image/png' },
    ]);
  });
});
