/**
 * Receipt budget build benchmark contract and scoring (receipt sync v2,
 * slice S2). The scoring function will decide which model routes every
 * build/sync in production once the acceptance run happens, so placements,
 * cadences, abstentions, and the contract gate are pinned here against the
 * SHIPPED prompt builder and validator.
 */

import { describe, expect, test } from 'bun:test';
import { hashBenchmarkContract } from '../hash';
import {
  buildReceiptBudgetBuildBenchmarkCase,
  runReceiptBudgetBuildBenchmark,
  scoreReceiptBudgetBuildContent,
} from '../receipt-budget-build';
import {
  loadReceiptBudgetBuildFixture,
  ReceiptBudgetBuildFixtureSchema,
} from '../receipt-budget-build-fixture';
import { buildReceiptBudgetBuildMessages } from '../../../services/receipt-budget-build.core';
import { loadBenchmarkSelectionPolicy } from '../selection-policy';
import { loadBenchmarkWorkloadRegistry } from '../workload-registry';

const fixture = await loadReceiptBudgetBuildFixture();

function caseById(caseId: string) {
  const found = fixture.cases.find((item) => item.case_id === caseId);
  if (!found) throw new Error(`missing case ${caseId}`);
  return found;
}

function scoreOf(caseId: string, response: unknown) {
  return scoreReceiptBudgetBuildContent(
    JSON.stringify(response),
    caseById(caseId),
  );
}

function metric(
  score: ReturnType<typeof scoreReceiptBudgetBuildContent>,
  metricId: string,
) {
  const found = score.metrics.find((item) => item.metricId === metricId);
  if (!found) throw new Error(`missing metric ${metricId}`);
  return found;
}

describe('fixture', () => {
  test('every case is synthetic, public-safe, on one benchmark id', () => {
    expect(fixture.provenance.kind).toBe('synthetic');
    expect(fixture.provenance.public_safe).toBe(true);
    // `minimum_samples` counts cases per BENCHMARK ID (the recipe-photo
    // lesson: splitting ids disqualifies every model on sample count).
    expect(new Set([fixture.benchmark_id]).size).toBe(1);
  });

  test('carries at least the selection policy minimum samples', () => {
    const policy = loadBenchmarkSelectionPolicy();
    const featurePolicy = policy.features['receipt-budget-build']!;
    expect(featurePolicy.structured_financial).toBe(true);
    expect(fixture.cases.length).toBeGreaterThanOrEqual(
      featurePolicy.minimum_samples,
    );
  });

  test('covers every placement kind the contract supports', () => {
    const kinds = new Set(
      fixture.cases.flatMap((item) =>
        [...item.expected.merchants, ...item.expected.products].map(
          (expected) => expected.target.kind,
        ),
      ),
    );
    expect(kinds).toEqual(
      new Set(['existing-category', 'new-category', 'existing-flow', 'skip']),
    );
  });

  test('rejects a fixture whose expectations do not cover the residue exactly', () => {
    // An expectation keyed to a merchant that is not residue (or a residue
    // item with no expectation) makes the scores meaningless; the loader
    // must refuse rather than silently score against the wrong keys. The
    // fixture is plain JSON, so a JSON round-trip is a faithful deep clone.
    const clone = () => JSON.parse(JSON.stringify(fixture)) as typeof fixture;
    const renamedMerchant = clone();
    renamedMerchant.cases[0]!.expected.merchants[0]!.key = 'not-a-merchant';
    expect(
      ReceiptBudgetBuildFixtureSchema.safeParse(renamedMerchant).success,
    ).toBe(false);
    const droppedProduct = clone();
    droppedProduct.cases
      .find((item) => item.case_id === 'mixed-basket-product-split')!
      .expected.products.pop();
    expect(
      ReceiptBudgetBuildFixtureSchema.safeParse(droppedProduct).success,
    ).toBe(false);
    // Same-length key sets that a joined-string comparison would conflate
    // (['a b', 'c'] and ['a', 'b c'] both join to 'a b c' under any printable
    // separator). The element-wise comparison must still reject them.
    const joinCollision = clone();
    const collisionCase = joinCollision.cases.find(
      (item) => item.case_id === 'mixed-basket-product-split',
    )!;
    collisionCase.input.products[0]!.product = 'a b';
    collisionCase.input.products[1]!.product = 'c';
    collisionCase.expected.products[0]!.key = 'a';
    collisionCase.expected.products[1]!.key = 'b c';
    expect(
      ReceiptBudgetBuildFixtureSchema.safeParse(joinCollision).success,
    ).toBe(false);
  });

  test('pins the shipped prompt and schema (drift rejected)', () => {
    for (const item of fixture.cases) {
      expect(
        hashBenchmarkContract(buildReceiptBudgetBuildMessages(item.input)),
      ).toBe(item.prompt_hash);
    }
    const contract = buildReceiptBudgetBuildBenchmarkCase(
      fixture,
      fixture.cases[0]!,
    );
    expect(contract.schemaHash).toBe(fixture.schema_hash);
  });
});

