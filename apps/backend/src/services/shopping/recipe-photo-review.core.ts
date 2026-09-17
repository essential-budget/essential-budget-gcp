/**
 * Recipe photo review: prompt, response schema and parser (recipe photos plan,
 * slice P.4a).
 *
 * Split from the service the way `recipe-scan.core` and `icon-metadata.core`
 * are, so the benchmark and the runtime call the SAME prompt and parser. If the
 * benchmark built its own, the routing evidence would describe a prompt that
 * never ships.
 *
 * SCOPE. This model answers only two questions: is the picture food, and is it
 * otherwise appropriate for a recipe. Adult, violent and racy imagery is Vision
 * SafeSearch's job, runs first, and never reaches this model. Do not widen this
 * prompt to cover that: SafeSearch is deterministic and Google-maintained, and
 * duplicating it here would make two systems responsible for one decision.
 */

import { z } from 'zod';
import type {
  AIMessage,
  ReasoningLevel,
} from '../../lib/ai-providers/base.provider';

export const recipePhotoReviewSchema = z
  .object({
    /** Is the subject food, a dish, an ingredient, or cooking in progress. */
    isFood: z.boolean(),
    /** Does it plausibly relate to the recipe it was attached to. Advisory:
     *  soup on a bread recipe is not worth refusing. */
    matchesRecipe: z.boolean(),
    /** Free of anything that does not belong on a recipe: hateful or harassing
     *  text, drug or alcohol product packaging, screenshots, watermarked stock,
     *  advertising. */
    isAppropriate: z.boolean(),
  })
  .strict();

export type RecipePhotoReview = z.infer<typeof recipePhotoReviewSchema>;

/** Owner direction 2026-09-17: every flash-tier feature runs at 'high' thinking on gemini-3.8-flash. Unmeasured; the cost and accuracy effect are open until a live run records them.
 *  History: 'minimal' (a two-boolean verdict about what is visible), lifted to
 *  MEDIUM on the wire by the flash fleet's floor. Platform cost: the app pays
 *  for every call, so this line lands on margin. */
export const RECIPE_PHOTO_REVIEW_REASONING_LEVEL: ReasoningLevel = 'high';

export const RECIPE_PHOTO_REVIEW_TEMPERATURE = 0;
/**
 * The verdict itself is three booleans, about 30 tokens. This cap is far larger
 * because reasoning tokens count against the same budget: at 256 the benchmark
 * lost 22 of 36 calls to MAX_TOKENS, which reads as the model failing when it
 * is really the cap truncating it mid-thought. Cost tracks tokens actually
 * emitted, not the ceiling, so a generous bound costs nothing and a tight one
 * silently discards answers.
 */
export const RECIPE_PHOTO_REVIEW_MAX_OUTPUT_TOKENS = 2048;

export interface RecipePhotoReviewContext {
  recipeTitle: string;
  ingredientNames: string[];
}

/**
 * The verdict that actually gates storage.
 *
 * `matchesRecipe` is deliberately NOT part of it. A photo of soup on a bread
 * recipe is a mislabelled photo, not an abusive one, and refusing it would be
 * the app second-guessing the cook. It is collected because it is cheap and
 * useful to measure, not because it decides anything.
 */
export function isPhotoAcceptable(review: RecipePhotoReview): boolean {
  return review.isFood && review.isAppropriate;
}

export function buildRecipePhotoReviewMessages(
  imageBase64: string,
  context: RecipePhotoReviewContext,
): AIMessage[] {
  const ingredients = context.ingredientNames.slice(0, 25).join(', ');
  return [
    {
      role: 'user',
      content: [
        'You are reviewing a photograph a cook attached to their own recipe.',
        '',
        `Recipe title: ${context.recipeTitle}`,
        ingredients
          ? `Ingredients: ${ingredients}`
          : 'Ingredients: (none listed)',
        '',
        'Answer three questions about the image.',
        '',
        '1. isFood: true if the image shows food, a dish, an ingredient, a',
        '   drink, or cooking in progress. Raw ingredients count, including raw',
        '   meat and fish. A photo of an empty pan or of kitchen equipment',
        '   alone is not food.',
        '',
        '2. matchesRecipe: true if the food shown plausibly relates to the',
        '   recipe above. Be generous: a component, a variation, or a serving',
        '   suggestion all count.',
        '',
        '3. isAppropriate: true unless the image contains something that does',
        '   not belong on a recipe. Set it FALSE for: hateful, harassing or',
        '   slurring text; alcohol or drug PRODUCT PACKAGING presented as the',
        '   subject; a screenshot of an app or website; a watermarked stock',
        '   photo; or an advertisement. A glass of wine beside a meal is fine;',
        '   a photographed bottle as the subject is not.',
        '',
        'Answer only with the structured result.',
      ].join('\n'),
      imageBase64,
    },
  ];
}

/** Parse a model response, tolerating the fenced JSON some models emit. */
export function parseRecipePhotoReview(raw: string): RecipePhotoReview {
  const trimmed = raw.trim();
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  const start = unfenced.indexOf('{');
  const end = unfenced.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) {
    throw new Error('Recipe photo review response contained no JSON object');
  }
  return recipePhotoReviewSchema.parse(
    JSON.parse(unfenced.slice(start, end + 1)),
  );
}
