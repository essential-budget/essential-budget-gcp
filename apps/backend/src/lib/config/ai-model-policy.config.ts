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
  'receipt-front-of-package',
] as const;

export type AIFeatureId = (typeof AI_FEATURE_IDS)[number];

export const STABLE_GEMINI_MODEL_IDS = [
  'gemini-3.5-flash',
  // The fleet's flash model 2026-08-10 to 2026-08-18. Kept because the
  // accepted artifact's runs carry it (the artifact schema is this enum) and
  // it is still a stable ID; it is no longer in the run matrix.
  'gemini-3.6-flash',
  // Fleet flash model 2026-08-18 to 2026-09-17. Kept for historical
  // ai_usage rows and because the accepted artifact schema is this enum.
  'gemini-3.7-flash',
  // The fleet's flash model since 2026-09-17 (owner direction). ID verified
  // against ai.google.dev/gemini-api/docs/models on 2026-09-17: stable, same
  // list price as gemini-3.7-flash, thinking_level low/medium/high (no
  // minimal, see gemini.provider.ts).
  'gemini-3.8-flash',
  'gemini-3.5-flash-lite',
  // Benchmark candidate (owner request 2026-08-05): Google's current Pro
  // tier. ID verified against ai.google.dev/gemini-api/docs/models. Routed
  // the file-ingestion and Sync surfaces 2026-08-05 to 2026-08-18; no
  // production route since, kept in the matrix as the comparison point.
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
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash',
    reason:
      'Owner direction 2026-09-17: moved from gemini-3.7-flash to ' +
      'gemini-3.8-flash at high thinking (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: moved from gemini-3.1-pro-preview to ' +
      "gemini-3.7-flash at high thinking, on the owner's reading of " +
      "Google's published benchmarks that 3.7 Flash outperforms 3.1 Pro. " +
      'NOT measured on this workload in our suite: the only in-house ' +
      'pro-vs-flash evidence is the 2026-08-05 run below, where the FLASH ' +
      'tiers of that day (3.5 and 3.6) failed multi-account cases that ' +
      'pro-preview passed 9/9; whether 3.7 closes that gap is exactly what ' +
      'the next acceptance run must show, and a D-038-class collapse in ' +
      'production is the signal to revisit. History: ' +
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
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: moved from gemini-3.7-flash to ' +
      'gemini-3.8-flash at high thinking (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: moved from gemini-3.1-pro-preview to ' +
      "gemini-3.7-flash at high thinking, on the owner's reading of " +
      "Google's published benchmarks that 3.7 Flash outperforms 3.1 Pro. " +
      'NOT measured on this workload in our suite: the only in-house ' +
      'pro-vs-flash evidence is the 2026-08-05 run below, where the FLASH ' +
      'tiers of that day (3.5 and 3.6) failed multi-account cases that ' +
      'pro-preview passed 9/9; whether 3.7 closes that gap is exactly what ' +
      'the next acceptance run must show, and a D-038-class collapse in ' +
      'production is the signal to revisit. History: ' +
      'Owner direction 2026-08-05, same session as the budget-create override: ' +
      'budget-analyze is the only other feature whose model reads uploaded bank ' +
      'transaction files, and the owner wants pro-tier reasoning on both ' +
      'file-ingestion surfaces. No pro-tier benchmark evidence exists yet for ' +
      'this feature (the accepted artifact predates the model); supersede this ' +
      'with a full 4-model acceptance run.',
  },
  'receipt-parse': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10 (receipt scan accuracy plan; D8 froze routing ' +
      'for that run and the owner lifted it on this evidence). Measured on the ' +
      'grocery identity fixture, same prompt and same fixture for both models: ' +
      "the selector's choice missed a printed product code in 3 of 8 live runs " +
      'and a shopping category in 3 of 8, so no floor above 0.90 was both ' +
      'meaningful and reliably green; gemini-3.6-flash returned 13/13 codes, ' +
      '6/6 categories and 8/8 quantities in all 9 runs, leaving only the ' +
      'product name variable on either model (6-8 of 8 on both). Costs about ' +
      '3x per scan, 1.31c to 3.89c on measured token counts, which the owner ' +
      'accepted because product identity is what the shopping-list and recipe ' +
      'features are built on. NOTE the accepted artifact predates the S1-S6 ' +
      'prompt rewrite, so its receipt-parse evidence is pre-S1 and the ' +
      'selection this overrides was made on a prompt production no longer ' +
      'sends; supersede this with a full acceptance run on the shipped prompt.',
  },
  // The remaining six flash-tier features, moved with receipt-parse by the
  // same owner direction (2026-08-10) to standardise the fleet on one flash
  // model, moved again with it to gemini-3.7-flash on 2026-08-18, and again
  // to gemini-3.8-flash on 2026-09-17. Their
  // reasons deliberately do NOT borrow receipt-parse's evidence:
  // that measurement is one fixture on one feature, and nothing here was
  // measured. Each says so, so a reader cannot mistake a fleet decision for a
  // per-feature result.
  'product-flow-map': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for product mapping specifically; the accepted artifact still ' +
      'says the selector chose flash-lite for it, and this override does not ' +
      'claim otherwise. Costs roughly 3x per call. Supersede with a full ' +
      'acceptance run, which is the only thing that can confirm or refute it.',
  },
  'recipe-scan': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for recipe scanning specifically. It is the closest workload ' +
      'to receipt-parse in the fleet (structured extraction from a photo of ' +
      'printed text), so the receipt result is suggestive here, but suggestive ' +
      'is not measured. Costs roughly 3x per call. Supersede with a full ' +
      'acceptance run.',
  },
  'theme-colors': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for theme colour generation, and it is the least similar ' +
      'workload to the one that was measured (open-ended generation, not ' +
      'extraction), so the receipt result says nothing about it either way. ' +
      'Costs roughly 3x per call. Supersede with a full acceptance run.',
  },
  'icon-metadata-text': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for icon metadata. This is a bulk back-office workload, so it ' +
      'is the entry where a 3x unit cost multiplies hardest against volume. ' +
      'Supersede with a full acceptance run.',
  },
  'icon-metadata-vision': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for icon metadata vision. Same bulk back-office cost profile ' +
      'as its text sibling, with image prompts on top. Supersede with a full ' +
      'acceptance run.',
  },
  'recipe-photo-review': {
    model: 'gemini-3.8-flash',
    selectorChose: 'gemini-3.5-flash-lite',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-10: standardise every flash-tier feature on ' +
      'gemini-3.6-flash alongside receipt-parse. NO benchmark evidence was ' +
      'measured for recipe photo moderation. Unlike every other entry here ' +
      'this one is PLATFORM cost and never draws a user AI budget, so its 3x ' +
      'lands directly on margin rather than on a user allowance. Supersede ' +
      'with a full acceptance run.',
  },
  // A feature registered AHEAD of its first acceptance run: the selector has
  // produced no selection for it yet, recorded as the sentinel 'unbenchmarked'.
  'receipt-budget-build': {
    model: 'gemini-3.8-flash',
    selectorChose: 'unbenchmarked',
    reason:
      'Owner direction 2026-09-17: moved from gemini-3.7-flash to ' +
      'gemini-3.8-flash at high thinking (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: moved from gemini-3.1-pro-preview to ' +
      "gemini-3.7-flash at high thinking, on the owner's reading of " +
      "Google's published benchmarks that 3.7 Flash outperforms 3.1 Pro. " +
      'NOT measured on this workload in our suite: the only in-house ' +
      'pro-vs-flash evidence is the 2026-08-05 run below, where the FLASH ' +
      'tiers of that day (3.5 and 3.6) failed multi-account cases that ' +
      'pro-preview passed 9/9; whether 3.7 closes that gap is exactly what ' +
      'the next acceptance run must show, and a D-038-class collapse in ' +
      'production is the signal to revisit. History: ' +
      'Owner decision E1 (receipt sync v2 plan, 2026-08-08): the rebuilt Sync ' +
      'engine ALWAYS uses pro-tier AI to place residue spending into the ' +
      "user's chart of categories - structure-writing placement across a " +
      'whole budget, the same workload class as the two file-ingestion ' +
      'surfaces above. The accepted artifact predates the feature, so the ' +
      'selector has no selection for it; the workload, fixtures, and ' +
      'selection-policy thresholds are registered so the next full ' +
      'acceptance run measures it. Supersede this with that run.',
  },
  // The second pre-acceptance registration, and the one that is deliberately
  // NOT a routing decision: it joins the flash tier every other flash feature
  // already sits on rather than moving anything.
  'receipt-front-of-package': {
    model: 'gemini-3.8-flash',
    selectorChose: 'unbenchmarked',
    reason:
      'Owner direction 2026-09-17: the flash fleet moved from ' +
      'gemini-3.7-flash to gemini-3.8-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.8-flash yet; the history below ' +
      'is the 3.7 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner direction 2026-08-18: the flash fleet moved from ' +
      'gemini-3.6-flash to gemini-3.7-flash (stable ID, same list price). ' +
      'NOTHING has been measured on gemini-3.7-flash yet; the history below ' +
      'is the 3.6 decision and does not transfer automatically. Supersede ' +
      'with a full acceptance run on the shipped prompts. History: ' +
      'Owner decision 2026-08-13 (barcode identity milestone, slice C.1): the ' +
      'front-of-package read is a NEW feature, and the milestone non-goal ' +
      '"no routing change" says every flash-tier feature stays on ' +
      'gemini-3.6-flash - so it is registered ON that tier and no existing ' +
      "feature's model moves. The accepted artifact predates the feature, so " +
      'the selector has no selection for it and none is claimed here. The ' +
      'workload is the closest sibling of receipt-parse in the fleet ' +
      '(structured extraction from a photograph of printed text, on the same ' +
      "package the same scan just decoded), which is why the fleet's flash " +
      'model is the reasonable starting point rather than a measured one. ' +
      'Supersede this with a full acceptance run, which is the only thing ' +
      'that can confirm or refute it.',
  },
} as const satisfies Record<
  string,
  { model: StableGeminiModelId; selectorChose: string; reason: string }
