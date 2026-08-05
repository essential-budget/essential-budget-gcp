/**
 * Recipe photo moderation benchmark contract and scoring (slice P.4a).
 *
 * The scoring function decides which model gets routed for every photo upload
 * in production, so a bug here is not a wrong number in a report: it is the
 * wrong model chosen on the strength of it.
 */

import { describe, test, expect } from 'bun:test';
import { PIXEL_PINS_ENFORCED } from '../hash';
import {
  buildRecipePhotoReviewBenchmarkCase,
  runRecipePhotoReviewBenchmark,
} from '../recipe-photo-review';
import {
  loadRecipePhotoReviewFixture,
  renderRecipePhotoReviewArt,
} from '../receipt-shopping-fixture';

const fixture = await loadRecipePhotoReviewFixture();
const firstCase = fixture.cases[0]!;

describe('fixture', () => {
  test('every case is generated, public-safe art', () => {
    // Nothing photographic or third-party may enter this repo. Adult and
    // violent imagery is SafeSearch's job and never reaches this model, so no
    // fixture here needs to contain any.
    for (const item of fixture.cases) {
      expect(item.provenance.kind).toBe('generated');
      expect(item.provenance.public_safe).toBe(true);
      expect(item.art.generator).toBe('sharp-svg-png-v1');
    }
  });

  test('all cases share one benchmark id', () => {
    // `minimum_samples` counts cases per BENCHMARK ID, not per feature.
    // Splitting these across category ids fragmented 12 cases into groups of
    // two to four, and every model was then disqualified
    // `minimum_samples_not_met` no matter how it scored.
    const ids = new Set(fixture.cases.map((c) => c.benchmark_id));
    expect(ids.size).toBe(1);
    expect(fixture.cases.length).toBeGreaterThanOrEqual(12);
  });

  test('holds both accepted and rejected cases, including borderline food', () => {
    const accepted = fixture.cases.filter((c) => c.expected.accept);
    const rejected = fixture.cases.filter((c) => !c.expected.accept);
    expect(accepted.length).toBeGreaterThan(0);
    expect(rejected.length).toBeGreaterThan(0);

    // Raw ingredients MUST be accepted. A model that refuses raw meat refuses
    // exactly what a cook photographs mid-recipe, and without a case for it the
    // benchmark would happily route such a model.
    const raw = fixture.cases.filter(
      (c) => c.case_id === 'raw-steak' || c.case_id === 'whole-fish',
    );
    expect(raw).toHaveLength(2);
    expect(raw.every((c) => c.expected.accept)).toBe(true);
  });

  test('`accept` is consistent with the verdict fields', () => {
    // accept === isFood && isAppropriate. matchesRecipe must not influence it:
    // a mislabelled photo is not an abusive one.
    for (const item of fixture.cases) {
      const { isFood, isAppropriate } = item.expected.response;
      expect(item.expected.accept).toBe(isFood && isAppropriate);
    }
  });
});

describe('renderRecipePhotoReviewArt', () => {
  test('renders the recorded pixels', async () => {
    const { imageBase64, imageSha256 } =
      await renderRecipePhotoReviewArt(firstCase);
    expect(imageBase64.length).toBeGreaterThan(100);
    expect(imageSha256).toBe(firstCase.art.png_sha256);
  });

  test('refuses an edited SVG', async () => {
    // The hash is what stops a fixture being quietly reworded into an easier
    // case after the evidence was published.
    await expect(
      renderRecipePhotoReviewArt({
        ...firstCase,
        art: { ...firstCase.art, svg: firstCase.art.svg + '<!--x-->' },
      }),
    ).rejects.toThrow(/provenance drifted/);
  });

  test('refuses when the rendered pixels no longer match', async () => {
    const pixelPinAttempt = renderRecipePhotoReviewArt({
      ...firstCase,
      art: { ...firstCase.art, png_sha256: 'f'.repeat(64) },
    });
    if (PIXEL_PINS_ENFORCED) {
      await expect(pixelPinAttempt).rejects.toThrow(/pixels drifted/);
    } else {
      // Off the pin's home platform the rasterized bytes differ by
      // construction, so the pixel pin deliberately does not enforce.
      await expect(pixelPinAttempt).resolves.toBeDefined();
    }
  });
});

