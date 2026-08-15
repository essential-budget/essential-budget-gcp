import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'bun:test';
import {
  ACCEPTED_AI_BENCHMARK_DIGEST,
  AI_FEATURE_IDS,
  AI_MODEL_POLICY,
  AI_MODEL_POLICY_OVERRIDES,
  DIRECT_PROVIDER_AI_FEATURE_IDS,
  STABLE_GEMINI_MODEL_IDS,
  TRACKED_AI_ENDPOINT_FEATURES,
} from '../../lib/config/ai-model-policy.config';
import { requireModelPricing } from '../../lib/config/ai-pricing.config';
import {
  PublicBenchmarkArtifactPayloadSchema,
  reproducePublicDigest,
} from './public-export';
import { BENCHMARK_FEATURE_IDS } from './selection-policy';

const artifactJson = JSON.parse(
  readFileSync(
    new URL(
      '../../../../../docs/benchmarks/ai-models/latest.json',
      import.meta.url,
    ),
    'utf8',
  ),
) as unknown;

const HISTORICAL_CANONICAL_FEATURE_MODELS = {
  'budget-create': {
    model: 'gemini-3.5-flash',
    baselineFallback: false,
  },
  'budget-analyze': {
    model: 'gemini-3.5-flash-lite',
    baselineFallback: false,
  },
  'receipt-parse': {
    model: 'gemini-3.5-flash-lite',
    baselineFallback: false,
  },
  // 'receipt-product-clarify' was dropped by the 2026-08-02 splice. The
  // feature is retired and no longer registered, so the workload that would
  // produce a selection for it does not exist; its historical RUN rows are
  // still carried, but an artifact cannot assert a chosen model for a feature
  // nothing can measure. Removed here so the map keeps describing the artifact.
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
  'recipe-photo-review': {
    model: 'gemini-3.5-flash-lite',
    baselineFallback: false,
  },
} as const;

/**
 * Features registered AHEAD of their first acceptance run: they exist at
 * every execution seam (policy, tracked endpoint, workload, selection
 * policy), but the accepted artifact predates them, so it carries no
 * selection and no runs for them. Their routed model comes ONLY from a
 * recorded override whose `selectorChose` is the sentinel 'unbenchmarked';
 * the next full acceptance run supersedes the override with real evidence.
 */
const PRE_ACCEPTANCE_FEATURE_IDS = [
  'receipt-budget-build',
  'receipt-front-of-package',
] as const;

const ARTIFACT_BACKED_FEATURE_IDS = AI_FEATURE_IDS.filter(
  (featureId) =>
    !(PRE_ACCEPTANCE_FEATURE_IDS as readonly string[]).includes(featureId),
);

const ACTIVE_CANONICAL_FEATURE_MODELS = {
  'budget-create': HISTORICAL_CANONICAL_FEATURE_MODELS['budget-create'],
  'budget-analyze': HISTORICAL_CANONICAL_FEATURE_MODELS['budget-analyze'],
  'receipt-parse': HISTORICAL_CANONICAL_FEATURE_MODELS['receipt-parse'],
  'product-flow-map': HISTORICAL_CANONICAL_FEATURE_MODELS['product-flow-map'],
  'recipe-scan': HISTORICAL_CANONICAL_FEATURE_MODELS['recipe-scan'],
  'theme-colors': HISTORICAL_CANONICAL_FEATURE_MODELS['theme-colors'],
  'icon-metadata-text':
    HISTORICAL_CANONICAL_FEATURE_MODELS['icon-metadata-text'],
  'icon-metadata-vision':
    HISTORICAL_CANONICAL_FEATURE_MODELS['icon-metadata-vision'],
  'recipe-photo-review':
    HISTORICAL_CANONICAL_FEATURE_MODELS['recipe-photo-review'],
} as const;

