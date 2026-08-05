import { describe, it, expect } from 'vitest';
import {
  ImportRecipeUrlSchema,
  RecipeDetailSchema,
  RecipeImageSchema,
  ScanRecipeSchema,
  SetPrimaryImageSchema,
  UploadRecipeImageSchema,
} from './recipe.schema';

/**
 * ImportRecipeUrlSchema (plan section 8.5, D10): the recipe-URL-import payload.
 * The server hands this URL to an outbound fetch, so the shape matters: it must
 * be a syntactically valid URL (the SSRF-guarded fetcher then re-validates the
 * scheme and host) and bounded in length.
 */
describe('ImportRecipeUrlSchema', () => {
  it('accepts a valid https URL', () => {
    expect(
      ImportRecipeUrlSchema.safeParse({
        url: 'https://example.com/recipes/pancakes',
      }).success,
    ).toBe(true);
  });

  it('rejects a non-URL string', () => {
    expect(ImportRecipeUrlSchema.safeParse({ url: 'not a url' }).success).toBe(
      false,
    );
  });

  it('rejects a missing url', () => {
    expect(ImportRecipeUrlSchema.safeParse({}).success).toBe(false);
  });

  it('rejects a URL longer than 2000 chars', () => {
    expect(
      ImportRecipeUrlSchema.safeParse({
        url: 'https://example.com/' + 'a'.repeat(2001),
      }).success,
    ).toBe(false);
  });
});

/**
 * ScanRecipeSchema (plan section 8.5, Phase 8, PREMIUM): the recipe-scan upload
 * payload. Either a base64 image or a small PDF is required (the refine), bounded
 * like the receipt upload so the 2MB request middleware is never exceeded.
 */
describe('ScanRecipeSchema', () => {
  const big = (n: number) => 'x'.repeat(n);

  it('accepts an image-only body', () => {
    expect(ScanRecipeSchema.safeParse({ imageBase64: big(200) }).success).toBe(
      true,
    );
  });

  it('accepts a PDF-only body', () => {
    expect(ScanRecipeSchema.safeParse({ pdfBase64: big(200) }).success).toBe(
      true,
    );
  });

  it('rejects a body with neither image nor PDF (the refine)', () => {
    const res = ScanRecipeSchema.safeParse({});
    expect(res.success).toBe(false);
    if (!res.success) {
      expect(res.error.issues[0].message).toBe(
        'Provide a recipe image or PDF to scan',
      );
    }
  });

  it('rejects an image that is too short or too long', () => {
    expect(ScanRecipeSchema.safeParse({ imageBase64: 'short' }).success).toBe(
      false,
    );
    expect(
      ScanRecipeSchema.safeParse({ imageBase64: big(1_900_001) }).success,
    ).toBe(false);
  });

  it('rejects a PDF that exceeds the cap', () => {
    expect(
      ScanRecipeSchema.safeParse({ pdfBase64: big(1_800_001) }).success,
    ).toBe(false);
  });
});

/**
 * Recipe photo schemas (recipe photos plan, slice P.2).
 *
 * The upload cap is the one assertion here that guards real money and real
 * memory: it matches UploadReceiptSchema exactly, and it sits below the
 * middleware body cap. Everything else pins shape so a later slice cannot
 * quietly drop a field between the database and the client.
 */
