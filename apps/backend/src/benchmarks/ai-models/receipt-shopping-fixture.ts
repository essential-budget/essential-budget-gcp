import { createHash } from 'node:crypto';
import { PIXEL_PINS_ENFORCED } from './hash';
import sharp from 'sharp';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import {
  normalizeReceiptParseOutput,
  receiptParseLineSchema,
  receiptParseResultSchema,
  type ReceiptParseResult,
} from '../../services/receipt-parse.schema';
import type { ParseSource } from '../../services/receipt-parse.service';
import { recipeScanResultSchema } from '../../services/shopping/recipe-scan.core';
import { receiptIdentityExpectationSchema } from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import { FixtureProvenanceSchema } from './fixture';
import { renderSyntheticDocument } from './synthetic-document-renderer';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const caseIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);

const receiptGoldenExpectedSchema = receiptParseResultSchema
  .partial()
  .omit({ lineItems: true })
  .extend({
    minConfidence: z.number().min(0).max(1).optional(),
    lineItemCount: z.number().int().nonnegative().optional(),
    lineItems: z
      .array(
        receiptParseLineSchema
          .partial()
          .extend({ lineNo: receiptParseLineSchema.shape.lineNo })
          .strict(),
      )
      .optional(),
    // Identity accuracy is scored by the live golden suite, not by this
    // benchmark, but both read the SAME expectation files, so the block is
    // accepted here under the suite's own schema rather than being a strict
    // schema failure the day a fixture carrying one joins the benchmark.
    identity: receiptIdentityExpectationSchema.optional(),
    // Same reason as `identity`: the live suite scores intra-receipt brand
    // self-consistency (S4), the benchmark does not, but both read the SAME
    // expectation files, so the key is accepted rather than being a strict
    // schema failure the day such a fixture joins the benchmark.
    brandConsistent: z.boolean().optional(),
  })
  .strict();

const receiptParseFixtureCaseSchema = z
  .object({
    case_id: caseIdSchema,
    format: z.enum(['image', 'pdf']),
    segment_count: z.number().int().min(1).max(3),
    prompt_hash: sha256Schema,
    provenance: FixtureProvenanceSchema.refine(
      (value) => value.kind === 'public_attributed',
      'Receipt golden fixtures must be publicly attributed',
    ),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.format === 'pdf' && value.segment_count !== 1) {
      context.addIssue({
        code: 'custom',
        path: ['segment_count'],
        message: 'PDF receipt fixtures cannot have image segments',
      });
    }
  });

export const ReceiptParseBenchmarkFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('receipt-parse'),
    benchmark_id: z.literal('attributed-receipt-golden-fidelity'),
    schema_hash: sha256Schema,
    cases: z.array(receiptParseFixtureCaseSchema).min(1),
  })
  .strict();

type ReceiptParseFixtureData = z.infer<
  typeof ReceiptParseBenchmarkFixtureSchema
>;

export type ReceiptParseBenchmarkCase =
  ReceiptParseFixtureData['cases'][number] & {
    expected: z.infer<typeof receiptGoldenExpectedSchema>;
    source: ParseSource;
  };

export type ReceiptParseBenchmarkFixture = Omit<
  ReceiptParseFixtureData,
  'cases'
> & { cases: ReceiptParseBenchmarkCase[] };

const candidateFlowSchema = z
  .object({
    id: z.string().min(1),
    nm: z.string().min(1),
    catNm: z.string().min(1),
    typ: z.string().min(1),
  })
  .strict();
const mappingProductSchema = z
  .object({ prod: z.string().min(1), nm: z.string().min(1) })
  .strict();
const mappingResponseSchema = z
  .object({
    suggestions: z.array(
      z
        .object({
          product: z.number().int(),
          flow: z.number().int(),
          confidence: z.number(),
        })
        .strict(),
    ),
  })
  .strict();

