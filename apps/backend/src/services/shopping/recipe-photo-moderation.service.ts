/**
 * Recipe photo moderation (recipe photos plan, slice P.4b).
 *
 * Two checks, in this order:
 *
 * 1. Vision SafeSearch, for adult, violent and racy imagery. Deterministic,
 *    cheap, and it runs FIRST so that content never reaches a language model.
 * 2. Gemini vision, for the two questions SafeSearch cannot answer: is this
 *    food, and is it otherwise appropriate for a recipe.
 *
 * NEITHER CHECK DRAWS THE USER'S AI BUDGET (locked decision 3). Moderation is a
 * platform cost and a Premium benefit: the subscriber has already paid, and
 * billing their allowance for a check the app imposes on them would read as a
 * penalty for uploading a photo. Two consequences shape this file:
 *
 * - The Gemini call goes through the BASE provider, not
 *   `createTrackedAIProvider`. The tracked provider calls `checkDollarBudget`
 *   unconditionally, so routing through it would gate uploads on the $5 monthly
 *   budget no matter how the usage row is labelled.
 * - Usage rows are written with ZERO in every token column and the real counts
 *   in `metadata`. `getUserMonthlyUsage` has no `billing_source` filter and
 *   feeds a 1,000,000-token monthly backstop, so recording real token counts
 *   here would let heavy photo uploading exhaust a user's general AI access.
 *   That is this decision's failure mode arriving by another route.
 *
 * FAILING CLOSED. The shared provider fails closed when the API errors, but
 * fails OPEN when the Vision client never initialised, returning `approved:
 * true` with every category UNKNOWN and no usage. That is tolerable for private
 * icons; it is not tolerable for photos that become public when a recipe is
 * published. This service treats an unavailable or inconclusive provider as a
 * rejection (locked decision 9).
 *
 * REJECTION COPY. The caller gets one generic message. The shared provider's own
 * copy names the categories that tripped and is icon-branded, and neither may
 * reach the user: telling someone precisely what a filter caught is a bypass
 * guide (locked decision 5).
 */

import { getDefaultProvider } from '../../lib/ai-providers';
import { getContentModerationProvider } from '../../lib/ai-providers/content-moderation.provider';
import { getAIModelForFeature } from '../../lib/config/ai-model-policy.config';
import { createAIUsageRepository } from '../../repositories/ai-usage.repository';
import { calculateKnownModelTokenCost } from '../../lib/config/ai-pricing.config';
import {
  buildRecipePhotoReviewMessages,
  isPhotoAcceptable,
  parseRecipePhotoReview,
  recipePhotoReviewSchema,
  RECIPE_PHOTO_REVIEW_MAX_OUTPUT_TOKENS,
  RECIPE_PHOTO_REVIEW_REASONING_LEVEL,
  RECIPE_PHOTO_REVIEW_TEMPERATURE,
} from './recipe-photo-review.core';
import { z } from 'zod';

/**
 * The single message the user ever sees for a refused photo. Deliberately says
 * nothing about which check refused it or why.
 */
export const RECIPE_PHOTO_REJECTED_MESSAGE =
  'We could not use that picture. Please try a different one.';

const RECIPE_PHOTO_REVIEW_SCHEMA = z.toJSONSchema(
  recipePhotoReviewSchema,
) as Record<string, unknown>;

/** Why a photo was refused. For LOGS ONLY; never returned to the caller. */
export type RecipePhotoRejectionCause =
  | 'safesearch_blocked'
  | 'moderation_unavailable'
  | 'not_food'
  | 'inappropriate'
  | 'review_failed';

export type RecipePhotoModerationResult =
  | { ok: true }
  | { ok: false; message: string; cause: RecipePhotoRejectionCause };

export interface ModerateRecipePhotoInput {
  imageBase64: string;
  recipeTitle: string;
  ingredientNames: string[];
  pgUserId: string;
  correlationId?: string;
}

/** Injected collaborators, so tests reach both branches without `mock.module`. */
export const recipePhotoModerationDeps = {
  getModerationProvider: getContentModerationProvider,
  getProvider: getDefaultProvider,
  getUsageRepository: createAIUsageRepository,
  now: Date.now,
};

function reject(cause: RecipePhotoRejectionCause): RecipePhotoModerationResult {
  return { ok: false, message: RECIPE_PHOTO_REJECTED_MESSAGE, cause };
}

