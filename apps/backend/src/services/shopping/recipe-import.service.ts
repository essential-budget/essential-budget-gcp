/**
 * Deterministic recipe import from a page's embedded schema.org/Recipe JSON-LD
 * (shopping-list + recipes plan, section 8.5, D10). This is the FREE ingestion
 * path: no AI. It is split into three PURE, DB-free, network-free steps so the
 * whole parse is unit-tested against HTML fixtures:
 *
 *   1. extractRecipeJsonLd(html) -> the raw schema.org Recipe object (or null)
 *   2. normalizeJsonLdRecipe(raw) -> a flat { title, ingredientLines, ... }
 *   3. parseIngredientLine(line) -> a structured { qty?, unit?, nm } entry
 *
 * `buildImportedRecipe` glues them into the `{ create, ingredients }` the route
 * persists via the existing RecipeRepository (which canonicalizes + stamps the
 * taxonomy version exactly like every other producer, D14). The outbound fetch
 * lives in recipe-url-fetch.service (SSRF-guarded); nothing here touches the
 * network, the DB, or Gemini.
 *
 * Legal guardrail (plan section 8.5, US): a bare ingredient list and the basic
 * steps are uncopyrightable facts/procedures and safe to import + republish; the
 * creative headnote/story and photographs are protected. So we keep ONLY the
 * functional recipe (title + ingredients + steps) and deliberately DROP the
 * schema.org `description` (the headnote) and `image`. `source_url` is stored
 * for provenance.
 */

import type {
  CreateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';

/** A flat, source-agnostic recipe pulled out of JSON-LD before line parsing. */
export interface NormalizedJsonLdRecipe {
  title: string;
  ingredientLines: string[];
  instructions?: string;
  servings?: number;
  prepMinutes?: number;
  cookMinutes?: number;
}

/** The persistable shape: a create payload + the parsed ingredient entries. */
export interface ImportedRecipe {
  create: CreateRecipe;
  ingredients: RecipeIngredientInput[];
}

// --- 1. JSON-LD extraction --------------------------------------------------

const LD_JSON_BLOCK =
  /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;

/**
 * Pull every `<script type="application/ld+json">` block out of an HTML string
 * and return the first object that is (or contains) a schema.org Recipe. Handles
 * the documented JSON-LD shape variance (plan section 8.5): a single object, a
 * top-level array, or an `@graph` wrapper; `@type` may be a string or an array.
 * A malformed block is skipped (one bad block must not sink the whole page).
 */
export function extractRecipeJsonLd(
  html: string,
): Record<string, unknown> | null {
  for (const match of html.matchAll(LD_JSON_BLOCK)) {
    const raw = match[1]?.trim();
    if (!raw) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue; // skip a malformed block, keep scanning
    }
    const recipe = findRecipeNode(parsed);
    if (recipe) return recipe;
  }
  return null;
}

/** Whether a JSON-LD node's `@type` is (or includes) "Recipe". */
function isRecipeType(node: Record<string, unknown>): boolean {
  const t = node['@type'];
  if (typeof t === 'string') return t.toLowerCase() === 'recipe';
  if (Array.isArray(t)) {
    return t.some((x) => typeof x === 'string' && x.toLowerCase() === 'recipe');
  }
  return false;
}

/** Depth-first search for the first Recipe node within arbitrary JSON-LD. */
function findRecipeNode(value: unknown): Record<string, unknown> | null {
  if (Array.isArray(value)) {
    for (const v of value) {
      const found = findRecipeNode(v);
      if (found) return found;
    }
    return null;
  }
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    if (isRecipeType(node)) return node;
    // Descend into an @graph wrapper (and any other nested arrays/objects).
    const graph = node['@graph'];
    if (graph) {
      const found = findRecipeNode(graph);
      if (found) return found;
    }
  }
  return null;
}

// --- 2. Normalize a raw Recipe node -----------------------------------------

/**
 * Flatten a raw schema.org Recipe object into a source-agnostic shape, absorbing
 * the field variance (plan section 8.5): `recipeInstructions` may be a string, a
 * HowToStep[], or nested HowToSection[]; `recipeYield` may be text or a number;
 * `prepTime`/`cookTime` are ISO-8601 durations. Returns null when there is no
 * title or no ingredients (not a usable recipe). The descriptive headnote
 * (`description`) and images are intentionally NOT read (legal guardrail).
 */