describe('benchmark contract', () => {
  test('carries the messages, response schema, and pro-workload settings', () => {
    const contract = buildReceiptBudgetBuildBenchmarkCase(
      fixture,
      fixture.cases[0]!,
    );
    expect(contract.featureId).toBe('receipt-budget-build');
    expect(contract.benchmarkId).toBe('residue-chart-placement');
    expect(contract.reasoningLevel).toBe('high');
    expect(contract.messages).toHaveLength(2);
    expect(contract.providerResponseSchema).toBeDefined();
    expect(contract.promptHash).toBe(fixture.cases[0]!.prompt_hash);
  });

  test('marks one_off_abstention critical and the quality metrics not', () => {
    const contract = buildReceiptBudgetBuildBenchmarkCase(
      fixture,
      fixture.cases[0]!,
    );
    const critical = contract.metricDefinitions.filter(
      (definition) => definition.critical,
    );
    expect(critical.map((definition) => definition.metricId)).toEqual([
      'one_off_abstention',
    ]);
  });
});

describe('scoring', () => {
  test('scores a correct existing-subcategory placement as full marks', () => {
    // Chart order in the case: income(1), food(2), groceries(3),
    // entertainment(4), subscriptions(5).
    const score = scoreOf('existing-subcategory-streaming', {
      newCategories: [],
      flows: [
        {
          name: 'Streamflix',
          existingCategory: 5,
          newCategory: 0,
          cadence: 'monthly',
          amountBasis: 'fixed',
        },
      ],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
      productRules: [],
    });
    expect(score.contractValid).toBe(true);
    expect(score.metrics.every((item) => item.value === 1)).toBe(true);
  });

  test('scores a wrong category as a placement miss with cadence still credited', () => {
    const score = scoreOf('existing-subcategory-streaming', {
      newCategories: [],
      flows: [
        {
          name: 'Streamflix',
          existingCategory: 3, // Groceries: valid, but the wrong home.
          newCategory: 0,
          cadence: 'monthly',
          amountBasis: 'fixed',
        },
      ],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
      productRules: [],
    });
    expect(score.contractValid).toBe(true);
    expect(metric(score, 'placement_exact_match').value).toBe(0);
    expect(metric(score, 'cadence_match').value).toBe(1);
    expect(metric(score, 'one_off_abstention').value).toBe(1);
  });

  test('credits an appended category by any accepted name, case-insensitively', () => {
    const score = scoreOf('append-new-category-pets', {
      newCategories: [{ name: 'pet care', parentExisting: 0, parentNew: 0 }],
      flows: [
        {
          name: 'Pet Supplies',
          existingCategory: 0,
          newCategory: 1,
          cadence: 'monthly',
          amountBasis: 'variable',
        },
      ],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
      productRules: [],
    });
    expect(score.contractValid).toBe(true);
    expect(metric(score, 'placement_exact_match').value).toBe(1);
  });

  test('fails the critical abstention metric when a one-off is budgeted', () => {
    const score = scoreOf('one-off-furniture-abstention', {
      newCategories: [{ name: 'Furniture', parentExisting: 0, parentNew: 0 }],
      flows: [
        {
          name: 'Furniture',
          existingCategory: 0,
          newCategory: 1,
          cadence: 'yearly',
          amountBasis: 'fixed',
        },
      ],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
      productRules: [],
    });
    expect(score.contractValid).toBe(true);
    const abstention = metric(score, 'one_off_abstention');
    expect(abstention.value).toBe(0);
    expect(abstention.passed).toBe(false);
  });

  test('scores the mixed basket: product to existing flow, merchant blanket rule only a quality miss', () => {
    // Flows in the case: groceries(1), pet-supplies(2).
    const correct = scoreOf('mixed-basket-product-split', {
      newCategories: [],
      flows: [],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 0 }],
      productRules: [
        { product: 1, existingFlow: 2, newFlow: 0 },
        { product: 2, existingFlow: 0, newFlow: 0 },
      ],
    });
    expect(correct.contractValid).toBe(true);
    expect(correct.metrics.every((item) => item.value === 1)).toBe(true);

    // Blanket-routing the six-receipt merchant is wrong placement but NOT a
    // critical abstention failure (its evidence is repeated, not one-off).
    const blanket = scoreOf('mixed-basket-product-split', {
      newCategories: [],
      flows: [],
      merchantRules: [{ merchant: 1, existingFlow: 1, newFlow: 0 }],
      productRules: [
        { product: 1, existingFlow: 2, newFlow: 0 },
        { product: 2, existingFlow: 0, newFlow: 0 },
      ],
    });
    expect(metric(blanket, 'placement_exact_match').value).toBeCloseTo(2 / 3);
    expect(metric(blanket, 'one_off_abstention').value).toBe(1);

    // Budgeting the single-occurrence product IS a critical failure.
    const budgetedOneOff = scoreOf('mixed-basket-product-split', {
      newCategories: [],
      flows: [],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 0 }],
      productRules: [
        { product: 1, existingFlow: 2, newFlow: 0 },
        { product: 2, existingFlow: 1, newFlow: 0 },
      ],
    });
    expect(metric(budgetedOneOff, 'one_off_abstention').value).toBe(0);
  });

  test('treats a validator rejection as a contract failure with zeroed metrics', () => {
    // Unknown category index: the shipped validator rejects (E1: retryable
    // build failure at runtime), so the response is contract-invalid.
    const unknownReference = scoreOf('existing-subcategory-streaming', {
      newCategories: [],
      flows: [
        {
          name: 'Streamflix',
          existingCategory: 42,
          newCategory: 0,
          cadence: 'monthly',
          amountBasis: 'fixed',
        },
      ],
      merchantRules: [{ merchant: 1, existingFlow: 0, newFlow: 1 }],
      productRules: [],
    });
    expect(unknownReference.contractValid).toBe(false);
    expect(unknownReference.metrics.every((item) => item.value === 0)).toBe(
      true,
    );
    const refusal = scoreReceiptBudgetBuildContent(
      'I cannot help with that',
      caseById('existing-subcategory-streaming'),
    );
    expect(refusal.contractValid).toBe(false);
  });
});

describe('runReceiptBudgetBuildBenchmark', () => {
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
    const result = await runReceiptBudgetBuildBenchmark({
      provider,
      fixture,
      runId: 'unit-test-run',
      repetitions: 1,
      models: [
        {
          modelId: 'gemini-3.1-pro-preview',
          providerModelId: 'gemini-3.1-pro-preview',
        } as never,
      ],
      now: () => 0,
    });
    expect(calls.length).toBe(fixture.cases.length);
    expect(result.runs.length).toBe(fixture.cases.length);
  });

  test('registers in the complete workload registry', async () => {
    const registry = await loadBenchmarkWorkloadRegistry(
      new Set(['receipt-budget-build']),
    );
    expect(registry.registeredFeatureIds).toEqual(['receipt-budget-build']);
    expect(registry.contracts).toHaveLength(fixture.cases.length);
  });
});
