import { describe, it, expect } from 'vitest';
import { ImportRecipeUrlSchema, ScanRecipeSchema } from './recipe.schema';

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