export async function moderateRecipePhoto(
  input: ModerateRecipePhotoInput,
  deps = recipePhotoModerationDeps,
): Promise<RecipePhotoModerationResult> {
  const usageRepository = deps.getUsageRepository();

  // ---- 1. SafeSearch -------------------------------------------------------
  const safeSearch = await deps
    .getModerationProvider()
    .moderateImage(input.imageBase64);

  if (safeSearch.usage) {
    await usageRepository.recordUsage({
      userId: input.pgUserId,
      endpoint: 'recipes.photo.moderation.safesearch',
      model: 'vision-safesearch',
      usageType: 'vision',
      promptTokens: 0,
      completionTokens: 0,
      totalTokens: 0,
      responseTimeMs: safeSearch.usage.responseTimeMs,
      promptCostCents: 0,
      completionCostCents: 0,
      totalCostCents: safeSearch.usage.costCents,
      correlationId: input.correlationId,
      billingSource: 'free',
      metadata: {
        approved: safeSearch.approved,
        imageCount: safeSearch.usage.imageCount,
      },
    });
  }

  if (!safeSearch.approved) {
    // Only the verdict is consumed. `rejectionReason` and `rejectionDetails`
    // name the tripped categories and are icon-branded; neither may escape.
    return reject('safesearch_blocked');
  }

  // The provider returns approved-with-no-usage when its Vision client never
  // initialised, which means nothing was actually checked. Approving on that
  // basis would publish an unreviewed photo the moment the recipe is published.
  if (!safeSearch.usage) {
    return reject('moderation_unavailable');
  }

  // ---- 2. Gemini vision ----------------------------------------------------
  const model = getAIModelForFeature('recipe-photo-review');
  const messages = buildRecipePhotoReviewMessages(input.imageBase64, {
    recipeTitle: input.recipeTitle,
    ingredientNames: input.ingredientNames,
  });

  const startedAt = deps.now();
  let content: string;
  let promptTokens = 0;
  let completionTokens = 0;
  let totalTokens = 0;
  try {
    const response = await deps
      .getProvider()
      .getCompletion(messages, RECIPE_PHOTO_REVIEW_REASONING_LEVEL, {
        model,
        temperature: RECIPE_PHOTO_REVIEW_TEMPERATURE,
        maxOutputTokens: RECIPE_PHOTO_REVIEW_MAX_OUTPUT_TOKENS,
        responseSchema: RECIPE_PHOTO_REVIEW_SCHEMA,
      });
    content = response.content;
    promptTokens = response.tokens.prompt;
    // Thinking tokens bill at the output rate, so they belong in the cost
    // calculation. Leaving them out understates what the platform actually paid.
    completionTokens = response.tokens.completion + response.tokens.thinking;
    totalTokens = response.tokens.total;
  } catch {
    // The model was unreachable, so the photo is unreviewed. Fail closed.
    return reject('review_failed');
  }
  const responseTimeMs = deps.now() - startedAt;

  const cost = calculateKnownModelTokenCost(
    model,
    promptTokens,
    completionTokens,
  );

  // ZERO tokens in the columns, real counts in metadata. See the file header:
  // the token columns feed a monthly backstop that has no billing_source
  // filter, so recording them here would let uploads exhaust the user's
  // general AI access even though they never paid for these calls.
  await usageRepository.recordUsage({
    userId: input.pgUserId,
    endpoint: 'recipes.photo.moderation.review',
    model,
    usageType: 'vision',
    promptTokens: 0,
    completionTokens: 0,
    totalTokens: 0,
    responseTimeMs,
    promptCostCents: 0,
    completionCostCents: 0,
    totalCostCents: cost?.totalCostCents ?? 0,
    correlationId: input.correlationId,
    billingSource: 'free',
    metadata: {
      actualPromptTokens: promptTokens,
      actualCompletionTokens: completionTokens,
      actualTotalTokens: totalTokens,
    },
  });

  let review;
  try {
    review = parseRecipePhotoReview(content);
  } catch {
    // An unparseable verdict is not an approval.
    return reject('review_failed');
  }

  if (!isPhotoAcceptable(review)) {
    // `matchesRecipe` deliberately does not gate: soup on a bread recipe is a
    // mislabelled photo, not an abusive one.
    return reject(review.isFood ? 'inappropriate' : 'not_food');
  }

  return { ok: true };
}