export function normalizeJsonLdRecipe(
  node: Record<string, unknown>,
): NormalizedJsonLdRecipe | null {
  const title = cleanText(asString(node['name']));
  const ingredientLines = asStringArray(node['recipeIngredient'])
    .map((l) => cleanText(l))
    .filter((l) => l.length > 0);
  if (!title || ingredientLines.length === 0) return null;

  const instructions = normalizeInstructions(node['recipeInstructions']);
  const servings = parseYield(node['recipeYield']);
  const prepMinutes = parseIsoDurationMinutes(asString(node['prepTime']));
  const cookMinutes = parseIsoDurationMinutes(asString(node['cookTime']));

  return {
    title,
    ingredientLines,
    ...(instructions && { instructions }),
    ...(servings != null && { servings }),
    ...(prepMinutes != null && { prepMinutes }),
    ...(cookMinutes != null && { cookMinutes }),
  };
}

/** Flatten recipeInstructions (string | HowToStep[] | HowToSection[]) to text. */
function normalizeInstructions(value: unknown): string | undefined {
  const steps = collectSteps(value);
  if (steps.length === 0) {
    const s = cleanText(asString(value));
    return s || undefined;
  }
  return steps.join('\n');
}

/** Walk HowToStep / HowToSection trees into an ordered list of step texts. */
function collectSteps(value: unknown): string[] {
  if (typeof value === 'string') {
    const s = cleanText(value);
    return s ? [s] : [];
  }
  if (Array.isArray(value)) {
    return value.flatMap((v) => collectSteps(v));
  }
  if (value && typeof value === 'object') {
    const node = value as Record<string, unknown>;
    // A HowToSection nests its steps under itemListElement.
    if (node['itemListElement']) return collectSteps(node['itemListElement']);
    // A HowToStep / HowToDirection carries its text in `text` (or `name`).
    const text = cleanText(asString(node['text']) || asString(node['name']));
    return text ? [text] : [];
  }
  return [];
}

/** recipeYield -> a positive integer serving count, or undefined. */
function parseYield(value: unknown): number | undefined {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
    return Math.round(value);
  }
  // Take the first integer in a text yield ("4 servings", "Serves 6").
  const text = Array.isArray(value) ? asString(value[0]) : asString(value);
  const m = text.match(/\d+/);
  if (!m) return undefined;
  const n = parseInt(m[0], 10);
  return n > 0 ? n : undefined;
}

/** ISO-8601 duration (e.g. "PT1H30M") -> whole minutes, or undefined. */
export function parseIsoDurationMinutes(value: string): number | undefined {
  const m = value.match(
    /^P(?:\d+Y)?(?:\d+M)?(?:\d+W)?(?:\d+D)?T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?$/,
  );
  if (!m) return undefined;
  const hours = m[1] ? parseInt(m[1], 10) : 0;
  const mins = m[2] ? parseInt(m[2], 10) : 0;
  const total = hours * 60 + mins;
  return total > 0 ? total : undefined;
}

// --- 3. Ingredient-line parsing ---------------------------------------------

/** Unicode fraction glyphs -> their decimal value. */
const VULGAR_FRACTIONS: Record<string, number> = {
  '¼': 0.25, // ¼
  '½': 0.5, // ½
  '¾': 0.75, // ¾
  '⅓': 1 / 3, // ⅓
  '⅔': 2 / 3, // ⅔
  '⅛': 0.125, // ⅛
  '⅜': 0.375, // ⅜
  '⅝': 0.625, // ⅝
  '⅞': 0.875, // ⅞
};

/**
 * Known measurement units, each mapped to the canonical unit string the pricing
 * engine's conversion table understands (services/shopping/unit-conversion).
 * Anything not here is treated as part of the ingredient name (so "2 eggs" has
 * no unit, and "1 clove garlic" keeps "clove garlic" as the name).
 */
