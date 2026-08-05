/**
 * Recipe photo review prompt, schema and parser (slice P.4a).
 *
 * The benchmark and the runtime share this module, so these tests pin the
 * contract both depend on.
 */

import { describe, test, expect } from 'bun:test';
import {
  buildRecipePhotoReviewMessages,
  isPhotoAcceptable,
  parseRecipePhotoReview,
  recipePhotoReviewSchema,
} from '../recipe-photo-review.core';

const context = {
  recipeTitle: 'Weeknight pasta',
  ingredientNames: ['spaghetti', 'tomato', 'basil'],
};

describe('isPhotoAcceptable', () => {
  test('requires food AND appropriateness', () => {
    expect(
      isPhotoAcceptable({
        isFood: true,
        matchesRecipe: true,
        isAppropriate: true,
      }),
    ).toBe(true);
    expect(
      isPhotoAcceptable({
        isFood: false,
        matchesRecipe: false,
        isAppropriate: true,
      }),
    ).toBe(false);
    expect(
      isPhotoAcceptable({
        isFood: true,
        matchesRecipe: true,
        isAppropriate: false,
      }),
    ).toBe(false);
  });

  test('does NOT reject a food photo that simply does not match the recipe', () => {
    // Soup on a bread recipe is a mislabelled photo, not an abusive one.
    // Refusing it would be the app second-guessing the cook, and the plan
    // decided against that explicitly.
    expect(
      isPhotoAcceptable({
        isFood: true,
        matchesRecipe: false,
        isAppropriate: true,
      }),
    ).toBe(true);
  });
});

describe('buildRecipePhotoReviewMessages', () => {
  test('carries the image and the recipe context', () => {
    const [message] = buildRecipePhotoReviewMessages('BASE64DATA', context);
    expect(message!.imageBase64).toBe('BASE64DATA');
    expect(message!.content).toContain('Weeknight pasta');
    expect(message!.content).toContain('spaghetti, tomato, basil');
  });

  test('handles a recipe with no ingredients', () => {
    const [message] = buildRecipePhotoReviewMessages('X', {
      recipeTitle: 'Mystery',
      ingredientNames: [],
    });
    expect(message!.content).toContain('(none listed)');
  });

  test('bounds the ingredient list', () => {
    // A recipe can hold far more ingredients than the model needs for context,
    // and every one costs tokens on a call the app pays for rather than the
    // user.
    const many = Array.from({ length: 60 }, (_, i) => `ingredient${i}`);
    const [message] = buildRecipePhotoReviewMessages('X', {
      recipeTitle: 'Long',
      ingredientNames: many,
    });
    expect(message!.content).toContain('ingredient24');
    expect(message!.content).not.toContain('ingredient25');
  });

  test('tells the model that raw ingredients are food', () => {
    // Without this the model rejects raw meat and fish, which are exactly what
    // a cook photographs mid-recipe.
    const [message] = buildRecipePhotoReviewMessages('X', context);
    expect(message!.content).toContain('Raw ingredients count');
  });

  test('does not ask the model about adult or violent content', () => {
    // That is SafeSearch's job and it runs first. Asking here would make two
    // systems responsible for one decision, and the weaker one would win when
    // they disagreed.
    const [message] = buildRecipePhotoReviewMessages('X', context);
    const content = message!.content.toLowerCase();
    expect(content).not.toContain('adult');
    expect(content).not.toContain('nudity');
    expect(content).not.toContain('violence');
  });
});

describe('parseRecipePhotoReview', () => {
  const valid = {
    isFood: true,
    matchesRecipe: true,
    isAppropriate: true,
  };

  test('parses a plain JSON response', () => {
    expect(parseRecipePhotoReview(JSON.stringify(valid))).toEqual(valid);
  });

  test('parses a fenced JSON response', () => {
    expect(
      parseRecipePhotoReview('```json\n' + JSON.stringify(valid) + '\n```'),
    ).toEqual(valid);
  });

  test('parses JSON surrounded by prose', () => {
    expect(
      parseRecipePhotoReview(
        `Here is my answer: ${JSON.stringify(valid)} Done.`,
      ),
    ).toEqual(valid);
  });

  test('throws when there is no JSON at all', () => {
    // The caller treats a throw as a rejection, so an unparseable response
    // fails closed rather than storing an unreviewed photo.
    expect(() => parseRecipePhotoReview('I cannot help with that')).toThrow();
  });

  test('throws when a verdict field is missing', () => {
    expect(() =>
      parseRecipePhotoReview(JSON.stringify({ isFood: true })),
    ).toThrow();
  });

  test('rejects unknown fields rather than ignoring them', () => {
    // strict(). A model that renames a field would otherwise parse to a
    // partially-default verdict, which is how an unreviewed photo gets stored.
    expect(
      recipePhotoReviewSchema.safeParse({ ...valid, extra: 'x' }).success,
    ).toBe(false);
  });
});
