/**
 * AI recipe SCANNING (shopping-list plan section 8.5, Phase 8, PREMIUM). Turns a
 * photo / screenshot / scanned PDF of a recipe (no machine-readable data) into a
 * `{ create, ingredients }` payload the route persists through the SAME path as
 * authoring / URL import. This is the ONLY premium piece of the feature (D4).
 *
 * Premium gating + the daily rate limit live on the route; this service draws
 * the unified monthly AI budget through the tracked provider (which enforces the
 * dollar + token caps, records usage under the `recipe-scan` endpoint label, and
 * publishes the SSE quota meter event). Gemini only, same-model (no retry /
 * escalation here - a malformed read surfaces a clear error and the user retries
 * or enters the recipe manually).
 *
 * D14 boundary: reuses ONLY the generic capture+parse pieces (the AIMessage
 * image/PDF attachment + the tracked provider). It does NOT touch the receipt
 * tail (no receipt row, fingerprint/phash dedup, scan-ledger, event auto-link,
 * or price-watch). The AI call is injected through `recipeScanDeps` (mirroring
 * `recipeImportDeps` / `RecipePricingDeps`) so the route is unit-testable
 * without a real Gemini call under bun's process-global `mock.module`.
 */

import { createTrackedAIProvider } from '../../lib/services/ai-provider-tracked.service';
import { stripBoundsForGemini } from '../receipt-parse.schema';
import { MONTHLY_AI_BUDGET_CENTS } from '../../lib/config/ai-pricing.config';
import { z } from 'zod';
import type { RepositoryOptions } from '../../repositories/base.repository';
import type {
  CreateRecipe,
  RecipeIngredientInput,
} from '@my-eb-app/shared/schemas/budget-tracker';
import {
  buildRecipeScanMessages,
  buildScannedRecipe,
  parseRecipeScanResult,
  recipeScanResultSchema,
  type RecipeScanSource,
} from './recipe-scan.core';

/** Usage label (analytics only; all metered AI draws the unified dollar budget). */
export const RECIPE_SCAN_AI_ENDPOINT = 'recipe-scan';

/** A scan reads a single page/photo carefully; a modest thinking budget helps. */
export const RECIPE_SCAN_THINKING_BUDGET = 4096;

/** The model's output shape, bounds stripped for Gemini structured output. */
const recipeScanJsonSchema = stripBoundsForGemini(
  z.toJSONSchema(recipeScanResultSchema),
) as Record<string, unknown>;

/**
 * One Gemini vision call -> raw model text. Injected so the route is testable
 * without the AI provider graph. Throws on a budget/token cap (an HTTPException
 * the tracked provider raises) which the route re-throws as a 429.
 */
export interface RecipeScanDeps {
  callModel: (args: {
    pgUserId: string;
    firebaseUid: string;
    source: RecipeScanSource;
    correlationId?: string;
    options?: RepositoryOptions;
  }) => Promise<string>;
}

async function callRecipeScanModel(args: {
  pgUserId: string;
  firebaseUid: string;
  source: RecipeScanSource;
  correlationId?: string;
  options?: RepositoryOptions;
}): Promise<string> {
  const { pgUserId, firebaseUid, source, correlationId, options } = args;
  const tracked = createTrackedAIProvider(options);
  const response = await tracked.getCompletion(
    pgUserId,
    RECIPE_SCAN_AI_ENDPOINT,
    buildRecipeScanMessages(source),
    // Owner direction 2026-08-18: every flash-tier feature runs at 'high' thinking on gemini-3.7-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
    'high',
    0.2, // deterministic extraction, not creativity
    correlationId,
    recipeScanJsonSchema,
    // Premium scans draw the shared monthly AI budget; publish the meter event.
    { firebaseUid, limitCents: MONTHLY_AI_BUDGET_CENTS },
    RECIPE_SCAN_THINKING_BUDGET,
  );
  return response.content;
}

export const recipeScanDeps: RecipeScanDeps = {
  callModel: callRecipeScanModel,
};

/** What the route gets back: either a persistable recipe, or a clean failure. */
export type ScanRecipeOutcome =
  | { ok: true; create: CreateRecipe; ingredients: RecipeIngredientInput[] }
  | { ok: false; code: 'no_recipe_found' | 'parse_failed'; message: string };

/**
 * Scan a recipe image / PDF into a persistable `{ create, ingredients }`. The
 * Gemini call draws the unified AI budget; the result is Zod-validated and
 * mapped exactly like the free URL import (D14). A no-usable-recipe read returns
 * a clean failure the route turns into a 422 (NOT a persisted empty shell, and
 * NOT a 500).
 */
export async function scanRecipe(opts: {
  pgUserId: string;
  budgetId: string;
  firebaseUid: string;
  source: RecipeScanSource;
  correlationId?: string;
  options?: RepositoryOptions;
}): Promise<ScanRecipeOutcome> {
  const { pgUserId, firebaseUid, source, correlationId, options } = opts;

  const content = await recipeScanDeps.callModel({
    pgUserId,
    firebaseUid,
    source,
    correlationId,
    options,
  });

  const parsed = parseRecipeScanResult(content);
  if (!parsed.ok) {
    if (parsed.error === 'no_recipe_found') {
      return {
        ok: false,
        code: 'no_recipe_found',
        message:
          "We couldn't read a recipe from that image. Try a clearer photo, or enter it manually.",
      };
    }
    return {
      ok: false,
      code: 'parse_failed',
      message: "We couldn't read a recipe from that image. Please try again.",
    };
  }

  const { create, ingredients } = buildScannedRecipe(parsed.result);
  return { ok: true, create, ingredients };
}
