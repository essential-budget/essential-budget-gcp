/**
 * Front-of-package benchmark contract and scoring (barcode identity C.1).
 *
 * The scoring function here is what will decide which model reads every
 * package front once an acceptance run happens, so it is pinned against the
 * SHIPPED prompt builder, wire schema and `assessFrontOfPackage`. The one
 * metric that gates anything at runtime is `match_decision`, and it is pinned
 * in both directions: a model that answers "different product" whenever it
 * fails to expand a register abbreviation would score well on transcription
 * and be unusable in production.
 */

import { describe, expect, test } from 'bun:test';
import { hashBenchmarkContract, PIXEL_PINS_ENFORCED } from '../hash';
import {
  buildFrontOfPackageBenchmarkCase,
  FRONT_OF_PACKAGE_METRICS,
  runFrontOfPackageBenchmark,
  scoreFrontOfPackageContent,
} from '../receipt-front-of-package';
import {
  loadFrontOfPackageFixture,
  renderFrontOfPackageArt,
  type FrontOfPackageFixtureCase,
} from '../receipt-shopping-fixture';
import { loadBenchmarkSelectionPolicy } from '../selection-policy';
import { loadBenchmarkWorkloadRegistry } from '../workload-registry';
import { FRONT_OF_PACKAGE_JSON_SCHEMA } from '../../../services/receipt-front-of-package.service';

const fixture = await loadFrontOfPackageFixture();

function caseById(caseId: string): FrontOfPackageFixtureCase {
  const found = fixture.cases.find((item) => item.case_id === caseId);
  if (!found) throw new Error(`missing fixture case ${caseId}`);
  return found;
}

function responseFor(
  caseId: string,
  overrides: Record<string, unknown> = {},
): string {
  const expected = caseById(caseId).expected;
  return JSON.stringify({
    name: expected.name,
    measureQuantity: expected.size_quantity,
    measureUnit: expected.size_unit === 'floz' ? 'fl oz' : expected.size_unit,
    packCount: expected.pack_count,
    matchesReceiptLine: expected.matches_receipt_line,
    ...overrides,
  });
}

function metric(
  score: ReturnType<typeof scoreFrontOfPackageContent>,
  metricId: string,
) {
  const found = score.metrics.find((item) => item.metricId === metricId);
  if (!found) throw new Error(`missing metric ${metricId}`);
  return found;
}

describe('fixture', () => {
  test('is generated, public-safe, and on one benchmark id', () => {
    for (const item of fixture.cases) {
      expect(item.provenance.public_safe).toBe(true);
      expect(item.provenance.kind).toBe('generated');
    }
    // `minimum_samples` counts cases per BENCHMARK ID (the recipe-photo
    // lesson: splitting ids disqualifies every model on sample count).
    expect(new Set(fixture.cases.map((item) => item.benchmark_id)).size).toBe(
      1,
    );
  });

  test('carries at least the selection policy minimum samples', () => {
    const policy = loadBenchmarkSelectionPolicy();
    const featurePolicy = policy.features['receipt-front-of-package']!;
    expect(fixture.cases.length).toBeGreaterThanOrEqual(
      featurePolicy.minimum_samples,
    );
  });

  test('an edited SVG is refused, and so are drifted pixels', async () => {
    const original = caseById('hummus-tub-with-net-weight');
    await expect(
      renderFrontOfPackageArt({
        ...original,
        art: { ...original.art, svg: `${original.art.svg} ` },
      }),
    ).rejects.toThrow('SVG provenance drifted');
    if (PIXEL_PINS_ENFORCED) {
      await expect(
        renderFrontOfPackageArt({
          ...original,
          art: { ...original.art, png_sha256: 'a'.repeat(64) },
        }),
      ).rejects.toThrow('pixels drifted');
    }
  });
});

