import { z } from 'zod';

export const FixtureProvenanceSchema = z
  .object({
    kind: z.enum(['synthetic', 'generated', 'public_attributed']),
    public_safe: z.literal(true),
    description: z.string().min(1),
    attribution_url: z.string().url().optional(),
  })
  .strict()
  .superRefine((value, context) => {
    if (value.kind === 'public_attributed' && !value.attribution_url) {
      context.addIssue({
        code: 'custom',
        path: ['attribution_url'],
        message: 'Public fixtures require an attribution URL',
      });
    }
  });

export const ReceiptProductClarifyFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('receipt-product-clarify'),
    benchmark_id: z.literal('canonical-product-exact-match'),
    case_id: z.string().min(1),
    provenance: FixtureProvenanceSchema,
    input: z
      .object({
        products: z
          .array(
            z.object({ id: z.string().min(1), nm: z.string().min(1) }).strict(),
          )
          .min(1),
      })
      .strict(),
    expected: z
      .object({
        matches: z
          .array(
            z
              .object({
                id: z.string().min(1),
                canonical: z.string().nullable(),
              })
              .strict(),
          )
          .min(1),
        invariants: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict();

export type ReceiptProductClarifyFixture = z.infer<
  typeof ReceiptProductClarifyFixtureSchema
>;

const CORE_FIXTURE_URL = new URL(
  '../../../test-data/ai-model-benchmarks/core/receipt-product-clarify.v1.json',
  import.meta.url,
);

export async function loadReceiptProductClarifyFixture(): Promise<ReceiptProductClarifyFixture> {
  const raw: unknown = await Bun.file(CORE_FIXTURE_URL).json();
  return ReceiptProductClarifyFixtureSchema.parse(raw);
}

export function validateFixtureProvenance(value: unknown): void {
  FixtureProvenanceSchema.parse(value);
}
