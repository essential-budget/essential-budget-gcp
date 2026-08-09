/**
 * Reviewed production routing derived from the accepted public benchmark.
 *
 * The digest locks this policy to the exact sanitized evidence artifact. Model
 * IDs are stable, never moving aliases. Transaction matching is intentionally
 * absent because it remains deterministic and never calls an AI provider.
 */

export const AI_FEATURE_IDS = [
  'budget-create',
  'budget-analyze',
  'receipt-parse',
  'product-flow-map',
  'recipe-scan',
  'theme-colors',
  'icon-metadata-text',
  'icon-metadata-vision',
  'recipe-photo-review',
  'receipt-budget-build',
] as const;

export type AIFeatureId = (typeof AI_FEATURE_IDS)[number];

export const STABLE_GEMINI_MODEL_IDS = [
  'gemini-3.5-flash',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  // Benchmark candidate (owner request 2026-08-05): Google's current Pro
  // tier. ID verified against ai.google.dev/gemini-api/docs/models.
  'gemini-3.1-pro-preview',
] as const;

export type StableGeminiModelId = (typeof STABLE_GEMINI_MODEL_IDS)[number];

export const ACCEPTED_AI_BENCHMARK_DIGEST =
  'cc52648cf993c383280261777f79406e787de881467a43d40ed7a61943587695';

interface FeatureModelSelection {
  model: StableGeminiModelId;
  baselineFallback: boolean;
}

/**
 * Deliberate owner overrides of the benchmark selector.
 *
 * The selector is the default authority and every other route is exactly its
 * output. An override is recorded here, rather than by loosening thresholds
 * until the selector produces the wanted answer, so the evidence keeps saying
 * what it actually measured and the disagreement stays visible in review.
 *
 * Each entry names the model, what the selector chose instead, and why.
 */
export const AI_MODEL_POLICY_OVERRIDES = {
  'budget-create': {
    model: 'gemini-3.1-pro-preview',
    selectorChose: 'gemini-3.5-flash',
    reason:
      'Owner direction 2026-08-05 after production D-038: gemini-3.5-flash ' +
      'collapsed multi-file uploads into one account in 3 of 5 real attempts. ' +
      'Filtered run ai-models-20260805-budget-create (digest a976747a61e4f6f5, ' +
      '3 models x 3 cases x 3 reps, incl. the new multi-file-family case) ' +
      'reproduced the collapse on both flash tiers (critical transfer_integrity ' +
      'failures) while 3.1-pro-preview scored 1.00 on every metric and sample; ' +
      'its selector chose 3.1-pro-preview. Recorded as an override because ' +
      'adding the pro model to the matrix means the accepted 3-model artifact ' +
      'cannot be spliced; supersede this with a full 4-model acceptance run.',
  },
  'budget-analyze': {
    model: 'gemini-3.1-pro-preview',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-08-05, same session as the budget-create override: ' +
      'budget-analyze is the only other feature whose model reads uploaded bank ' +
      'transaction files, and the owner wants pro-tier reasoning on both ' +
      'file-ingestion surfaces. No pro-tier benchmark evidence exists yet for ' +
      'this feature (the accepted artifact predates the model); supersede this ' +
      'with a full 4-model acceptance run.',
  },
  // A feature registered AHEAD of its first acceptance run: the selector has
  // produced no selection for it yet, recorded as the sentinel 'unbenchmarked'.
  'receipt-budget-build': {
    model: 'gemini-3.1-pro-preview',
    selectorChose: 'unbenchmarked',
    reason:
      'Owner decision E1 (receipt sync v2 plan, 2026-08-08): the rebuilt Sync ' +
      'engine ALWAYS uses pro-tier AI to place residue spending into the ' +
      "user's chart of categories - structure-writing placement across a " +
      'whole budget, the same workload class as the two file-ingestion ' +
      'surfaces above. The accepted artifact predates the feature, so the ' +
      'selector has no selection for it; the workload, fixtures, and ' +
      'selection-policy thresholds are registered so the next full ' +
      'acceptance run measures it. Supersede this with that run.',
  },
} as const satisfies Record<
  string,
  { model: StableGeminiModelId; selectorChose: string; reason: string }
>;

export const AI_MODEL_POLICY = {
  artifactDigest: ACCEPTED_AI_BENCHMARK_DIGEST,
  featureModels: {
    // Overridden to the pro tier (see AI_MODEL_POLICY_OVERRIDES): both are
    // the file-upload transaction-ingestion surfaces, and flash-tier models
    // collapsed multi-file uploads in production (D-038).
    'budget-create': {
      model: 'gemini-3.1-pro-preview',
      baselineFallback: false,
    },
    'budget-analyze': {
      model: 'gemini-3.1-pro-preview',
      baselineFallback: false,
    },
    'receipt-parse': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    'product-flow-map': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    'recipe-scan': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    'theme-colors': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    'icon-metadata-text': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    'icon-metadata-vision': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    // Recipe photo moderation. Judges food relevance and appropriateness only;
    // adult, violent and racy imagery is Vision SafeSearch's job and never
    // reaches this model. Platform cost, so it never draws a user's AI budget.
    'recipe-photo-review': {
      model: 'gemini-3.5-flash-lite',
      baselineFallback: false,
    },
    // Sync engine build/sync placement (E1). Pre-acceptance registration via
    // AI_MODEL_POLICY_OVERRIDES: the accepted artifact predates the feature.
    'receipt-budget-build': {
      model: 'gemini-3.1-pro-preview',
      baselineFallback: false,
    },
  } satisfies Record<AIFeatureId, FeatureModelSelection>,
} as const;

/** Existing usage labels mapped to their stable benchmark feature IDs. */
export const TRACKED_AI_ENDPOINT_FEATURES = {
  'budget-create': 'budget-create',
  'budget-analyze': 'budget-analyze',
  'receipt-parse': 'receipt-parse',
  'product-mapping-suggest': 'product-flow-map',
  'recipe-scan': 'recipe-scan',
  'theme-colors': 'theme-colors',
  // The Sync engine's build/sync call (S4 job). Tracked, not direct-provider:
  // the pro call draws the user's AI credits (plan D7/D8).
  'receipt-budget-build': 'receipt-budget-build',
} as const satisfies Record<string, AIFeatureId>;

export const DIRECT_PROVIDER_AI_FEATURE_IDS = [
  'icon-metadata-text',
  'icon-metadata-vision',
  // Moderation is a platform cost, not the user's spend, so it must not go
  // through the tracked provider: that gates on the $5 monthly budget
  // unconditionally, which would make an upload fail for a user who had simply
  // used their allowance elsewhere.
  'recipe-photo-review',
] as const satisfies readonly AIFeatureId[];

export function getAIModelForFeature(
  featureId: AIFeatureId,
): StableGeminiModelId {
  return AI_MODEL_POLICY.featureModels[featureId].model;
}

export function resolveTrackedAIEndpointFeature(
  endpoint: string,
): AIFeatureId | undefined {
  return TRACKED_AI_ENDPOINT_FEATURES[
    endpoint as keyof typeof TRACKED_AI_ENDPOINT_FEATURES
  ];
}

export function resolveTrackedAIEndpointModel(
  endpoint: string,
): StableGeminiModelId | undefined {
  const featureId = resolveTrackedAIEndpointFeature(endpoint);
  return featureId === undefined ? undefined : getAIModelForFeature(featureId);
}