describe('contract', () => {
  test('carries the shipped prompt, schema and metrics', async () => {
    const fixtureCase = caseById('unexpandable-abbreviation-still-matches');
    const contract = await buildFrontOfPackageBenchmarkCase(
      fixture,
      fixtureCase,
    );
    expect(contract.featureId).toBe('receipt-front-of-package');
    expect(contract.caseId).toBe(fixtureCase.case_id);
    expect(contract.schemaHash).toBe(fixture.schema_hash);
    expect(contract.schemaHash).toBe(
      hashBenchmarkContract(FRONT_OF_PACKAGE_JSON_SCHEMA),
    );
    expect(contract.promptHash).toBe(hashBenchmarkContract(contract.messages));
    expect(contract.messages).toHaveLength(1);
    expect(contract.messages[0]!.imageBase64).toBeDefined();
    expect(contract.messages[0]!.content).toContain(fixtureCase.input.raw_text);
    expect(contract.metricDefinitions).toEqual(FRONT_OF_PACKAGE_METRICS);
    // The verdict is the only critical metric: it is the only answer that
    // decides anything at runtime.
    expect(
      contract.metricDefinitions
        .filter((item) => item.critical)
        .map((item) => item.metricId),
    ).toEqual(['match_decision']);
  });
});

describe('scoring', () => {
  test('scores a correct read on every metric, in both verdict directions', () => {
    const agreeing = scoreFrontOfPackageContent(
      responseFor('water-multipack-with-count-and-measure'),
      caseById('water-multipack-with-count-and-measure'),
    );
    expect(agreeing.contractValid).toBe(true);
    for (const item of agreeing.metrics) expect(item.value).toBe(1);

    const disagreeing = scoreFrontOfPackageContent(
      responseFor('coffee-package-against-a-diaper-line'),
      caseById('coffee-package-against-a-diaper-line'),
    );
    expect(metric(disagreeing, 'match_decision').value).toBe(1);
    expect(metric(disagreeing, 'name_read').value).toBe(1);
  });

  test('a wrong verdict fails the critical metric on its own', () => {
    // Everything transcribed perfectly, the verdict flipped: the model would
    // withhold a pairing that should have been written.
    const score = scoreFrontOfPackageContent(
      responseFor('hummus-tub-with-net-weight', {
        matchesReceiptLine: false,
      }),
      caseById('hummus-tub-with-net-weight'),
    );
    expect(metric(score, 'match_decision').value).toBe(0);
    expect(metric(score, 'match_decision').critical).toBe(true);
    expect(metric(score, 'name_read').value).toBe(1);
    expect(metric(score, 'size_read').value).toBe(1);
  });

  test('a name carrying its size scores zero, because nothing stores', () => {
    const score = scoreFrontOfPackageContent(
      responseFor('hummus-tub-with-net-weight', {
        name: 'Sabra Classic Hummus 10 oz',
      }),
      caseById('hummus-tub-with-net-weight'),
    );
    expect(metric(score, 'name_read').value).toBe(0);
    expect(metric(score, 'size_read').value).toBe(1);
  });

  test('a size in a unit the app cannot price scores zero on size', () => {
    const score = scoreFrontOfPackageContent(
      responseFor('hummus-tub-with-net-weight', {
        measureQuantity: 1,
        measureUnit: 'tub',
      }),
      caseById('hummus-tub-with-net-weight'),
    );
    expect(metric(score, 'size_read').value).toBe(0);
    expect(metric(score, 'name_read').value).toBe(1);
  });

  test('an unparseable response is a contract failure, not a wrong answer', () => {
    const score = scoreFrontOfPackageContent(
      'I cannot help with that',
      caseById('hummus-tub-with-net-weight'),
    );
    expect(score.contractValid).toBe(false);
    expect(score.metrics).toEqual([]);
  });
});

describe('runFrontOfPackageBenchmark', () => {
  test('runs every case against the injected provider', async () => {
    // A fake provider: this asserts the wiring, never the models.
    const calls: unknown[] = [];
    const provider = {
      getCompletion: async (request: unknown) => {
        calls.push(request);
        return {
          content: '{}',
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
          finishReason: 'STOP',
        };
      },
    } as never;
    const result = await runFrontOfPackageBenchmark({
      provider,
      fixture,
      runId: 'unit-test-run',
      repetitions: 1,
      models: [
        {
          modelId: 'gemini-3.6-flash',
          providerModelId: 'gemini-3.6-flash',
        } as never,
      ],
      now: () => 0,
    });
    expect(calls).toHaveLength(fixture.cases.length);
    expect(result.runs).toHaveLength(fixture.cases.length);
  });

  test('registers in the complete workload registry', async () => {
    const registry = await loadBenchmarkWorkloadRegistry(
      new Set(['receipt-front-of-package']),
    );
    expect(registry.registeredFeatureIds).toEqual(['receipt-front-of-package']);
    expect(registry.contracts).toHaveLength(fixture.cases.length);
  });
});