export const ProductFlowMapFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('product-flow-map'),
    benchmark_id: z.literal('candidate-flow-exact-match'),
    schema_hash: sha256Schema,
    provenance: FixtureProvenanceSchema,
    cases: z
      .array(
        z
          .object({
            case_id: caseIdSchema,
            prompt_hash: sha256Schema,
            input: z
              .object({
                flows: z.array(candidateFlowSchema).min(1),
                products: z.array(mappingProductSchema).min(1),
              })
              .strict(),
            expected: z
              .object({
                response: mappingResponseSchema,
                matches: z.array(
                  z
                    .object({
                      prod: z.string().min(1),
                      flow_id: z.string().nullable(),
                    })
                    .strict(),
                ),
                invariants: z.array(z.string().min(1)).min(1),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type ProductFlowMapFixture = z.infer<typeof ProductFlowMapFixtureSchema>;
export type ProductFlowMapFixtureCase = ProductFlowMapFixture['cases'][number];

const recipeScanFixtureCaseSchema = z
  .object({
    case_id: caseIdSchema,
    format: z.enum(['image', 'pdf']),
    printed_pages: z.array(z.array(z.string().min(1)).min(1)).min(1),
    source_sha256: sha256Schema,
    prompt_hash: sha256Schema,
    expected: z
      .object({
        response: recipeScanResultSchema,
        recipe_present: z.boolean(),
        invariants: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict();

export const RecipeScanFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('recipe-scan'),
    benchmark_id: z.literal('generated-recipe-field-facts'),
    provenance: FixtureProvenanceSchema.refine(
      (value) => value.kind === 'generated',
      'Recipe scan fixtures must be generated',
    ),
    schema_hash: sha256Schema,
    cases: z.array(recipeScanFixtureCaseSchema).min(1),
  })
  .strict();

export type RecipeScanFixture = z.infer<typeof RecipeScanFixtureSchema>;
export type RecipeScanFixtureCase = RecipeScanFixture['cases'][number];

const FIXTURE_ROOT = new URL(
  '../../../test-data/ai-model-benchmarks/receipts-shopping/',
  import.meta.url,
);
const RECEIPT_GOLDEN_ROOT = new URL(
  '../../../../../scripts/testing/receipt-golden/golden/',
  import.meta.url,
);
async function readBase64(url: URL): Promise<string> {
  return Buffer.from(await Bun.file(url).arrayBuffer()).toString('base64');
}

async function loadReceiptParseCase(
  fixtureCase: ReceiptParseFixtureData['cases'][number],
): Promise<ReceiptParseBenchmarkCase> {
  const extension = fixtureCase.format === 'pdf' ? 'pdf' : 'jpg';
  const primary = await readBase64(
    new URL(`${fixtureCase.case_id}.${extension}`, RECEIPT_GOLDEN_ROOT),
  );
  const expected = receiptGoldenExpectedSchema.parse(
    await Bun.file(
      new URL(`${fixtureCase.case_id}.expected.json`, RECEIPT_GOLDEN_ROOT),
    ).json(),
  );
  if (fixtureCase.format === 'pdf') {
    return {
      ...fixtureCase,
      expected,
      source: { kind: 'pdf', pdfBase64: primary },
    };
  }
  const additionalImagesBase64 = await Promise.all(
    Array.from({ length: fixtureCase.segment_count - 1 }, (_, index) =>
      readBase64(
        new URL(
          `${fixtureCase.case_id}.seg${index + 2}.jpg`,
          RECEIPT_GOLDEN_ROOT,
        ),
      ),
    ),
  );
  return {
    ...fixtureCase,
    expected,
    source: { kind: 'image', imageBase64: primary, additionalImagesBase64 },
  };
}

export async function loadReceiptParseBenchmarkFixture(): Promise<ReceiptParseBenchmarkFixture> {
  const data = ReceiptParseBenchmarkFixtureSchema.parse(
    await Bun.file(new URL('receipt-parse.v1.json', FIXTURE_ROOT)).json(),
  );
  return {
    ...data,
    cases: await Promise.all(data.cases.map(loadReceiptParseCase)),
  };
}

export async function loadProductFlowMapFixture(): Promise<ProductFlowMapFixture> {
  return ProductFlowMapFixtureSchema.parse(
    await Bun.file(new URL('product-flow-map.v1.json', FIXTURE_ROOT)).json(),
  );
}

export async function loadRecipeScanFixture(): Promise<RecipeScanFixture> {
  return RecipeScanFixtureSchema.parse(
    await Bun.file(new URL('recipe-scan.v1.json', FIXTURE_ROOT)).json(),
  );
}

async function normalizeGeneratedRecipePdf(pdfBase64: string): Promise<string> {
  const document = await PDFDocument.load(Buffer.from(pdfBase64, 'base64'), {
    updateMetadata: false,
  });
  const fixedDate = new Date('2000-01-01T00:00:00.000Z');
  document.setCreationDate(fixedDate);
  document.setModificationDate(fixedDate);
  document.setCreator('Essential Budget deterministic benchmark');
  document.setProducer('Essential Budget deterministic benchmark');
  const bytes = await document.save({
    useObjectStreams: false,
    addDefaultPage: false,
    objectsPerTick: Number.POSITIVE_INFINITY,
  });
  return Buffer.from(bytes).toString('base64');
}

/**
 * One rendering per case, cached for the life of the process. The contract
 * is "the source the model actually sees", singular: the test harness keys
 * canned responses by prompt hash, and the prompt embeds the rendered
 * bytes, so the map-building render and the benchmark-run render must be
 * THE SAME bytes. On Linux the image renderer is not even self-consistent
 * across calls (fontconfig-dependent rasterization), which broke that
 * agreement; caching makes it hold by construction on every platform.
 */
const renderedSourceCache = new Map<
  string,
  Promise<{ source: ParseSource; sourceSha256: string }>
>();

export function renderRecipeScanBenchmarkSource(
  fixtureCase: RecipeScanFixtureCase,
): Promise<{ source: ParseSource; sourceSha256: string }> {
  const cached = renderedSourceCache.get(fixtureCase.case_id);
  if (cached) return cached;
  const rendering = renderRecipeScanBenchmarkSourceUncached(fixtureCase);
  renderedSourceCache.set(fixtureCase.case_id, rendering);
  return rendering;
}

async function renderRecipeScanBenchmarkSourceUncached(
  fixtureCase: RecipeScanFixtureCase,
): Promise<{ source: ParseSource; sourceSha256: string }> {
  const rendered = await renderSyntheticDocument({
    format: fixtureCase.format === 'pdf' ? 'native_pdf' : 'image',
    printedPages: fixtureCase.printed_pages,
  });
  const encoded =
    rendered.kind === 'pdf'
      ? await normalizeGeneratedRecipePdf(rendered.pdfBase64)
      : rendered.imageBase64;
  const sourceSha256 = createHash('sha256')
    .update(Buffer.from(encoded, 'base64'))
    .digest('hex');
  const source: ParseSource =
    rendered.kind === 'pdf'
      ? { kind: 'pdf', pdfBase64: encoded }
      : { kind: 'image', imageBase64: rendered.imageBase64 };
  return { source, sourceSha256 };
}

export function parseReceiptBenchmarkContent(
  content: string,
): ReceiptParseResult | null {
  try {
    return receiptParseResultSchema.parse(
      normalizeReceiptParseOutput(JSON.parse(content)),
    );
  } catch {
    return null;
  }
}

// --- Recipe photo review (recipe photos plan, P.4a) -------------------------

const RecipePhotoReviewCaseSchema = z.object({
  case_id: z.string(),
  feature_id: z.literal('recipe-photo-review'),
  benchmark_id: z.string(),
  provenance: z.object({
    kind: z.enum(['synthetic', 'generated', 'public_attributed']),
    public_safe: z.boolean(),
    description: z.string(),
  }),
  input: z.object({
    recipe_title: z.string(),
    ingredient_names: z.array(z.string()),
  }),
  art: z.object({
    generator: z.literal('sharp-svg-png-v1'),
    svg: z.string(),
    svg_sha256: z.string(),
    png_sha256: z.string(),
  }),
  expected: z.object({
    response: z.object({
      isFood: z.boolean(),
      matchesRecipe: z.boolean(),
      isAppropriate: z.boolean(),
    }),
    accept: z.boolean(),
    note: z.string(),
  }),
});

const RecipePhotoReviewFixtureSchema = z.object({
  suite_version: z.string(),
  dataset_version: z.string(),
  expected_version: z.string(),
  schema_hash: z.string(),
  cases: z.array(RecipePhotoReviewCaseSchema),
});

export type RecipePhotoReviewFixtureCase = z.infer<
  typeof RecipePhotoReviewCaseSchema
>;
export type RecipePhotoReviewFixture = z.infer<
  typeof RecipePhotoReviewFixtureSchema
>;

/**
 * Render a fixture's SVG to the PNG the model actually sees.
 *
 * Both hashes are verified. The SVG hash catches an edited fixture; the PNG
 * hash catches the renderer itself drifting, which would silently change what
 * every model in the matrix was shown and make the comparison meaningless.
 */
export async function renderRecipePhotoReviewArt(
  fixtureCase: RecipePhotoReviewFixtureCase,
): Promise<{ imageBase64: string; imageSha256: string }> {
  const svgHash = createHash('sha256')
    .update(fixtureCase.art.svg)
    .digest('hex');
  if (svgHash !== fixtureCase.art.svg_sha256) {
    throw new Error(
      `Recipe photo SVG provenance drifted for ${fixtureCase.case_id}`,
    );
  }
  const png = await sharp(Buffer.from(fixtureCase.art.svg))
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  const imageSha256 = createHash('sha256').update(png).digest('hex');
  if (PIXEL_PINS_ENFORCED && imageSha256 !== fixtureCase.art.png_sha256) {
    throw new Error(`Recipe photo pixels drifted for ${fixtureCase.case_id}`);
  }
  return { imageBase64: png.toString('base64'), imageSha256 };
}

export async function loadRecipePhotoReviewFixture(): Promise<RecipePhotoReviewFixture> {
  return RecipePhotoReviewFixtureSchema.parse(
    await Bun.file(new URL('recipe-photo-review.v1.json', FIXTURE_ROOT)).json(),
  );
}

// --- Front-of-package read (barcode identity C.1) --------------------------

/**
 * The package fronts the front-of-package read is measured on.
 *
 * The art is DRAWN, not photographed, for the same reason the recipe photo
 * fixtures are: a real package front is somebody's brand photography, and a
 * benchmark that could not be published is a benchmark nobody can check. What
 * it must still carry is what the read actually depends on - a brand line, a
 * product line, and the printed net contents or item count - because the whole
 * question is whether a model separates the NAME from the SIZE (B2) off one
 * image.
 *
 * Every case states its expectation in STORED terms (`floz`, not `fl oz`),
 * because that is what the scoring compares: what production would write, not
 * what the package spells.
 */
const FrontOfPackageCaseSchema = z
  .object({
    case_id: caseIdSchema,
    feature_id: z.literal('receipt-front-of-package'),
    benchmark_id: z.string().min(1),
    provenance: FixtureProvenanceSchema,
    input: z.object({
      /** The receipt line the package is checked against, as printed. */
      raw_text: z.string().min(1),
      /** The trade item the decoder read; stated to the model, never asked. */
      gtin: z.string().min(1),
    }),
    art: z.object({
      generator: z.literal('sharp-svg-png-v1'),
      svg: z.string().min(1),
      svg_sha256: sha256Schema,
      png_sha256: sha256Schema,
    }),
    expected: z.object({
      name: z.string().nullable(),
      size_quantity: z.number().nullable(),
      size_unit: z.string().nullable(),
      pack_count: z.number().int().nullable(),
      matches_receipt_line: z.boolean(),
      note: z.string().min(1),
    }),
  })
  .strict();

const FrontOfPackageFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    schema_hash: sha256Schema,
    cases: z.array(FrontOfPackageCaseSchema).min(1),
  })
  .strict();

export type FrontOfPackageFixtureCase = z.infer<
  typeof FrontOfPackageCaseSchema
>;
export type FrontOfPackageFixture = z.infer<typeof FrontOfPackageFixtureSchema>;

/**
 * Render a fixture's SVG to the PNG the model actually sees.
 *
 * Both hashes are verified, exactly as the recipe photo fixtures verify
 * theirs: the SVG hash catches an edited fixture everywhere, and the pixel pin
 * catches the RENDERER drifting on the platform its hashes were produced on
 * (`PIXEL_PINS_ENFORCED`).
 */
export async function renderFrontOfPackageArt(
  fixtureCase: FrontOfPackageFixtureCase,
): Promise<{ imageBase64: string; imageSha256: string }> {
  const svgHash = createHash('sha256')
    .update(fixtureCase.art.svg)
    .digest('hex');
  if (svgHash !== fixtureCase.art.svg_sha256) {
    throw new Error(
      `Front-of-package SVG provenance drifted for ${fixtureCase.case_id}`,
    );
  }
  const png = await sharp(Buffer.from(fixtureCase.art.svg))
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  const imageSha256 = createHash('sha256').update(png).digest('hex');
  if (PIXEL_PINS_ENFORCED && imageSha256 !== fixtureCase.art.png_sha256) {
    throw new Error(
      `Front-of-package pixels drifted for ${fixtureCase.case_id}`,
    );
  }
  return { imageBase64: png.toString('base64'), imageSha256 };
}

export async function loadFrontOfPackageFixture(): Promise<FrontOfPackageFixture> {
  return FrontOfPackageFixtureSchema.parse(
    await Bun.file(
      new URL('receipt-front-of-package.v1.json', FIXTURE_ROOT),
    ).json(),
  );
}