const UNIT_ALIASES: Record<string, string> = {
  // volume
  tsp: 'tsp',
  teaspoon: 'tsp',
  teaspoons: 'tsp',
  tbsp: 'tbsp',
  tbsps: 'tbsp',
  tablespoon: 'tbsp',
  tablespoons: 'tbsp',
  cup: 'cup',
  cups: 'cup',
  c: 'cup',
  'fl oz': 'floz',
  floz: 'floz',
  'fluid ounce': 'floz',
  'fluid ounces': 'floz',
  pt: 'pint',
  pint: 'pint',
  pints: 'pint',
  qt: 'qt',
  quart: 'qt',
  quarts: 'qt',
  gal: 'gal',
  gallon: 'gal',
  gallons: 'gal',
  ml: 'ml',
  milliliter: 'ml',
  milliliters: 'ml',
  millilitre: 'ml',
  millilitres: 'ml',
  l: 'l',
  liter: 'l',
  liters: 'l',
  litre: 'l',
  litres: 'l',
  // weight
  oz: 'oz',
  ounce: 'oz',
  ounces: 'oz',
  lb: 'lb',
  lbs: 'lb',
  pound: 'lb',
  pounds: 'lb',
  g: 'g',
  gram: 'g',
  grams: 'g',
  kg: 'kg',
  kilogram: 'kg',
  kilograms: 'kg',
};

export interface ParsedIngredientLine {
  qty?: number;
  unit?: string;
  nm: string;
}

/**
 * Parse one free-text ingredient line into `{ qty?, unit?, nm }` deterministically
 * (plan section 8.5; no AI). Handles a leading quantity (integer, decimal,
 * "1 1/2", a bare "1/2", or a unicode fraction), an optional known unit, and a
 * trailing parenthetical note (stripped). The remaining text is the name, which
 * the repository then runs through the SAME canonicalizer as every other
 * producer (D14) - free text that does not map exactly stays unkeyed, so it is
 * shown but unpriced (the honest behavior, plan section 7.1). Never throws; an
 * unrecognizable line falls back to `{ nm: <cleaned line> }`.
 */
export function parseIngredientLine(line: string): ParsedIngredientLine {
  let rest = cleanText(line);
  if (!rest) return { nm: '' };

  // Drop a leading list marker ("- ", "* ").
  rest = rest.replace(/^[-*•]\s*/, '');
  // Strip trailing parenthetical notes ("(about 2 sticks)", "(optional)").
  rest = rest.replace(/\s*\([^)]*\)\s*/g, ' ').trim();

  const { qty, remainder: afterQty } = takeLeadingQuantity(rest);
  let working = afterQty;

  let unit: string | undefined;
  if (qty != null) {
    const taken = takeLeadingUnit(working);
    if (taken) {
      unit = taken.unit;
      working = taken.remainder;
    }
  }

  // Trim a leading "of" ("2 cups of flour" -> "flour").
  working = working.replace(/^of\s+/i, '').trim();
  const nm = working || rest;

  return {
    ...(qty != null && { qty }),
    ...(unit && { unit }),
    nm,
  };
}

/** Pull a leading quantity off the line; returns the value + the rest. */
function takeLeadingQuantity(text: string): {
  qty?: number;
  remainder: string;
} {
  // Leading unicode fraction, optionally after a whole number ("1½").
  const vulgar = text.match(
    new RegExp(`^(\\d+)?\\s*([${Object.keys(VULGAR_FRACTIONS).join('')}])`),
  );
  if (vulgar) {
    const whole = vulgar[1] ? parseInt(vulgar[1], 10) : 0;
    const frac = VULGAR_FRACTIONS[vulgar[2]] ?? 0;
    return {
      qty: round3(whole + frac),
      remainder: text.slice(vulgar[0].length).trim(),
    };
  }

  // "1 1/2" (mixed number) or "1/2" (bare fraction).
  const mixed = text.match(/^(\d+)\s+(\d+)\s*\/\s*(\d+)/);
  if (mixed) {
    const value =
      parseInt(mixed[1], 10) + parseInt(mixed[2], 10) / parseInt(mixed[3], 10);
    return {
      qty: round3(value),
      remainder: text.slice(mixed[0].length).trim(),
    };
  }
  const frac = text.match(/^(\d+)\s*\/\s*(\d+)/);
  if (frac) {
    const denom = parseInt(frac[2], 10);
    const value =
      denom === 0 ? parseInt(frac[1], 10) : parseInt(frac[1], 10) / denom;
    return { qty: round3(value), remainder: text.slice(frac[0].length).trim() };
  }

  // A decimal or integer, optionally a range ("2-3", "2 to 3") -> take the low end.
  const num = text.match(/^(\d+(?:\.\d+)?)(?:\s*(?:-|–|to)\s*\d+(?:\.\d+)?)?/);
  if (num) {
    return {
      qty: round3(parseFloat(num[1])),
      remainder: text.slice(num[0].length).trim(),
    };
  }

  return { remainder: text };
}