describe('UploadRecipeImageSchema', () => {
  const big = (n: number) => 'a'.repeat(n);

  it('accepts a JPEG upload at a normal size', () => {
    expect(
      UploadRecipeImageSchema.safeParse({
        imageBase64: big(50_000),
        mimeType: 'image/jpeg',
      }).success,
    ).toBe(true);
  });

  it('rejects an image below the minimum and above the cap', () => {
    // The cap is the same 1_900_000 UploadReceiptSchema uses. Raising it here
    // without raising the middleware body cap turns oversized uploads into an
    // opaque 413 instead of a clean validation error.
    expect(
      UploadRecipeImageSchema.safeParse({
        imageBase64: big(99),
        mimeType: 'image/jpeg',
      }).success,
    ).toBe(false);
    expect(
      UploadRecipeImageSchema.safeParse({
        imageBase64: big(1_900_001),
        mimeType: 'image/jpeg',
      }).success,
    ).toBe(false);
  });

  it('accepts every MIME type the processor can be handed, including HEIC', () => {
    // HEIC is deliberately ACCEPTED by the schema and rejected by the
    // processor with the "try a different picture" path, because stock sharp
    // cannot decode it. Refusing it here would surface as a validation error
    // that reads like a bug rather than a handled case.
    for (const mimeType of [
      'image/jpeg',
      'image/png',
      'image/webp',
      'image/heic',
    ] as const) {
      expect(
        UploadRecipeImageSchema.safeParse({
          imageBase64: big(50_000),
          mimeType,
        }).success,
      ).toBe(true);
    }
  });

  it('rejects a MIME type the processor cannot handle', () => {
    expect(
      UploadRecipeImageSchema.safeParse({
        imageBase64: big(50_000),
        mimeType: 'image/gif',
      }).success,
    ).toBe(false);
    expect(
      UploadRecipeImageSchema.safeParse({
        imageBase64: big(50_000),
        mimeType: 'application/pdf',
      }).success,
    ).toBe(false);
  });

  it('requires the MIME type', () => {
    expect(
      UploadRecipeImageSchema.safeParse({ imageBase64: big(50_000) }).success,
    ).toBe(false);
  });
});

describe('RecipeImageSchema', () => {
  const valid = {
    id: 'img-1',
    sort: 0,
    prim: true,
    w: 1600,
    h: 1200,
    bytes: 240_000,
    cre: '2026-08-01T00:00:00.000Z',
  };

  it('accepts a stored photo', () => {
    expect(RecipeImageSchema.safeParse(valid).success).toBe(true);
  });

  it('defaults sort and prim so a partial row still parses', () => {
    const parsed = RecipeImageSchema.parse({
      id: 'img-2',
      w: 800,
      h: 600,
      bytes: 1000,
      cre: '2026-08-01T00:00:00.000Z',
    });
    expect(parsed.sort).toBe(0);
    expect(parsed.prim).toBe(false);
  });

  it('rejects non-positive dimensions and byte counts', () => {
    expect(RecipeImageSchema.safeParse({ ...valid, w: 0 }).success).toBe(false);
    expect(RecipeImageSchema.safeParse({ ...valid, h: -1 }).success).toBe(
      false,
    );
    expect(RecipeImageSchema.safeParse({ ...valid, bytes: 0 }).success).toBe(
      false,
    );
  });

  it('carries no path or url field', () => {
    // Object paths are DERIVED from (budgetId, recipeId, imageId) at read time.
    // A path arriving in a payload would be a capability the reader could
    // tamper with, which is the invariant the receipt path also holds.
    const parsed = RecipeImageSchema.parse(valid) as Record<string, unknown>;
    expect(parsed.path).toBeUndefined();
    expect(parsed.url).toBeUndefined();
  });
});

describe('RecipeDetailSchema images', () => {
  it('defaults images to an empty array', () => {
    // A recipe with no photos must parse without the field, so every existing
    // caller and stored payload keeps working.
    const parsed = RecipeDetailSchema.parse({
      recipe: {
        id: 'r1',
        bgt: 'b1',
        title: 'Soup',
        arch: false,
        sort: 0,
        ingredientCount: 0,
        cre: '2026-08-01T00:00:00.000Z',
        upd: '2026-08-01T00:00:00.000Z',
        ver: 1,
      },
      ingredients: [],
      cost: {
        total: 0,
        pricedCount: 0,
        unpricedCount: 0,
        approxCount: 0,
        cur: 'USD',
      },
    });
    expect(parsed.images).toEqual([]);
  });
});

describe('SetPrimaryImageSchema', () => {
  it('requires a non-empty id', () => {
    expect(SetPrimaryImageSchema.safeParse({ id: 'img-1' }).success).toBe(true);
    expect(SetPrimaryImageSchema.safeParse({ id: '' }).success).toBe(false);
    expect(SetPrimaryImageSchema.safeParse({}).success).toBe(false);
  });
});
