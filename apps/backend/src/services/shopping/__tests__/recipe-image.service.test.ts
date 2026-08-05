/**
 * Recipe photo processing (recipe photos plan, slice P.3b).
 *
 * Real images throughout, generated with sharp. A fixture-free test here would
 * be testing a mock of the thing whose behaviour is the whole point.
 */

import { describe, test, expect } from 'bun:test';
import sharp from 'sharp';
import {
  processRecipePhoto,
  RecipePhotoProcessingError,
  recipeImagePaths,
} from '../recipe-image.service';

/** CRC-32, needed because rewriting a PNG header invalidates its chunk CRC and
 *  sharp rejects the file before ever reading the dimensions. */
function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of buf) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) {
      crc = crc & 1 ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * A small, structurally valid PNG whose IHDR claims `width` x `height`.
 *
 * This is what a decompression bomb is: a few kilobytes on disk that a decoder
 * would expand into an enormous bitmap.
 */
async function pngDeclaring(width: number, height: number): Promise<Buffer> {
  const png = await sharp({
    create: {
      width: 4,
      height: 4,
      channels: 3,
      background: { r: 0, g: 0, b: 0 },
    },
  })
    .png()
    .toBuffer();

  // 8-byte signature, then the IHDR chunk: 4-byte length, 4-byte type,
  // 13-byte data (width, height, ...), 4-byte CRC over type+data.
  png.writeUInt32BE(width, 16);
  png.writeUInt32BE(height, 20);
  png.writeUInt32BE(crc32(png.subarray(12, 29)), 29);
  return png;
}

/** A plain coloured JPEG of the given size. */
async function jpeg(width: number, height: number): Promise<Buffer> {
  return sharp({
    create: {
      width,
      height,
      channels: 3,
      background: { r: 200, g: 120, b: 60 },
    },
  })
    .jpeg()
    .toBuffer();
}

describe('processRecipePhoto', () => {
  test('caps the longest edge at 2000px, preserving aspect ratio', async () => {
    const result = await processRecipePhoto(await jpeg(4000, 2000));

    expect(result.width).toBe(2000);
    expect(result.height).toBe(1000);
  });

  test('does not enlarge an image smaller than the cap', async () => {
    // withoutEnlargement. Upscaling invents detail and costs bytes for nothing.
    const result = await processRecipePhoto(await jpeg(640, 480));

    expect(result.width).toBe(640);
    expect(result.height).toBe(480);
  });

  test('produces a 320px-wide thumbnail', async () => {
    const result = await processRecipePhoto(await jpeg(2400, 1200));
    const thumb = await sharp(result.thumbnailBuffer).metadata();

    expect(thumb.width).toBe(320);
    expect(thumb.format).toBe('jpeg');
  });

  test('converts PNG and WebP input to JPEG', async () => {
    // The stored format is JPEG regardless of what arrived, so the serve route
    // can send one content type and the size story stays predictable.
    const png = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .png()
      .toBuffer();
    const webp = await sharp({
      create: {
        width: 800,
        height: 600,
        channels: 3,
        background: { r: 10, g: 20, b: 30 },
      },
    })
      .webp()
      .toBuffer();

    for (const input of [png, webp]) {
      const result = await processRecipePhoto(input);
      expect(result.mimeType).toBe('image/jpeg');
      expect((await sharp(result.imageBuffer).metadata()).format).toBe('jpeg');
    }
  });

  test('strips EXIF, including GPS', async () => {
    // The reason this matters more for recipes than receipts: these photos
    // become public when a recipe is published, so a retained GPS tag would
    // publish the kitchen's location.
    const withExif = await sharp({
      create: {
        width: 600,
        height: 400,
        channels: 3,
        background: { r: 1, g: 2, b: 3 },
      },
    })
      .withExif({
        IFD0: { Copyright: 'someone', Artist: 'someone else' },
      })
      .jpeg()
      .toBuffer();

    expect((await sharp(withExif).metadata()).exif).toBeDefined();

    const result = await processRecipePhoto(withExif);
    expect((await sharp(result.imageBuffer).metadata()).exif).toBeUndefined();
  });

  test('applies EXIF orientation, so stored dimensions match what the user saw', async () => {
    // Orientation 6 means "rotate 90 degrees on display". A pipeline that drops
    // EXIF without applying it first stores a sideways photo, and the gallery
    // then lays out every cell with the wrong aspect ratio.
    const sideways = await sharp({
      create: {
        width: 800,
        height: 400,
        channels: 3,
        background: { r: 9, g: 9, b: 9 },
      },
    })
      .withMetadata({ orientation: 6 })
      .jpeg()
      .toBuffer();

    const result = await processRecipePhoto(sideways);

    expect(result.width).toBe(400);
    expect(result.height).toBe(800);
  });

  test('hashes the RAW upload, not the re-encoded result', async () => {
    // Same source bytes must produce the same hash regardless of our encoder
    // settings, so re-picking the same file stays recognisable across a future
    // quality change.
    const source = await jpeg(900, 700);
    const a = await processRecipePhoto(source);
    const b = await processRecipePhoto(source);

    expect(a.sha256).toBe(b.sha256);

    const different = await processRecipePhoto(await jpeg(901, 700));
    expect(different.sha256).not.toBe(a.sha256);
  });

  test('reports the byte count of what will actually be stored', async () => {
    const result = await processRecipePhoto(await jpeg(1500, 1000));
    expect(result.bytes).toBe(result.imageBuffer.length);
    expect(result.bytes).toBeGreaterThan(0);
  });

  test('rejects a buffer that is not an image', async () => {
    await expect(
      processRecipePhoto(Buffer.from('this is not an image')),
    ).rejects.toThrow(RecipePhotoProcessingError);
  });

  test('rejects a truncated image rather than storing half of one', async () => {
    const whole = await jpeg(1200, 900);
    const truncated = whole.subarray(0, Math.floor(whole.length / 3));

    await expect(processRecipePhoto(truncated)).rejects.toThrow(
      RecipePhotoProcessingError,
    );
  });

  test('rejects a decompression bomb before decoding it', async () => {
    // A real bomb is a SMALL file whose header declares an enormous bitmap, so
    // the fixture is a small PNG with its IHDR dimensions rewritten. Generating
    // a genuinely huge image instead would allocate hundreds of megabytes in
    // the test and, more to the point, would prove nothing about whether the
    // guard runs before the decode.
    //
    // 12000x12000 is 144 megapixels: above OUR 100 megapixel limit and below
    // sharp's own ~268 megapixel ceiling. That gap is the only range where this
    // guard is the thing doing the rejecting, so it is the only range that
    // tests it. A larger fixture is rejected by sharp first and would pass this
    // test even if the guard were deleted.
    const bomb = await pngDeclaring(12000, 12000);

    await expect(processRecipePhoto(bomb)).rejects.toThrow(
      /too large to decode/,
    );
  });

  test('accepts a large photo that is still under the decode limit', async () => {
    // The guard must not be so tight that a real camera photo trips it. This
    // declares 8000x8000 (64 megapixels, above any phone), which is under the
    // 100 megapixel limit and must pass the guard.
    const large = await pngDeclaring(8000, 8000);

    // It fails LATER, at the decode, because the pixel data does not match the
    // rewritten header. The point is that it gets past the size guard: a
    // too-tight limit would produce the "too large to decode" message instead.
    await expect(processRecipePhoto(large)).rejects.toThrow(
      /could not re-encode|unreadable/,
    );
  });

  test('rejects a header that declares no dimensions', async () => {
    // A crafted or corrupt header can parse while reporting nothing usable.
    // Without this branch the zero would flow into the pixel-count check, pass
    // it trivially, and only fail somewhere further down.
    await expect(processRecipePhoto(await pngDeclaring(0, 0))).rejects.toThrow(
      RecipePhotoProcessingError,
    );
  });

  test('rejects HEIC cleanly, since stock sharp cannot decode it', async () => {
    // The client re-encodes to JPEG, so a HEIC arriving means something
    // upstream changed. It has to surface as "try a different picture", never
    // as a 500. A real HEIC header is enough: sharp fails at the same point.
    const heic = Buffer.concat([
      Buffer.from([0x00, 0x00, 0x00, 0x18]),
      Buffer.from('ftypheic'),
      Buffer.alloc(64),
    ]);

    await expect(processRecipePhoto(heic)).rejects.toThrow(
      RecipePhotoProcessingError,
    );
  });
});

describe('recipeImagePaths', () => {
  test('derives both paths under the recipes/ prefix', () => {
    // NOT receipts/. The weekly sweep deletes anything under a scanned prefix
    // that fails that prefix's pattern, so a photo under the receipts tree
    // would be deleted by the receipt sweep as an orphan.
    const paths = recipeImagePaths('b1', 'r1', 'img1');
    expect(paths.imagePath).toBe('recipes/b1/r1/img1.jpg');
    expect(paths.thumbnailPath).toBe('recipes/b1/r1/img1_thumb.jpg');
    expect(paths.imagePath.startsWith('recipes/')).toBe(true);
  });

  test('is a pure function of the three ids', () => {
    // The serve route rebuilds this from ids it has already checked access to.
    // If it ever depended on anything else, a crafted request could steer it.
    expect(recipeImagePaths('b1', 'r1', 'a')).not.toEqual(
      recipeImagePaths('b1', 'r1', 'b'),
    );
    expect(recipeImagePaths('b1', 'r1', 'a')).toEqual(
      recipeImagePaths('b1', 'r1', 'a'),
    );
  });
});
