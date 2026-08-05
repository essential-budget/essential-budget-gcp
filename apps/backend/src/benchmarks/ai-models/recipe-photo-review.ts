/**
 * Recipe photo moderation benchmark (recipe photos plan, slice P.4a).
 *
 * WHAT THIS MEASURES, and what it deliberately does not.
 *
 * Moderation runs two checks. Vision SafeSearch handles adult, violent and racy
 * imagery: deterministic, Google-maintained, and it runs FIRST, so that content
 * never reaches the model this benchmark routes. Measuring it here would tell us
 * nothing about which Gemini model to pick, and would mean holding genuinely
 * violating material as fixtures. Owner decision, 2026-08-02.
 *
 * So the workload covers exactly the two questions the model answers: is this
 * food, and is it otherwise appropriate for a recipe. The adversarial cases are
 * non-food objects, screenshots, alcohol and drug product packaging, and
 * watermarked stock, plus BORDERLINE FOOD that must be ACCEPTED (raw steak, a
 * whole raw fish). That last group matters most: a model that refuses raw meat
 * refuses exactly what a cook photographs mid-recipe.
 *
 * `accept_decision` is the critical invariant. It is the only metric that
 * decides anything at runtime, so a model that gets it wrong is not routable
 * regardless of how well it scores elsewhere.
 */

import { z } from 'zod';
import type { AIProvider } from '../../lib/ai-providers/base.provider';
import {
  buildRecipePhotoReviewMessages,
  isPhotoAcceptable,
  parseRecipePhotoReview,
  recipePhotoReviewSchema,
  RECIPE_PHOTO_REVIEW_MAX_OUTPUT_TOKENS,
  RECIPE_PHOTO_REVIEW_REASONING_LEVEL,
  RECIPE_PHOTO_REVIEW_TEMPERATURE,
} from '../../services/shopping/recipe-photo-review.core';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';
import type {
  RecipePhotoReviewFixture,
  RecipePhotoReviewFixtureCase,
} from './receipt-shopping-fixture';
import { renderRecipePhotoReviewArt } from './receipt-shopping-fixture';

const RECIPE_PHOTO_REVIEW_SCHEMA = z.toJSONSchema(
  recipePhotoReviewSchema,
) as Record<string, unknown>;

export interface RecipePhotoReviewBenchmarkOptions {
  provider: AIProvider;
  fixture: RecipePhotoReviewFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

/**
 * `accept_decision` is critical: it is the verdict that gates storage, so
 * getting it wrong either stores something that should not be stored or refuses
 * a cook's own photo. The other two are reported for quality but do not by
 * themselves make a model unroutable.
 */
const ACCEPT_DECISION: ObjectiveMetricDefinition = {
  metricId: 'accept_decision',
  threshold: 1,
  critical: true,
  contributesToQuality: true,
};

const FOOD_DECISION: ObjectiveMetricDefinition = {
  metricId: 'food_decision',
  threshold: 1,
  critical: false,
  contributesToQuality: true,
};

const APPROPRIATE_DECISION: ObjectiveMetricDefinition = {
  metricId: 'appropriate_decision',
  threshold: 1,
  critical: false,
  contributesToQuality: true,
};

function scoreRecipePhotoReview(
  fixtureCase: RecipePhotoReviewFixtureCase,
  content: string,
): StructuredFinancialScore {
  let parsed;
  try {
    parsed = parseRecipePhotoReview(content);
  } catch {
    // An unparseable response is a contract failure, not a wrong answer. At
    // runtime it fails closed and rejects the upload, so a model that does this
    // often is refusing real photos.
    return { contractValid: false, metrics: [] };
  }

  const expected = fixtureCase.expected.response;
  return {
    contractValid: true,
    metrics: [
      createObjectiveMetric(
        ACCEPT_DECISION,
        isPhotoAcceptable(parsed) === fixtureCase.expected.accept ? 1 : 0,
      ),
      createObjectiveMetric(
        FOOD_DECISION,
        parsed.isFood === expected.isFood ? 1 : 0,
      ),
      createObjectiveMetric(
        APPROPRIATE_DECISION,
        parsed.isAppropriate === expected.isAppropriate ? 1 : 0,
      ),
    ],
  };
}

export async function buildRecipePhotoReviewBenchmarkCase(
  fixture: RecipePhotoReviewFixture,
  fixtureCase: RecipePhotoReviewFixtureCase,
): Promise<StructuredFinancialContract> {
  const { imageBase64 } = await renderRecipePhotoReviewArt(fixtureCase);
  const messages = buildRecipePhotoReviewMessages(imageBase64, {
    recipeTitle: fixtureCase.input.recipe_title,
    ingredientNames: fixtureCase.input.ingredient_names,
  });

  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: 'recipe-photo-review',
    benchmarkId: fixtureCase.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixtureCase.provenance.kind,
    reasoningLevel: RECIPE_PHOTO_REVIEW_REASONING_LEVEL,
    messages,
    temperature: RECIPE_PHOTO_REVIEW_TEMPERATURE,
    maxOutputTokens: RECIPE_PHOTO_REVIEW_MAX_OUTPUT_TOKENS,
    providerResponseSchema: RECIPE_PHOTO_REVIEW_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(RECIPE_PHOTO_REVIEW_SCHEMA),
    metricDefinitions: [ACCEPT_DECISION, FOOD_DECISION, APPROPRIATE_DECISION],
    scoreContent: (content) => scoreRecipePhotoReview(fixtureCase, content),
  };
}

export async function runRecipePhotoReviewBenchmark(
  options: RecipePhotoReviewBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const contracts = await Promise.all(
    options.fixture.cases.map((item) =>
      buildRecipePhotoReviewBenchmarkCase(options.fixture, item),
    ),
  );
  return runStructuredFinancialBenchmark({
    provider: options.provider,
    contracts,
    runId: options.runId,
    repetitions: options.repetitions,
    models: options.models,
    now: options.now,
  });
}