>;

export const AI_MODEL_POLICY = {
  artifactDigest: ACCEPTED_AI_BENCHMARK_DIGEST,
  featureModels: {
    // The two file-upload transaction-ingestion surfaces. Sat on the pro
    // tier from 2026-08-05 (flash-tier models of that day collapsed
    // multi-file uploads in production, D-038) until 2026-08-18, when the
    // owner moved the whole fleet, these included, to gemini-3.7-flash at
    // high thinking, then to gemini-3.8-flash on 2026-09-17 (see
    // AI_MODEL_POLICY_OVERRIDES). A D-038 recurrence is
    // the signal to revisit.
    'budget-create': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'budget-analyze': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'receipt-parse': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'product-flow-map': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'recipe-scan': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'theme-colors': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'icon-metadata-text': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    'icon-metadata-vision': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    // Recipe photo moderation. Judges food relevance and appropriateness only;
    // adult, violent and racy imagery is Vision SafeSearch's job and never
    // reaches this model. Platform cost, so it never draws a user's AI budget.
    'recipe-photo-review': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    // Sync engine build/sync placement (E1). Pre-acceptance registration via
    // AI_MODEL_POLICY_OVERRIDES: the accepted artifact predates the feature.
    'receipt-budget-build': {
      model: 'gemini-3.8-flash',
      baselineFallback: false,
    },
    // The front-of-package read (barcode identity C.1). Pre-acceptance
    // registration via AI_MODEL_POLICY_OVERRIDES, pinned to the tier every
    // other flash feature already uses so the milestone's no-routing-change
    // non-goal holds: this ADDS a feature, it moves none.
    'receipt-front-of-package': {
      model: 'gemini-3.8-flash',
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
  // The front-of-package read (C.1). Tracked, not direct-provider: the user
  // chose to scan a product, so the call draws their unified monthly AI
  // budget exactly as the receipt scan that led to it does.
  'receipt-front-of-package': 'receipt-front-of-package',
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
