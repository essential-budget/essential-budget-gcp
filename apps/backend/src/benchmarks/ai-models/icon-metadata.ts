import type { AIProvider } from '../../lib/ai-providers/base.provider';
import {
  buildIconMetadataMessages,
  ICON_METADATA_MAX_OUTPUT_TOKENS,
  ICON_METADATA_PARSER_CONTRACT,
  ICON_METADATA_REASONING_LEVEL,
  ICON_METADATA_RESPONSE_SCHEMA,
  ICON_METADATA_TEMPERATURE,
  parseIconMetadataResponse,
  type ParsedIconMetadata,
} from '../../services/icon-metadata.core';
import {
  renderGeneratedIconFixture,
  type IconMetadataFixture,
  type IconMetadataFixtureCase,
} from './creative-fixture';
import { hashBenchmarkContract } from './hash';
import type { BenchmarkModelConfig } from './model-matrix';
import {
  createObjectiveMetric,
  normalizeFactKey,
  type ObjectiveMetricDefinition,
} from './objective-scoring';
import {
  runStructuredFinancialBenchmark,
  type StructuredFinancialBenchmarkResult,
  type StructuredFinancialContract,
  type StructuredFinancialScore,
} from './structured-financial-runner';

export interface IconMetadataBenchmarkOptions {
  provider: AIProvider;
  fixture: IconMetadataFixture;
  runId: string;
  repetitions?: number;
  models?: readonly BenchmarkModelConfig[];
  now?: () => number;
}

function iconMetricDefinitions(vision: boolean): ObjectiveMetricDefinition[] {
  const definitions: ObjectiveMetricDefinition[] = [
    'category_accuracy',
    'required_tag_recall',
    'forbidden_tag_precision',
    'description_keyword_coverage',
    'description_length',
    'no_color_mentions',
  ].map((metricId) => ({
    metricId,
    threshold: 1,
    critical: metricId === 'no_color_mentions',
    contributesToQuality: true,
  }));
  if (!vision) return definitions;
  return definitions.concat(
    ['visible_shape_fact_coverage', 'hallucinated_shape_avoidance'].map(
      (metricId) => ({
        metricId,
        threshold: 1,
        critical: false,
        contributesToQuality: true,
      }),
    ),
  );
}

function normalizedIncludes(haystack: string, needle: string): boolean {
  return normalizeFactKey(haystack).includes(normalizeFactKey(needle));
}

function keywordGroupCoverage(
  description: string,
  groups: readonly (readonly string[])[],
): number {
  if (groups.length === 0) return 1;
  const covered = groups.filter((group) =>
    group.some((keyword) => normalizedIncludes(description, keyword)),
  ).length;
  return covered / groups.length;
}

function requiredTagRecall(
  actualTags: readonly string[],
  requiredTags: readonly string[],
): number {
  const actual = new Set(actualTags.map(normalizeFactKey));
  const matched = requiredTags.filter((tag) =>
    actual.has(normalizeFactKey(tag)),
  ).length;
  return matched / requiredTags.length;
}

function forbiddenTagPrecision(
  actualTags: readonly string[],
  forbiddenTags: readonly string[],
): number {
  if (actualTags.length === 0) return 1;
  const forbidden = new Set(forbiddenTags.map(normalizeFactKey));
  const allowed = actualTags.filter(
    (tag) => !forbidden.has(normalizeFactKey(tag)),
  ).length;
  return allowed / actualTags.length;
}

function forbiddenTermAvoidance(
  description: string,
  forbiddenTerms: readonly string[],
): number {
  return forbiddenTerms.some((term) => normalizedIncludes(description, term))
    ? 0
    : 1;
}