describe('accepted production AI model policy', () => {
  it('binds active exact models to the immutable historical evidence', () => {
    const { content_digest: contentDigest, ...payloadJson } = artifactJson as {
      content_digest?: unknown;
      [key: string]: unknown;
    };
    const payload = PublicBenchmarkArtifactPayloadSchema.parse(payloadJson);
    const artifact = {
      ...payload,
      content_digest: String(contentDigest),
    };

    expect(reproducePublicDigest(artifact)).toBe(artifact.content_digest);
    expect(ACCEPTED_AI_BENCHMARK_DIGEST).toBe(
      'cc52648cf993c383280261777f79406e787de881467a43d40ed7a61943587695',
    );
    expect(artifact.content_digest).toBe(ACCEPTED_AI_BENCHMARK_DIGEST);
    const artifactFeatureModels = Object.fromEntries(
      artifact.selections.map((selection) => [
        selection.feature_id,
        {
          model: selection.selected_model_id,
          baselineFallback: selection.baseline_fallback,
        },
      ]),
    );
    expect(artifactFeatureModels).toEqual(HISTORICAL_CANONICAL_FEATURE_MODELS);
    const activeArtifactFeatureModels = Object.fromEntries(
      ARTIFACT_BACKED_FEATURE_IDS.map((featureId) => [
        featureId,
        artifactFeatureModels[featureId],
      ]),
    );
    expect(activeArtifactFeatureModels).toEqual(
      ACTIVE_CANONICAL_FEATURE_MODELS,
    );
    // A pre-acceptance feature must be genuinely absent from the accepted
    // evidence - no selection, no runs - or it belongs in the maps above.
    for (const featureId of PRE_ACCEPTANCE_FEATURE_IDS) {
      expect(artifactFeatureModels).not.toHaveProperty(featureId);
      expect(artifact.runs.some((run) => run.feature_id === featureId)).toBe(
        false,
      );
    }
    // The selector is the default authority: the policy matches it exactly
    // except where an override is recorded, and an override may only change
    // the model, never invent a feature or hide a fallback. A pre-acceptance
    // feature has no selector output at all, so its policy entry comes
    // entirely from its recorded override (never a baseline fallback claim).
    const overrides: Record<string, { model: string }> =
      AI_MODEL_POLICY_OVERRIDES;
    const expectedFeatureModels: Record<
      string,
      { model: string; baselineFallback: boolean }
    > = Object.fromEntries([
      ...Object.entries(ACTIVE_CANONICAL_FEATURE_MODELS).map(
        ([featureId, selection]): [
          string,
          { model: string; baselineFallback: boolean },
        ] => [
          featureId,
          overrides[featureId]
            ? { ...selection, model: overrides[featureId]!.model }
            : selection,
        ],
      ),
      ...PRE_ACCEPTANCE_FEATURE_IDS.map(
        (featureId): [string, { model: string; baselineFallback: boolean }] => [
          featureId,
          { model: overrides[featureId]!.model, baselineFallback: false },
        ],
      ),
    ]);
    expect(AI_MODEL_POLICY.featureModels).toEqual(
      expectedFeatureModels as typeof AI_MODEL_POLICY.featureModels,
    );
    expect(artifactFeatureModels).not.toHaveProperty('receipt-budget-facts');
    // The 2026-07-24 artifact is a fresh full-matrix run; it no longer carries
    // the historical receipt-budget-facts experiment the spliced predecessor
    // preserved as provenance.
    expect(
      artifact.runs.some((run) => run.feature_id === 'receipt-budget-facts'),
    ).toBe(false);
    expect(AI_MODEL_POLICY.featureModels).not.toHaveProperty(
      'receipt-budget-facts',
    );
  });

  it('keeps every selector override real, justified, and priced', () => {
    const activeModels: Record<string, { model: string }> =
      ACTIVE_CANONICAL_FEATURE_MODELS;
    const policyModels: Record<string, { model: string }> =
      AI_MODEL_POLICY.featureModels;
    const declaredOverrides: Record<
      string,
      { model: string; selectorChose: string; reason: string }
    > = AI_MODEL_POLICY_OVERRIDES;
    for (const [featureId, override] of Object.entries(declaredOverrides)) {
      expect(AI_FEATURE_IDS as readonly string[]).toContain(featureId);
      expect(STABLE_GEMINI_MODEL_IDS as readonly string[]).toContain(
        override.model,
      );
      expect(() => requireModelPricing(override.model)).not.toThrow();
      // An override that agrees with the selector is dead weight pretending
      // to be a decision, so it must genuinely differ.
      expect(override.model).not.toBe(override.selectorChose);
      if (
        (PRE_ACCEPTANCE_FEATURE_IDS as readonly string[]).includes(featureId)
      ) {
        // No selector output exists: the override must say so honestly
        // rather than invent a selection the artifact never made.
        expect(override.selectorChose).toBe('unbenchmarked');
        expect(activeModels[featureId]).toBeUndefined();
      } else {
        expect(activeModels[featureId]!.model).toBe(override.selectorChose);
      }
      expect(override.reason.length).toBeGreaterThan(80);
      expect(policyModels[featureId]!.model).toBe(override.model);
    }
  });

  it('covers every production AI feature exactly once at an execution seam', () => {
    const executionFeatures = [
      ...Object.values(TRACKED_AI_ENDPOINT_FEATURES),
      ...DIRECT_PROVIDER_AI_FEATURE_IDS,
    ].sort();

    expect([...BENCHMARK_FEATURE_IDS].sort()).toEqual(
      [...AI_FEATURE_IDS].sort(),
    );
    expect(Object.keys(AI_MODEL_POLICY.featureModels).sort()).toEqual(
      [...AI_FEATURE_IDS].sort(),
    );
    expect(executionFeatures).toEqual([...AI_FEATURE_IDS].sort());
    expect(executionFeatures).not.toContain('transaction-match-deterministic');
  });

  it('has fail-closed pricing for every stable candidate and selected model', () => {
    for (const model of STABLE_GEMINI_MODEL_IDS) {
      expect(requireModelPricing(model)).toBeDefined();
    }
    for (const selection of Object.values(AI_MODEL_POLICY.featureModels)) {
      expect(requireModelPricing(selection.model)).toBeDefined();
    }
    expect(() => requireModelPricing('gemini-routed-unknown')).toThrow(
      'Unknown explicitly routed model',
    );
  });
});
