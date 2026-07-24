/**
 * Pure logic for AI recipe SCANNING (shopping-list plan section 8.5, Phase 8,
 * PREMIUM): build the vision prompt, define the model's output contract, and
 * map a validated parse into the persistable `{ create, ingredients }` shape.
 *
 * Dependency-light (type-only AI import + the shared recipe schemas + zod) so it
 * unit-tests WITHOUT the AI provider or the DB graph: the service does the
 * Gemini call + the RLS-gated persist and hands the raw model text here.
 *
 * This is the EXTRACTED capture+parse core (D14): it reuses the AIMessage
 * image/PDF attachment shape and produces the SAME `{ create, ingredients }`
 * that the free URL-import path (`buildImportedRecipe`) produces, so a scanned
 * recipe is canonicalized + taxonomy-stamped identically downstream. It does
 * NOT touch the receipt-specific tail (no receipt row, dedup, scan-ledger, or
 * price-watch). Legal guardrail (plan section 8.5): only the FUNCTIONAL recipe
 * (title + ingredients + steps) is captured; the model is told not to invent a
 * descriptive headnote/story.
 */

import { z } from 'zod';
import type { AIMessage } from '../../lib/ai-providers';
import type {
  CreateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';

/**
 * The model's output contract for a scanned recipe. Validated with Zod after the
 * Gemini structured-output call regardless of the response_schema, mirroring the
 * receipt parse contract. Free text in / structured out; pricing happens later
 * (per-viewer, D8) once the ingredients are canonicalized on persist.
 */
export const recipeScanResultSchema = z.object({
  title: z.string().max(300).nullable(),
  instructions: z.string().max(20000).nullable(),
  servings: z.number().int().positive().max(100).nullable(),
  prepMinutes: z.number().int().nonnegative().max(100000).nullable(),
  cookMinutes: z.number().int().nonnegative().max(100000).nullable(),
  ingredients: z
    .array(
      z.object({
        // The line EXACTLY as printed (for provenance / fuzzy fallback).
        raw: z.string().max(500).nullable(),
        // A readable ingredient name (the canonical key derives from this on persist).
        name: z.string().max(300).nullable(),
        // Cooking-term quantity + unit (D13); null when the source omits them.
        quantity: z.number().nonnegative().max(100000).nullable(),
        unit: z.string().max(40).nullable(),
      }),
    )
    .max(200),
  confidence: z.number().min(0).max(1),
});
export type RecipeScanResult = z.infer<typeof recipeScanResultSchema>;

/**
 * Repair recoverable model slips before validation. The wire schema sent to
 * Gemini is structure-only, so numeric bounds exist only in the Zod layer, and
 * the model occasionally reports confidence above 1 (1.99 observed twice on
 * the same PDF fixture in the model benchmark, 2026-07-24). An out-of-range
 * confidence clamps into [0, 1] rather than rejecting an otherwise perfect
 * scan; every other field stays strict.
 */
export function normalizeRecipeScanOutput(value: unknown): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return value;
  }
  const record = value as Record<string, unknown>;
  const confidence = record['confidence'];
  if (typeof confidence === 'number' && Number.isFinite(confidence)) {
    record['confidence'] = Math.min(1, Math.max(0, confidence));
  }
  return value;
}

/** Where the scan bytes come from: a downscaled image, or a PDF parsed natively. */
export type RecipeScanSource =
  | { kind: 'image'; imageBase64: string }
  | { kind: 'pdf'; pdfBase64: string };

/**
 * Build the system + user messages for the vision call. The system prompt is
 * recipe-specific (NOT the receipt prompt, D14); the user message carries the
 * image or PDF on the AIMessage attachment fields the base provider understands.
 */