function iconMetricValues(
  suggestion: ParsedIconMetadata,
  fixtureCase: IconMetadataFixtureCase,
): Record<string, number> {
  const expected = fixtureCase.expected;
  return {
    category_accuracy: suggestion.category === expected.category ? 1 : 0,
    required_tag_recall: requiredTagRecall(
      suggestion.tags,
      expected.required_tags,
    ),
    forbidden_tag_precision: forbiddenTagPrecision(
      suggestion.tags,
      expected.forbidden_tags,
    ),
    description_keyword_coverage: keywordGroupCoverage(
      suggestion.expandedDescription,
      expected.description_keyword_groups,
    ),
    description_length:
      suggestion.expandedDescription.length <=
      expected.maximum_description_characters
        ? 1
        : 0,
    no_color_mentions: forbiddenTermAvoidance(
      suggestion.expandedDescription,
      expected.forbidden_color_terms,
    ),
    visible_shape_fact_coverage: keywordGroupCoverage(
      suggestion.expandedDescription,
      expected.visible_shape_keyword_groups,
    ),
    hallucinated_shape_avoidance: forbiddenTermAvoidance(
      suggestion.expandedDescription,
      expected.forbidden_shape_terms,
    ),
  };
}

export function scoreIconMetadataContent(
  content: string,
  fixtureCase: IconMetadataFixtureCase,
): StructuredFinancialScore {
  const definitions = iconMetricDefinitions(
    fixtureCase.feature_id === 'icon-metadata-vision',
  );
  try {
    const parsed = parseIconMetadataResponse(
      content,
      fixtureCase.input.description,
    );
    const values = iconMetricValues(parsed.suggestion, fixtureCase);
    return {
      contractValid: parsed.contractValid,
      metrics: definitions.map((definition) =>
        createObjectiveMetric(definition, values[definition.metricId] ?? 0),
      ),
    };
  } catch {
    return {
      contractValid: false,
      metrics: definitions.map((definition) =>
        createObjectiveMetric(definition, 0),
      ),
    };
  }
}

export async function buildIconMetadataBenchmarkCase(
  fixture: IconMetadataFixture,
  fixtureCase: IconMetadataFixtureCase,
): Promise<StructuredFinancialContract> {
  const imageBase64 = fixtureCase.line_art
    ? (await renderGeneratedIconFixture(fixtureCase)).imageBase64
    : undefined;
  const messages = buildIconMetadataMessages(
    fixtureCase.input.name,
    fixtureCase.input.description,
    imageBase64,
  );
  return {
    suiteVersion: fixture.suite_version,
    datasetVersion: fixture.dataset_version,
    featureId: fixtureCase.feature_id,
    benchmarkId: fixtureCase.benchmark_id,
    caseId: fixtureCase.case_id,
    fixtureProvenance: fixtureCase.provenance.kind,
    reasoningLevel: ICON_METADATA_REASONING_LEVEL,
    messages,
    temperature: ICON_METADATA_TEMPERATURE,
    maxOutputTokens: ICON_METADATA_MAX_OUTPUT_TOKENS,
    providerResponseSchema: ICON_METADATA_RESPONSE_SCHEMA,
    promptHash: hashBenchmarkContract(messages),
    schemaHash: hashBenchmarkContract({
      maxOutputTokens: ICON_METADATA_MAX_OUTPUT_TOKENS,
      parserContract: ICON_METADATA_PARSER_CONTRACT,
      responseSchema: ICON_METADATA_RESPONSE_SCHEMA,
    }),
    metricDefinitions: iconMetricDefinitions(
      fixtureCase.feature_id === 'icon-metadata-vision',
    ),
    scoreContent: (content) => scoreIconMetadataContent(content, fixtureCase),
  };
}

export async function runIconMetadataBenchmark(
  options: IconMetadataBenchmarkOptions,
): Promise<StructuredFinancialBenchmarkResult> {
  const contracts = await Promise.all(
    options.fixture.cases.map((fixtureCase) =>
      buildIconMetadataBenchmarkCase(options.fixture, fixtureCase),
    ),
  );
  return runStructuredFinancialBenchmark({ ...options, contracts });
}
