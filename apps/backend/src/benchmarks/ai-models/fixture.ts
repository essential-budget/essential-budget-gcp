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

export function validateFixtureProvenance(value: unknown): void {
  FixtureProvenanceSchema.parse(value);
}