export function buildRecipeScanMessages(source: RecipeScanSource): AIMessage[] {
  const system = [
    'You extract a cooking recipe from an image (a photo, a screenshot, a scanned page) or a PDF document.',
    'Return ONLY the JSON object described by the schema. Rules:',
    '- title: the recipe name as written; null if there is none.',
    '- ingredients: one entry per ingredient line. raw = the line EXACTLY as printed; name = a readable ingredient name (no quantity/unit in name). quantity = the numeric amount in COOKING terms (e.g. 2 for "2 cups"), null if none is printed. unit = the cooking unit as written ("cup", "tbsp", "g"), null if none.',
    '- instructions: the numbered/ordered preparation steps, joined into readable text. Capture only the functional steps.',
    '- servings: the yield as a positive integer ("Serves 4" -> 4), null if absent.',
    '- prepMinutes / cookMinutes: prep and cook time in whole minutes if printed, else null.',
    '- confidence: your overall 0..1 read quality.',
    '- Copy only the FUNCTIONAL recipe (the ingredient list and the steps). Do NOT copy or invent a descriptive headnote, story, or commentary, and do not describe any photo.',
    '- If the image is not a recipe at all, return an empty ingredients array, null title, and a low confidence.',
  ].join('\n');

  if (source.kind === 'pdf') {
    return [
      { role: 'system', content: system },
      {
        role: 'user',
        content: 'Extract the recipe from the attached PDF document.',
        fileBase64: source.pdfBase64,
        fileMimeType: 'application/pdf',
      },
    ];
  }
  return [
    { role: 'system', content: system },
    {
      role: 'user',
      content: 'Extract the recipe from this image.',
      imageBase64: source.imageBase64,
      imageMimeType: 'image/jpeg',
    },
  ];
}

/**
 * Validate the raw model text against the output contract. Returns the parsed
 * result, or an error string when the JSON is malformed / fails validation /
 * carries no usable recipe (no title AND no ingredients) - the route turns that
 * into a clear "couldn't read a recipe" message rather than persisting an empty
 * shell.
 */
export function parseRecipeScanResult(
  content: string,
): { ok: true; result: RecipeScanResult } | { ok: false; error: string } {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return { ok: false, error: 'Model output was not valid JSON' };
  }
  const parsed = recipeScanResultSchema.safeParse(
    normalizeRecipeScanOutput(json),
  );
  if (!parsed.success) {
    return {
      ok: false,
      error: `Scan output failed validation: ${parsed.error.issues[0]?.message ?? 'invalid shape'}`,
    };
  }
  const usableIngredients = parsed.data.ingredients.filter(
    (i) => (i.name ?? '').trim().length > 0 || (i.raw ?? '').trim().length > 0,
  );
  if (!parsed.data.title && usableIngredients.length === 0) {
    return { ok: false, error: 'no_recipe_found' };
  }
  return {
    ok: true,
    result: { ...parsed.data, ingredients: usableIngredients },
  };
}

/**
 * Map a validated scan result into the persistable `{ create, ingredients }`,
 * mirroring `buildImportedRecipe` (the free URL path) so a scanned and an
 * imported recipe persist through the SAME create + replace-ingredients path
 * and are canonicalized identically (D14). Caps every field to the schema
 * bounds. Carries only functional content (legal guardrail). No `source_url`
 * (the source was an upload, not a page).
 */
export function buildScannedRecipe(result: RecipeScanResult): {
  create: CreateRecipe;
  ingredients: RecipeIngredientInput[];
} {
  const ingredients: RecipeIngredientInput[] = result.ingredients
    .slice(0, 200)
    .map((line) => {
      const name = (line.name ?? line.raw ?? '').trim().slice(0, 300);
      return {
        nm: name,
        ...(line.raw && { raw: line.raw.slice(0, 500) }),
        ...(line.quantity != null && { qty: line.quantity }),
        ...(line.unit && { unit: line.unit.slice(0, 40) }),
      };
    })
    .filter((i) => i.nm.length > 0);

  const title = (result.title ?? '').trim().slice(0, 300) || 'Scanned recipe';
  return {
    create: {
      title,
      ...(result.instructions && {
        instr: result.instructions.slice(0, 20000),
      }),
      ...(result.servings != null && { serv: result.servings }),
      ...(result.prepMinutes != null && { prep: result.prepMinutes }),
      ...(result.cookMinutes != null && { cook: result.cookMinutes }),
    },
    ingredients,
  };
}
