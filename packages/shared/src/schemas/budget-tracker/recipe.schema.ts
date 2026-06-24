import { z } from 'zod';
import {
  ItemSetEntrySchema,
  ItemPriceSchema,
  RecipeCostSchema,
} from './item-set.schema';

/**
 * Recipe schemas (shopping-list + recipes plan, sections 6.2, 9). A recipe is
 * an item set (the ingredients) plus title / instructions / servings. Recipes
 * are first-class, developed with lists and sharing the same backbone (D9).
 * Budget-scoped; sharing inherited from the budget (D1). Abbreviated keys match
 * the receipt schema.
 *
 * Prices are computed at read time in the holder's context (D8): "cost to make"
 * is an estimate (cooking units convert within-dimension and coarsen otherwise,
 * D13). SSE carries the stored header only.
 */

const isoDate = z.date().or(z.string().transform((val) => new Date(val)));

// --- Stored ingredient (the bare shared entry) ------------------------------

/**
 * A stored recipe ingredient: the shared entry plus server-assigned fields. No
 * check/assign state (that is list-only). `qty` is in COOKING terms (D13).
 */
export const RecipeIngredientSchema = ItemSetEntrySchema.extend({
  id: z.string(),
  recipeId: z.string(),
  bgt: z.string(), // budget_id (denormalized for RLS)
  taxonomyVer: z.number().int().default(1),
  sort: z.number().int().default(0),
  cre: isoDate,
});
export type RecipeIngredient = z.infer<typeof RecipeIngredientSchema>;

/** A stored ingredient with its computed price enrichment (read payload). */
export const EnrichedRecipeIngredientSchema =
  RecipeIngredientSchema.merge(ItemPriceSchema);
export type EnrichedRecipeIngredient = z.infer<
  typeof EnrichedRecipeIngredientSchema
>;

// --- Stored recipe header ---------------------------------------------------

export const RecipeSchema = z.object({
  id: z.string(),
  bgt: z.string(), // budget_id
  title: z.string(),
  instr: z.string().optional(), // instructions
  serv: z.number().int().optional(), // servings
  prep: z.number().int().optional(), // prep_minutes
  cook: z.number().int().optional(), // cook_minutes
  srcPub: z.string().optional(), // source_published_id (provenance)
  srcUrl: z.string().optional(), // source_url (provenance/attribution)
  by: z.string().optional(), // created_by_user_id
  arch: z.boolean().default(false), // archived
  sort: z.number().int().default(0),
  ingredientCount: z.number().int().default(0), // denormalized for rows / SSE
  cre: isoDate,
  upd: isoDate,
  ver: z.number().int().positive(),
});
export type Recipe = z.infer<typeof RecipeSchema>;

/** Full recipe detail: header + enriched ingredients + "cost to make" (read payload). */
export const RecipeDetailSchema = z.object({
  recipe: RecipeSchema,
  ingredients: z.array(EnrichedRecipeIngredientSchema),
  cost: RecipeCostSchema,
});
export type RecipeDetail = z.infer<typeof RecipeDetailSchema>;

/**
 * Summary carried by `recipe` SSE events (plan section 10): a complete,
 * version-stamped header, enough to render a recipe row without a fetch.
 * Ingredients never travel over SSE (prices are per-viewer, D8).
 */
export const RecipeSummarySchema = z.object({
  id: z.string(),
  bgt: z.string(),
  ver: z.number().int(),
  title: z.string(),
  serv: z.number().int().optional(),
  arch: z.boolean(),
  sort: z.number().int(),
  ingredientCount: z.number().int(),
});
export type RecipeSummary = z.infer<typeof RecipeSummarySchema>;

// --- Mutation inputs --------------------------------------------------------

export const CreateRecipeSchema = z.object({
  title: z.string().min(1).max(300),
  instr: z.string().max(20000).optional(),
  serv: z.number().int().positive().optional(),
  prep: z.number().int().nonnegative().optional(),
  cook: z.number().int().nonnegative().optional(),
  srcUrl: z.string().max(2000).optional(),
});
export type CreateRecipe = z.infer<typeof CreateRecipeSchema>;

export const UpdateRecipeSchema = z.object({
  title: z.string().min(1).max(300).optional(),
  instr: z.string().max(20000).nullable().optional(),
  serv: z.number().int().positive().nullable().optional(),
  prep: z.number().int().nonnegative().nullable().optional(),
  cook: z.number().int().nonnegative().nullable().optional(),
  arch: z.boolean().optional(),
  sort: z.number().int().optional(),
  ver: z.number().int().positive().optional(), // optimistic concurrency
});
export type UpdateRecipe = z.infer<typeof UpdateRecipeSchema>;

/** One ingredient as supplied to the replace-ingredients endpoint (no server fields). */
export const RecipeIngredientInputSchema = ItemSetEntrySchema.partial({
  qty: true,
});
export type RecipeIngredientInput = z.infer<typeof RecipeIngredientInputSchema>;

/** PUT replace-all-ingredients payload. */
export const ReplaceIngredientsSchema = z.object({
  ingredients: z.array(RecipeIngredientInputSchema).max(200),
});
export type ReplaceIngredients = z.infer<typeof ReplaceIngredientsSchema>;

/**
 * Recipe URL import (FREE; plan section 8.5, D10). The server fetches the page,
 * reads its embedded schema.org/Recipe JSON-LD, and parses the ingredient lines
 * deterministically (no AI). Only the URL is sent; the bound caps the value the
 * server will hand to an outbound fetch (the SSRF-guarded fetcher re-validates
 * scheme + host).
 */
export const ImportRecipeUrlSchema = z.object({
  url: z.string().url().max(2000),
});
export type ImportRecipeUrl = z.infer<typeof ImportRecipeUrlSchema>;

/**
 * Recipe scanning (PREMIUM, AI; plan section 8.5, D4/D5/D7). The ONE recipe
 * ingestion path that spends Gemini: a photo / screenshot / scanned PDF of a
 * recipe with no machine-readable data. The client downscales an image and
 * sends it base64 (or a small PDF), exactly like receipt upload; bounds match
 * `UploadReceiptSchema` (a ~2MB binary -> ~2.7MB base64, the upload cap). Either
 * an image or a PDF is required; a PDF is parsed natively as a document.
 *
 * Premium gating + the rate limit live on the route; the scan draws the unified
 * monthly AI budget under its own `recipe-scan` endpoint label (analytics only;
 * all metered AI shares the one dollar cap). This is the only premium piece of
 * the whole shopping-list/recipes feature; URL import (above) is free.
 */
export const ScanRecipeSchema = z
  .object({
    imageBase64: z.string().min(100).max(1_900_000).optional(),
    pdfBase64: z.string().min(100).max(1_800_000).optional(),
  })
  .refine((v) => v.imageBase64 != null || v.pdfBase64 != null, {
    message: 'Provide a recipe image or PDF to scan',
  });
export type ScanRecipe = z.infer<typeof ScanRecipeSchema>;

/**
 * Drag-and-drop / add-to-list payload: materialize one or more recipes into a
 * shopping list, each optionally scaled by servings, merged by canonical (plan
 * section 5 primitive 2). `scale` defaults to 1.
 */
export const AddRecipesToListSchema = z.object({
  recipes: z
    .array(
      z.object({
        recipeId: z.string(),
        scale: z.number().positive().default(1),
      }),
    )
    .min(1)
    .max(20),
});
export type AddRecipesToList = z.infer<typeof AddRecipesToListSchema>;
