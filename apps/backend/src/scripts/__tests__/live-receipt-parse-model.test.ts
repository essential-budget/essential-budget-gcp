/**
 * The eval must call the model PRODUCTION calls.
 *
 * Found by the first recorded identity baseline (2026-08-10): the harness read
 * `provider.getModelForLevel('medium')`, which is `GEMINI_MODEL_MEDIUM`
 * (gemini-3.5-flash), while a real receipt scan goes through the tracked
 * provider, which resolves the feature's routed model and passes it as
 * `config.model` (`ai-provider-tracked.service.ts:177-182`). The baseline
 * therefore described a stronger model than any user gets, which is the same
 * class of defect as the harness scoring raw model output: the eval measuring
 * something production never produces.
 */
import { describe, expect, it } from 'bun:test';
import { pickLiveReceiptParseModel } from '../../../scripts/lib/live-receipt-parse';
import { resolveTrackedAIEndpointModel } from '../../lib/config/ai-model-policy.config';
import { RECEIPT_SCAN_AI_ENDPOINT } from '../../lib/config/ai-pricing.config';
import { AI_MODEL_POLICY } from '../../lib/config/ai-model-policy.config';
import { getAIModelForFeature } from '../../lib/config/ai-model-policy.config';

describe('pickLiveReceiptParseModel', () => {
  const levelDefault = () => 'level-default-model';

  it('prefers the routed production model over the reasoning-level default', () => {
    expect(
      pickLiveReceiptParseModel({ routed: 'routed-model', levelDefault }),
    ).toBe('routed-model');
  });

  it('falls back to the level default only when the feature has no routing', () => {
    expect(pickLiveReceiptParseModel({ levelDefault })).toBe(
      'level-default-model',
    );
    expect(pickLiveReceiptParseModel({ routed: undefined, levelDefault })).toBe(
      'level-default-model',
    );
  });

  it('lets an explicit --model override win, so benchmark sweeps still work', () => {
    expect(
      pickLiveReceiptParseModel({
        override: 'swept-model',
        routed: 'routed-model',
        levelDefault,
      }),
    ).toBe('swept-model');
  });

  it('never calls the level default when a routed model exists', () => {
    let called = false;
    pickLiveReceiptParseModel({
      routed: 'routed-model',
      levelDefault: () => {
        called = true;
        return 'level-default-model';
      },
    });
    expect(called).toBe(false);
  });
});

describe('receipt-parse routing is resolvable by the eval', () => {
  it('resolves the scan endpoint to the feature model the policy declares', () => {
    const routed = resolveTrackedAIEndpointModel(RECEIPT_SCAN_AI_ENDPOINT);
    // The eval's whole correction depends on this being defined: an undefined
    // routed model silently reinstates the reasoning-level default and the
    // baseline goes back to measuring the wrong model.
    expect(routed).toBeDefined();
    expect(routed).toBe(getAIModelForFeature('receipt-parse'));
    expect(routed).toBe(AI_MODEL_POLICY.featureModels['receipt-parse'].model);
  });
});
