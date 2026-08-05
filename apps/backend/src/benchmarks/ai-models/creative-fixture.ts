import { PIXEL_PINS_ENFORCED } from './hash';
import { createHash } from 'node:crypto';
import sharp from 'sharp';
import { z } from 'zod';
import { ThemeDataSchema } from '@my-eb-app/shared/schemas/budget-tracker';
import { FixtureProvenanceSchema } from './fixture';

const sha256Schema = z.string().regex(/^[a-f0-9]{64}$/);
const caseIdSchema = z.string().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
const themePathSchema = z.string().regex(/^(colors|grid)\.[A-Za-z]+$/);

const colorFamilyConstraintSchema = z
  .object({
    variant: z.enum(['light', 'dark']),
    path: themePathSchema,
    minimum_hue: z.number().min(0).max(360),
    maximum_hue: z.number().min(0).max(360),
    minimum_saturation: z.number().min(0).max(100).default(0),
    maximum_saturation: z.number().min(0).max(100).default(100),
  })
  .strict();

const wcagPairSchema = z
  .object({
    variant: z.enum(['light', 'dark']),
    foreground: themePathSchema,
    background: themePathSchema,
    minimum_ratio: z.number().min(1).max(21),
  })
  .strict();

export const ThemeColorsFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    feature_id: z.literal('theme-colors'),
    benchmark_id: z.literal('production-theme-objective-constraints'),
    provenance: FixtureProvenanceSchema.refine(
      (value) => value.kind === 'synthetic',
      'Theme fixtures must be synthetic',
    ),
    schema_hash: sha256Schema,
    cases: z
      .array(
        z
          .object({
            case_id: caseIdSchema,
            prompt_hash: sha256Schema,
            input: z
              .object({
                description: z.string().min(1),
                preset: z.string().min(1).optional(),
              })
              .strict(),
            expected: z
              .object({
                response: ThemeDataSchema,
                wcag_pairs: z.array(wcagPairSchema).min(1),
                minimum_palette_distance: z.number().positive(),
                color_family_constraints: z
                  .array(colorFamilyConstraintSchema)
                  .min(1),
                font_rules: z
                  .object({
                    // Faces the theme must not fall back to. Empty for a
                    // modern or minimal theme, where a generic face is the
                    // correct answer rather than a lazy one.
                    forbidden: z.array(z.string().min(1)),
                  })
                  .strict(),
                invariants: z.array(z.string().min(1)).min(1),
              })
              .strict(),
          })
          .strict(),
      )
      .min(1),
  })
  .strict();

const lineArtSchema = z
  .object({
    generator: z.literal('sharp-svg-png-v1'),
    svg: z.string().min(1),
    svg_sha256: sha256Schema,
    png_sha256: sha256Schema,
  })
  .strict();

const iconMetadataCaseSchema = z
  .object({
    case_id: caseIdSchema,
    feature_id: z.enum(['icon-metadata-text', 'icon-metadata-vision']),
    benchmark_id: z.enum([
      'text-category-tag-description-facts',
      'vision-visible-shape-facts',
    ]),
    provenance: FixtureProvenanceSchema,
    prompt_hash: sha256Schema,
    input: z
      .object({
        name: z.string().min(1),
        description: z.string().min(1),
      })
      .strict(),
    line_art: lineArtSchema.optional(),
    expected: z
      .object({
        response: z
          .object({
            category: z.string().min(1),
            tags: z.array(z.string()),
            expandedDescription: z.string().min(1),
          })
          .strict(),
        category: z.string().min(1),
        required_tags: z.array(z.string().min(1)).min(1),
        forbidden_tags: z.array(z.string().min(1)),
        description_keyword_groups: z
          .array(z.array(z.string().min(1)).min(1))
          .min(1),
        visible_shape_keyword_groups: z.array(
          z.array(z.string().min(1)).min(1),
        ),
        forbidden_shape_terms: z.array(z.string().min(1)),
        forbidden_color_terms: z.array(z.string().min(1)).min(1),
        maximum_description_characters: z.number().int().positive(),
        invariants: z.array(z.string().min(1)).min(1),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, context) => {
    const vision = value.feature_id === 'icon-metadata-vision';
    if (vision !== Boolean(value.line_art)) {
      context.addIssue({
        code: 'custom',
        path: ['line_art'],
        message: 'Only vision fixtures require generated line art',
      });
    }
    const expectedBenchmark = vision
      ? 'vision-visible-shape-facts'
      : 'text-category-tag-description-facts';
    if (value.benchmark_id !== expectedBenchmark) {
      context.addIssue({
        code: 'custom',
        path: ['benchmark_id'],
        message: 'Benchmark ID must match the icon feature mode',
      });
    }
    const expectedProvenance = vision ? 'generated' : 'synthetic';
    if (value.provenance.kind !== expectedProvenance) {
      context.addIssue({
        code: 'custom',
        path: ['provenance'],
        message: 'Icon fixture provenance must match its source mode',
      });
    }
  });

export const IconMetadataFixtureSchema = z
  .object({
    suite_version: z.string().min(1),
    dataset_version: z.string().min(1),
    expected_version: z.string().min(1),
    schema_hash: sha256Schema,
    cases: z.array(iconMetadataCaseSchema).min(2),
  })
  .strict();

export type ThemeColorsFixture = z.infer<typeof ThemeColorsFixtureSchema>;
export type ThemeColorsFixtureCase = ThemeColorsFixture['cases'][number];
export type IconMetadataFixture = z.infer<typeof IconMetadataFixtureSchema>;
export type IconMetadataFixtureCase = IconMetadataFixture['cases'][number];

const FIXTURE_ROOT = new URL(
  '../../../test-data/ai-model-benchmarks/creative/',
  import.meta.url,
);

function sha256(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

export async function renderGeneratedIconFixture(
  fixtureCase: IconMetadataFixtureCase,
): Promise<{ imageBase64: string; imageSha256: string }> {
  if (!fixtureCase.line_art) throw new Error('Icon fixture has no line art');
  const svgHash = sha256(fixtureCase.line_art.svg);
  if (svgHash !== fixtureCase.line_art.svg_sha256) {
    throw new Error(`Icon SVG provenance drifted for ${fixtureCase.case_id}`);
  }
  const png = await sharp(Buffer.from(fixtureCase.line_art.svg))
    .png({ compressionLevel: 9, palette: false })
    .toBuffer();
  const imageSha256 = sha256(png);
  if (PIXEL_PINS_ENFORCED && imageSha256 !== fixtureCase.line_art.png_sha256) {
    throw new Error(`Generated icon pixels drifted for ${fixtureCase.case_id}`);
  }
  return { imageBase64: png.toString('base64'), imageSha256 };
}

export async function loadCreativeBenchmarkFixtures(): Promise<{
  themes: ThemeColorsFixture;
  icons: IconMetadataFixture;
}> {
  const [themeRaw, iconRaw]: [unknown, unknown] = await Promise.all([
    Bun.file(new URL('theme-colors.v1.json', FIXTURE_ROOT)).json(),
    Bun.file(new URL('icon-metadata.v1.json', FIXTURE_ROOT)).json(),
  ]);
  const themes = ThemeColorsFixtureSchema.parse(themeRaw);
  const icons = IconMetadataFixtureSchema.parse(iconRaw);
  await Promise.all(
    icons.cases
      .filter((fixtureCase) => fixtureCase.line_art)
      .map(renderGeneratedIconFixture),
  );
  return { themes, icons };
}