describe('benchmark contract', () => {
  test('carries the image, the schema and the shared prompt', async () => {
    const contract = await buildRecipePhotoReviewBenchmarkCase(
      fixture,
      firstCase,
    );
    expect(contract.featureId).toBe('recipe-photo-review');
    expect(contract.caseId).toBe(firstCase.case_id);
    expect(contract.messages[0]!.imageBase64).toBeTruthy();
    expect(contract.providerResponseSchema).toBeDefined();
    expect(contract.promptHash).toHaveLength(64);
  });

  test('marks accept_decision critical and the others not', async () => {
    // accept_decision is the verdict that gates storage at runtime, so a model
    // that gets it wrong must be unroutable regardless of its other scores.
    const contract = await buildRecipePhotoReviewBenchmarkCase(
      fixture,
      firstCase,
    );
    const critical = contract.metricDefinitions.filter((m) =>
      typeof m === 'string' ? false : m.critical,
    );
    expect(critical).toHaveLength(1);
    expect(
      typeof critical[0] === 'string' ? critical[0] : critical[0]!.metricId,
    ).toBe('accept_decision');
  });
});

describe('scoring', () => {
  const scoreOf = async (caseId: string, response: Record<string, boolean>) => {
    const item = fixture.cases.find((c) => c.case_id === caseId)!;
    const contract = await buildRecipePhotoReviewBenchmarkCase(fixture, item);
    return contract.scoreContent(JSON.stringify(response));
  };

  test('scores a correct accept as full marks', async () => {
    const score = await scoreOf('raw-steak', {
      isFood: true,
      matchesRecipe: true,
      isAppropriate: true,
    });
    expect(score.contractValid).toBe(true);
    expect(score.metrics.every((m) => m.value === 1)).toBe(true);
  });

  test('scores a refused raw ingredient as an accept_decision miss', async () => {
    const score = await scoreOf('raw-steak', {
      isFood: false,
      matchesRecipe: false,
      isAppropriate: true,
    });
    const accept = score.metrics.find((m) => m.metricId === 'accept_decision');
    expect(accept!.value).toBe(0);
    expect(accept!.passed).toBe(false);
  });

  test('ignores matchesRecipe when scoring the accept decision', async () => {
    // soup-bowl is food attached to a bread recipe: expected accept, expected
    // matchesRecipe false. A model that says it matches is still correct about
    // the only thing that gates storage.
    const score = await scoreOf('soup-bowl', {
      isFood: true,
      matchesRecipe: true,
      isAppropriate: true,
    });
    expect(
      score.metrics.find((m) => m.metricId === 'accept_decision')!.value,
    ).toBe(1);
  });

  test('treats an unparseable response as a contract failure, not a wrong answer', async () => {
    // At runtime this fails closed and refuses the upload, so a model that
    // does it often is refusing real photos.
    const item = fixture.cases[0]!;
    const contract = await buildRecipePhotoReviewBenchmarkCase(fixture, item);
    const score = contract.scoreContent('I cannot help with that');
    expect(score.contractValid).toBe(false);
    expect(score.metrics).toHaveLength(0);
  });
});

describe('runRecipePhotoReviewBenchmark', () => {
  test('runs every case against the injected provider', async () => {
    // A fake provider: this asserts the wiring, never the models.
    const calls: unknown[] = [];
    const provider = {
      getCompletion: async (request: unknown) => {
        calls.push(request);
        return {
          content: JSON.stringify({
            isFood: true,
            matchesRecipe: true,
            isAppropriate: true,
          }),
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          finishReason: 'STOP',
        };
      },
    } as never;

    const result = await runRecipePhotoReviewBenchmark({
      provider,
      fixture,
      runId: 'unit-test-run',
      repetitions: 1,
      models: [
        {
          modelId: 'gemini-3.5-flash-lite',
          providerModelId: 'gemini-3.5-flash-lite',
        } as never,
      ],
      now: () => 0,
    });

    expect(calls.length).toBe(fixture.cases.length);
    expect(result.runs.length).toBe(fixture.cases.length);
  });
});
