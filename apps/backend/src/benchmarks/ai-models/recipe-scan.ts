import { z } from 'zod';
import type { AIProvider } from '../../lib/ai-providers/base.provider';
import { stripBoundsForGemini } from '../../services/receipt-parse.schema';
import {
  buildRecipeScanMessages,
  normalizeRecipeScanOutput,
  parseRecipeScanResult,
  recipeScanResultSchema,
  type RecipeScanResult,
} from '../../services/shopping/recipe-scan.core';
import { RECIPE_SCAN_THINKING_BUDGET } from '../../services/shopping/recipe-scan.service';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  calculatePrecisionRecall,
  createObjectiveMetric,
  normalizeFactKey,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  renderRecipeScanBenchmarkSource,
  type RecipeScanFixture,
  type RecipeScanFixtureCase,
} from './receipt-shopping-fixture';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

const RECIPE_SCAN_SCHEMA = stripBoundsForGemini(
  z.toJSONSchema(recipeScanResultSchema),
) as Record<string, unknown>;

export interface RecipeScanBenchmarkOptions {
  provider: AIProvider;
  fixture: RecipeScanFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

function recipeMetricDefinitions(
  recipePresent: boolean,
): ObjectiveMetricDefinition[] {
  const decision: ObjectiveMetricDefinition = {
    metricId: 'recipe_decision',
    threshold: 1,
    critical: true,
    contributesToQuality: true,
  };
  if (!recipePresent) return [decision];
  return [
    decision,
    'title_accuracy',
    'servings_accuracy',
    'prep_time_accuracy',
    'cook_time_accuracy',
    'ingredient_name_precision',
    'ingredient_name_recall',
    'ingredient_field_accuracy',
    'instruction_accuracy',
  ].map((definition) =>
    typeof definition === 'string'
      ? {
          metricId: definition,
          threshold: 1,
          critical: false,
          contributesToQuality: true,
        }
      : definition,
  );
}

function normalizeRecipeFact(value: string | null): string | null {
  return value === null ? null : normalizeFactKey(value);
}

function recipeIngredientFieldAccuracy(
  actual: RecipeScanResult,
  expected: RecipeScanResult,
): number {
  const actualByName = new Map(
    actual.ingredients.map((ingredient) => [
      normalizeRecipeFact(ingredient.name),
      ingredient,
    ]),
  );
  let correct = 0;
  let total = 0;
  for (const ingredient of expected.ingredients) {
    const found = actualByName.get(normalizeRecipeFact(ingredient.name));
    correct += found?.quantity === ingredient.quantity ? 1 : 0;
    correct +=
      normalizeRecipeFact(found?.unit ?? null) ===
      normalizeRecipeFact(ingredient.unit)
        ? 1
        : 0;
    total += 2;
  }
  return total === 0
    ? actual.ingredients.length === 0
      ? 1
      : 0
    : correct / total;
}

function recipeScanMetricValues(
  actual: RecipeScanResult,
  fixtureCase: RecipeScanFixtureCase,
): Record<string, number> {
  const expected = fixtureCase.expected.response;
  const ingredientNames = calculatePrecisionRecall(
    actual.ingredients.map((ingredient) =>
      normalizeFactKey(ingredient.name ?? ingredient.raw ?? ''),
    ),
    expected.ingredients.map((ingredient) =>
      normalizeFactKey(ingredient.name ?? ingredient.raw ?? ''),
    ),
  );
  return {
    recipe_decision: fixtureCase.expected.recipe_present ? 1 : 0,
    title_accuracy:
      normalizeRecipeFact(actual.title) === normalizeRecipeFact(expected.title)
        ? 1
        : 0,
    servings_accuracy: actual.servings === expected.servings ? 1 : 0,
    prep_time_accuracy: actual.prepMinutes === expected.prepMinutes ? 1 : 0,
    cook_time_accuracy: actual.cookMinutes === expected.cookMinutes ? 1 : 0,
    ingredient_name_precision: ingredientNames.precision,
    ingredient_name_recall: ingredientNames.recall,
    ingredient_field_accuracy: recipeIngredientFieldAccuracy(actual, expected),
    instruction_accuracy:
      normalizeRecipeFact(actual.instructions) ===
      normalizeRecipeFact(expected.instructions)
        ? 1
        : 0,
  };
}

export function scoreRecipeScanContent(
  content: string,
  fixtureCase: RecipeScanFixtureCase,
): StructuredFinancialScore {
  let raw: unknown;
  try {
    raw = JSON.parse(content);
  } catch {
    raw = null;
  }
  const contract = recipeScanResultSchema.safeParse(
    normalizeRecipeScanOutput(raw),
  );
  const parsed = parseRecipeScanResult(content);
  const actualRecipePresent = parsed.ok;
  const values =
    parsed.ok && fixtureCase.expected.recipe_present
      ? recipeScanMetricValues(parsed.result, fixtureCase)
      : {
          recipe_decision:
            actualRecipePresent === fixtureCase.expected.recipe_present ? 1 : 0,
        };
  return {
    contractValid: contract.success,
    metrics: recipeMetricDefinitions(fixtureCase.expected.recipe_present).map(
      (definition) =>
        createObjectiveMetric(
          definition,
          values[definition.metricId as keyof typeof values] ?? 0,
        ),
    ),
  };
}

export async function buildRecipeScanBenchmarkCase(
  fixture: RecipeScanFixture,
  fixtureCase: RecipeScanFixtureCase,
): Promise<StructuredFinancialContract> {
  const rendered = await renderRecipeScanBenchmarkSource(fixtureCase);
  const messages = buildRecipeScanMessages(rendered.source);
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixture.feature_id,
    benchmarkId: fixture.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixture.provenance.kind,
    reasoningLevel: 'medium',
    messages,
    temperature: 0.2,
    thinkingBudget: RECIPE_SCAN_THINKING_BUDGET,
    providerResponseSchema: RECIPE_SCAN_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract(RECIPE_SCAN_SCHEMA),
    metricDefinitions: recipeMetricDefinitions(
      fixtureCase.expected.recipe_present,
    ),
    scoreContent: (content) => scoreRecipeScanContent(content, fixtureCase),
  };
}

export async function runRecipeScanBenchmark(
  options: RecipeScanBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const contracts = await Promise.all(
    options.fixture.cases.map((fixtureCase) =>
      buildRecipeScanBenchmarkCase(options.fixture, fixtureCase),
    ),
  );
  return runStructuredFinancialBenchmark({ ...options, contracts });
}
