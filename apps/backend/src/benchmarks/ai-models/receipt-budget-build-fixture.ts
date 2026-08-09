/**
 * Fixture schema + loader for the `receipt-budget-build` benchmark (receipt
 * sync v2, slice S2): residue evidence -> chart placements. Cases mirror the
 * exact prompt input of `receipt-budget-build.core.ts`, and expectations are
 * expressed against RESOLVED placements (real fixture ids / appended names),
 * never against raw response indexes, so a differently-ordered but equivalent
 * response still scores.
 */

import { z } from 'zod';
import {
  BuildAmountBasisSchema,
  BuildCadenceSchema,
} from '@my-eb-app/shared/schemas/budget-tracker';
import { FixtureProvenanceSchema } from './fixture';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const caseIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const chartCategorySchema = z
  .object({
    id: z.string().min(1),
    nm: z.string().min(1),
    parentId: z.string().min(1).nullable(),
    typ: z.enum(['I', 'E', 'T']),
  })
  .strict();

const existingFlowSchema = z
  .object({
    id: z.string().min(1),
    nm: z.string().min(1),
    categoryNm: z.string().min(1),
    typ: z.string().min(1),
  })
  .strict();

const residueMerchantSchema = z
  .object({
    merchant: z.string().min(1),
    nm: z.string().min(1),
    receiptCount: z.number().int().min(1),
    firstDate: isoDateSchema,
    lastDate: isoDateSchema,
    typicalGapDays: z.number().int().min(1).nullable(),
    totalCents: z.number().int().nonnegative(),
    sampleProducts: z.array(z.string().min(1)),
  })
  .strict();

const residueProductSchema = z
  .object({
    product: z.string().min(1),
    nm: z.string().min(1),
    occurrenceCount: z.number().int().min(1),
    firstDate: isoDateSchema,
    lastDate: isoDateSchema,
    typicalGapDays: z.number().int().min(1).nullable(),
    totalCents: z.number().int().nonnegative(),
    seenAt: z.array(z.string().min(1)),
  })
  .strict();

/** Where a residue item's evidence must end up. */
const expectedTargetSchema = z.discriminatedUnion('kind', [
  /** A NEW flow placed in this existing category (either level). */
  z
    .object({
      kind: z.literal('existing-category'),
      categoryId: z.string().min(1),
    })
    .strict(),
  /** A NEW flow placed in an appended category with one of these names. */
  z
    .object({
      kind: z.literal('new-category'),
      nameOneOf: z.array(z.string().min(1)).min(1),
    })
    .strict(),
  /** Routed into this existing flow (update mode). */
  z
    .object({ kind: z.literal('existing-flow'), flowId: z.string().min(1) })
    .strict(),
  /** A one-off: no flow at all (rule 0/0). */
  z.object({ kind: z.literal('skip') }).strict(),
]);

const expectedItemSchema = z
  .object({
    /** The residue merchant/product key the expectation is about. */
    key: z.string().min(1),
    target: expectedTargetSchema,
    /** Expected cadence, only meaningful for new-flow targets. */
    cadence: BuildCadenceSchema.optional(),
    /** Expected amount basis, only meaningful for new-flow targets. */
    amountBasis: BuildAmountBasisSchema.optional(),
  })
  .strict();

const buildFixtureCaseSchema = z
  .object({
    case_id: caseIdSchema,
    prompt_hash: sha256Schema,
    input: z
      .object({
        categories: z.array(chartCategorySchema),
        flows: z.array(existingFlowSchema),
        merchants: z.array(residueMerchantSchema),
        products: z.array(residueProductSchema),
      })
      .strict(),
    expected: z
      .object({
        merchants: z.array(expectedItemSchema),
        products: z.array(expectedItemSchema),
        invariants: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    // Every residue item must carry exactly one expectation, keyed to it.
    const check = (
      kind: 'merchants' | 'products',
      keys: string[],
      expected: { key: string }[],
    ) => {
      // Element-wise comparison of the sorted key lists: separator-free,
      // so no key content can ever collide with a join delimiter.
      const sortedKeys = [...keys].sort();
      const sortedExpectedKeys = expected.map((item) => item.key).sort();
      if (
        sortedKeys.length !== sortedExpectedKeys.length ||
        sortedKeys.some((key, index) => key !== sortedExpectedKeys[index])
      ) {
        context.addIssue({
          code: 'custom',
          path: ['expected', kind],
          message: `expected.${kind} must cover the residue ${kind} exactly`,
        });
      }
    };
    check(
      'merchants',
      value.input.merchants.map((merchant) => merchant.merchant),
      value.expected.merchants,
    );
    check(
      'products',
      value.input.products.map((product) => product.product),
      value.expected.products,
    );
  });

export const ReceiptBudgetBuildFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('receipt-budget-build'),
    benchmark_id: z.literal('residue-chart-placement'),
    schema_hash: sha256Schema,
    provenance: FixtureProvenanceSchema,
    cases: z.array(buildFixtureCaseSchema).min(1),
  })
  .strict();

export type ReceiptBudgetBuildFixture = z.infer<
  typeof ReceiptBudgetBuildFixtureSchema
>;
export type ReceiptBudgetBuildFixtureCase =
  ReceiptBudgetBuildFixture['cases'][number];
export type ReceiptBudgetBuildExpectedItem = z.infer<typeof expectedItemSchema>;

const FIXTURE_URL = new URL(
  '../../../test-data/ai-model-benchmarks/receipts-shopping/receipt-budget-build.v1.json',
  import.meta.url,
);

export async function loadReceiptBudgetBuildFixture(): Promise<ReceiptBudgetBuildFixture> {
  return ReceiptBudgetBuildFixtureSchema.parse(
    await Bun.file(FIXTURE_URL).json(),
  );
}