/** Pull a leading known unit off the line; returns the canonical unit + rest. */
function takeLeadingUnit(
  text: string,
): { unit: string; remainder: string } | null {
  // Try a two-word unit first ("fluid ounces", "fl oz"), then one word.
  const words = text.split(/\s+/);
  for (const span of [2, 1]) {
    if (words.length < span) continue;
    const candidate = words
      .slice(0, span)
      .join(' ')
      .toLowerCase()
      .replace(/\.$/, '');
    const canonical = UNIT_ALIASES[candidate];
    if (canonical) {
      return { unit: canonical, remainder: words.slice(span).join(' ').trim() };
    }
  }
  return null;
}

// --- 4. Glue ----------------------------------------------------------------

/**
 * Turn a normalized JSON-LD recipe into the persistable `{ create, ingredients }`
 * (FREE import path). Caps title/instructions to the schema bounds and the
 * ingredient list to the replace-ingredients max (200). Stores `source_url` for
 * provenance; carries ONLY functional content (legal guardrail above).
 */
export function buildImportedRecipe(
  recipe: NormalizedJsonLdRecipe,
  sourceUrl: string,
): ImportedRecipe {
  const ingredients: RecipeIngredientInput[] = recipe.ingredientLines
    .slice(0, 200)
    .map((line) => {
      const parsed = parseIngredientLine(line);
      return {
        nm: parsed.nm.slice(0, 300) || line.slice(0, 300),
        raw: line.slice(0, 500),
        ...(parsed.qty != null && { qty: parsed.qty }),
        ...(parsed.unit && { unit: parsed.unit }),
      };
    });

  return {
    create: {
      title: recipe.title.slice(0, 300),
      ...(recipe.instructions && {
        instr: recipe.instructions.slice(0, 20000),
      }),
      ...(recipe.servings != null && { serv: recipe.servings }),
      ...(recipe.prepMinutes != null && { prep: recipe.prepMinutes }),
      ...(recipe.cookMinutes != null && { cook: recipe.cookMinutes }),
      srcUrl: sourceUrl.slice(0, 2000),
    },
    ingredients,
  };
}

// --- 5. Hand-authored lines -------------------------------------------------

/**
 * Parse the ingredient lines a user TYPED into the recipe editor, so authoring
 * produces the same structured entries as URL import and the AI scan (D14: one
 * parser for every producer).
 *
 * Without this the editor's line arrives as `{ nm: "2 cups flour" }`, which the
 * repository stores whole as the ingredient's name at quantity 1. The name then
 * matches no product, so the ingredient can never price, and even if it did
 * there would be no amount to take a portion of. Parsing the line recovers both:
 * `nm` becomes "flour", which the canonicalizer can clamp to the taxonomy, and
 * `qty`/`unit` become 2 cups, which is what lets the pricing engine charge two
 * cups' worth of what a cup costs rather than the whole package.
 *
 * The line the user typed is preserved in `raw`, so the editor round-trips it
 * back verbatim and nobody's wording is rewritten under them.
 *
 * An entry that ALREADY carries a quantity or a unit is passed through
 * untouched: only a bare line needs parsing, and a caller that has already done
 * the work must never be second-guessed.
 */
export function parseAuthoredIngredients(
  inputs: RecipeIngredientInput[],
): RecipeIngredientInput[] {
  return inputs.map((input) => {
    if (input.qty != null || input.unit) return input;
    const parsed = parseIngredientLine(input.nm);
    // A line that is nothing but an amount ("2 cups") leaves no name behind;
    // keep the original text rather than storing an empty ingredient.
    if (!parsed.nm) return input;
    return {
      ...input,
      nm: parsed.nm.slice(0, 300),
      raw: input.raw ?? input.nm.slice(0, 500),
      ...(parsed.qty != null && { qty: parsed.qty }),
      ...(parsed.unit && { unit: parsed.unit }),
    };
  });
}

// --- small helpers ----------------------------------------------------------

function asString(value: unknown): string {
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return String(value);
  // schema.org often nests text as { '@value': '...' }.
  if (value && typeof value === 'object') {
    const v = (value as Record<string, unknown>)['@value'];
    if (typeof v === 'string') return v;
  }
  return '';
}

function asStringArray(value: unknown): string[] {
  if (Array.isArray(value))
    return value.map((v) => asString(v)).filter(Boolean);
  const s = asString(value);
  return s ? [s] : [];
}

/** Collapse whitespace and decode the few HTML entities a JSON-LD text may carry. */
function cleanText(value: string): string {
  return value
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}
