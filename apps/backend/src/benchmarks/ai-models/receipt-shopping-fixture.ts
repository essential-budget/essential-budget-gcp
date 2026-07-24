import { createHash } from 'node:crypto';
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

const clarifyMatchSchema = z
  .object({ id: z.string().min(1), canonical: z.string().nullable() })
  .strict();

export const ReceiptProductClarifySuiteSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('receipt-product-clarify'),
    benchmark_id: z.literal('canonical-product-exact-match'),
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
                products: z
                  .array(
                    z
                      .object({ id: z.string().min(1), nm: z.string().min(1) })
                      .strict(),
                  )
                  .min(1),
              })
              .strict(),
            expected: z
              .object({
                matches: z.array(clarifyMatchSchema).min(1),
                invariants: z.array(z.string().min(1)).min(1),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

export type ReceiptProductClarifySuite = z.infer<
  typeof ReceiptProductClarifySuiteSchema
>;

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

export async function loadReceiptProductClarifyCases(): Promise<ReceiptProductClarifySuite> {
  return ReceiptProductClarifySuiteSchema.parse(
    await Bun.file(
      new URL('receipt-product-clarify.v1.json', FIXTURE_ROOT),
    ).json(),
  );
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

export async function renderRecipeScanBenchmarkSource(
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
