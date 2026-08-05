import { describe, expect, it, mock } from 'bun:test';
import type {
  AIMessage,
  AIProvider,
  CompletionConfig,
  ReasoningLevel,
} from '../../lib/ai-providers/base.provider';
import { resolveGeminiRequestMetadata } from '../../lib/ai-providers/gemini.provider';
import {
  buildBudgetAnalyzeBenchmarkCase,
  runBudgetAnalyzeBenchmark,
  scoreBudgetAnalyzeContent,
} from '../../benchmarks/ai-models/budget-analyze';
import {
  buildBudgetCreateBenchmarkCase,
  runBudgetCreateBenchmark,
  scoreBudgetCreateContent,
} from '../../benchmarks/ai-models/budget-create';
import {
  loadBudgetAnalyzeFixtures,
  loadBudgetCreateFixtures,
  loadTransactionMatchFixtures,
} from '../../benchmarks/ai-models/budget-planning-fixture';
import {
  calculatePrecisionRecall,
  meanObjectiveMetrics,
} from '../../benchmarks/ai-models/objective-scoring';
import { runDeterministicTransactionBenchmark } from '../../benchmarks/ai-models/transaction-match-deterministic';
import { BENCHMARK_MODELS } from '../../benchmarks/ai-models/model-matrix';

interface CapturedRequest {
  messages: AIMessage[];
  level: ReasoningLevel;
  config?: CompletionConfig;
}

function createFixtureProvider(
  resolveContent: (messages: readonly AIMessage[]) => string,
  requests: CapturedRequest[],
): AIProvider {
  return {
    providerId: 'gemini-fixture',
    getCompletion: mock(
      async (
        messages: AIMessage[],
        level: ReasoningLevel,
        config?: CompletionConfig,
      ) => {
        requests.push({ messages, level, config });
        const model = config?.model ?? 'gemini-3.5-flash';
        return {
          content: resolveContent(messages),
          tokens: { prompt: 100, completion: 30, thinking: 10, total: 140 },
          provider: 'gemini',
          model,
          finishReason: 'STOP',
          requestMetadata: resolveGeminiRequestMetadata(model, level),
        };
      },
    ),
    getModelForLevel: () => 'gemini-3.5-flash',
    estimateTokens: (text: string) => Math.ceil(text.length / 4),
  } as unknown as AIProvider;
}

function findMetric(
  metrics: Array<{ metric_id: string; value: number }>,
  metricId: string,
): number {
  const metric = metrics.find((candidate) => candidate.metric_id === metricId);
  if (!metric) throw new Error(`Missing metric ${metricId}`);
  return metric.value;
}

describe('budget-planning benchmark fixtures', () => {
  it('loads only public-safe synthetic cases for every declared planning path', async () => {
    const [createFixture, analyzeFixture, matchFixture] = await Promise.all([
      loadBudgetCreateFixtures(),
      loadBudgetAnalyzeFixtures(),
      loadTransactionMatchFixtures(),
    ]);

    expect(createFixture.provenance).toMatchObject({
      kind: 'synthetic',
      public_safe: true,
    });
    expect(
      createFixture.cases.map((fixtureCase) => fixtureCase.case_id),
    ).toEqual([
      'single-account-recurring',
      'multi-account-transfer-plaid-stream',
      'multi-file-family-two-accounts',
    ]);
    expect(analyzeFixture.cases[0].expected.response.updates).toHaveLength(1);
    expect(analyzeFixture.cases[0].expected.response.removals).toHaveLength(1);
    expect(
      matchFixture.cases.map((fixtureCase) => fixtureCase.case_id),
    ).toContain('ambiguous-merchant-abstention');
  });

  it('locks production prompt and schema fingerprints for every financial case', async () => {
    const [createFixture, analyzeFixture] = await Promise.all([
      loadBudgetCreateFixtures(),
      loadBudgetAnalyzeFixtures(),
    ]);

    for (const fixtureCase of createFixture.cases) {
      const contract = buildBudgetCreateBenchmarkCase(
        createFixture,
        fixtureCase,
      );
      expect(contract.promptHash).toBe(fixtureCase.expected.prompt_hash);
      expect(contract.schemaHash).toBe(fixtureCase.expected.schema_hash);
    }
    for (const fixtureCase of analyzeFixture.cases) {
      const contract = buildBudgetAnalyzeBenchmarkCase(
        analyzeFixture,
        fixtureCase,
      );
      expect(contract.promptHash).toBe(fixtureCase.expected.prompt_hash);
      expect(contract.schemaHash).toBe(fixtureCase.expected.schema_hash);
    }
  });
});

describe('budget-create objective benchmark', () => {
  it('runs every synthetic case and model through production contracts', async () => {
    const fixture = await loadBudgetCreateFixtures();
    const requests: CapturedRequest[] = [];
    const provider = createFixtureProvider((messages) => {
      const prompt = messages.map((message) => message.content).join('\n');
      const fixtureCase = fixture.cases.find((candidate) =>
        prompt.includes(candidate.input.budgetName),
      );
      if (!fixtureCase) throw new Error('No matching budget-create fixture');
      return JSON.stringify(fixtureCase.expected.response);
    }, requests);

    const result = await runBudgetCreateBenchmark({
      provider,
      fixture,
      runId: 'budget-create-fixture-run',
    });

    expect(result.runs).toHaveLength(
      fixture.cases.length * BENCHMARK_MODELS.length,
    );
    expect(result.runs.every((run) => run.passed)).toBe(true);
    expect(result.runs.every((run) => run.quality_score === 1)).toBe(true);
    expect(result.metrics.every((metric) => metric.value === 1)).toBe(true);
    expect(requests.every((request) => request.level === 'high')).toBe(true);
    expect(
      requests.every((request) => request.config?.responseSchema !== undefined),
    ).toBe(true);
  });

  it('penalizes extra one-off flows without hiding them in a denominator', async () => {
    const fixture = await loadBudgetCreateFixtures();
    const fixtureCase = fixture.cases[0];
    const response = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    response.items.push({
      nm: 'One Time Coffee',
      act: 'Everyday Checking',
      cat: 'Weekly Groceries',
      auto: false,
      trk: false,
      sch: [
        {
          amt: 625,
          rep: true,
          weekly: false,
          evy: 1,
          dts: [18],
          beg: '2026-07-18',
        },
      ],
    });

    const score = scoreBudgetCreateContent(
      JSON.stringify(response),
      fixtureCase,
    );
    const byId = new Map(
      score.metrics.map((metric) => [metric.metricId, metric]),
    );
    expect(byId.get('flow_precision')?.value).toBeCloseTo(2 / 3);
    expect(byId.get('one_off_suppression')?.value).toBe(0);
    expect(score.contractValid).toBe(true);
  });

  it('scores objective Flow facts without requiring subjective display names', async () => {
    const fixture = await loadBudgetCreateFixtures();
    const fixtureCase = fixture.cases[0];
    const response = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    response.items[0].nm = 'Rent';
    response.items[1].nm = 'Groceries';

    const score = scoreBudgetCreateContent(
      JSON.stringify(response),
      fixtureCase,
    );
    const byId = new Map(
      score.metrics.map((metric) => [metric.metricId, metric]),
    );
    expect(byId.get('flow_precision')?.value).toBe(1);
    expect(byId.get('flow_recall')?.value).toBe(1);
    expect(byId.get('flow_fact_accuracy')?.value).toBe(1);
  });

  it('scores empty fact sets explicitly and rejects an unparseable response', async () => {
    const fixture = await loadBudgetCreateFixtures();
    const fixtureCase = JSON.parse(
      JSON.stringify(fixture.cases[0]),
    ) as (typeof fixture.cases)[number];
    fixtureCase.expected.flows = [];
    const emptyResponse = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    emptyResponse.items = [];

    const emptyScore = scoreBudgetCreateContent(
      JSON.stringify(emptyResponse),
      fixtureCase,
    );
    expect(
      emptyScore.metrics.find(
        (metric) => metric.metricId === 'flow_fact_accuracy',
      )?.value,
    ).toBe(1);

    const extraScore = scoreBudgetCreateContent(
      JSON.stringify(fixture.cases[0].expected.response),
      fixtureCase,
    );
    expect(
      extraScore.metrics.find(
        (metric) => metric.metricId === 'flow_fact_accuracy',
      )?.value,
    ).toBe(0);
    expect(
      scoreBudgetCreateContent('not json', fixtureCase).contractValid,
    ).toBe(false);
  });
});

describe('budget-analyze objective benchmark', () => {
  it('scores new, update, removal, Plaid protection, and abstention cases', async () => {
    const fixture = await loadBudgetAnalyzeFixtures();
    const requests: CapturedRequest[] = [];
    const provider = createFixtureProvider((messages) => {
      const prompt = messages.map((message) => message.content).join('\n');
      const fixtureCase = fixture.cases.find((candidate) =>
        prompt.includes(candidate.input.budgetFlows[0]?.name ?? '(no flows)'),
      );
      if (!fixtureCase) throw new Error('No matching budget-analyze fixture');
      return JSON.stringify(fixtureCase.expected.response);
    }, requests);

    const result = await runBudgetAnalyzeBenchmark({
      provider,
      fixture,
      runId: 'budget-analyze-fixture-run',
    });

    expect(result.runs).toHaveLength(
      fixture.cases.length * BENCHMARK_MODELS.length,
    );
    expect(result.runs.every((run) => run.passed)).toBe(true);
    expect(result.metrics.every((metric) => metric.value === 1)).toBe(true);
    expect(
      requests.every((request) => request.config?.responseSchema === undefined),
    ).toBe(true);
  });

  it('rejects invalid Flow IDs and fails stale but schema-valid references', async () => {
    const fixture = await loadBudgetAnalyzeFixtures();
    const fixtureCase = fixture.cases[0];
    const invalid = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    invalid.updates[0].flowId = 'not-a-uuid';
    const invalidScore = scoreBudgetAnalyzeContent(
      JSON.stringify(invalid),
      fixtureCase,
    );
    expect(invalidScore.contractValid).toBe(false);

    const stale = JSON.parse(
      JSON.stringify(fixtureCase.expected.response),
    ) as typeof fixtureCase.expected.response;
    stale.updates[0].flowId = '77777777-7777-4777-8777-777777777777';
    const staleScore = scoreBudgetAnalyzeContent(
      JSON.stringify(stale),
      fixtureCase,
    );
    const referenceMetric = staleScore.metrics.find(
      (metric) => metric.metricId === 'valid_flow_references',
    );
    expect(staleScore.contractValid).toBe(true);
    expect(referenceMetric).toMatchObject({ value: 0, passed: false });
    expect(scoreBudgetAnalyzeContent('{', fixtureCase).contractValid).toBe(
      false,
    );
  });

  it('preserves invalid and failed provider rows and validates repetitions', async () => {
    const fixture = await loadBudgetAnalyzeFixtures();
    const requests: CapturedRequest[] = [];
    const invalidProvider = createFixtureProvider(() => '{', requests);
    const invalidResult = await runBudgetAnalyzeBenchmark({
      provider: invalidProvider,
      fixture,
      runId: 'invalid-contract-run',
      models: [{ modelId: 'gemini-3.5-flash', baseline: true }],
    });
    expect(invalidResult.runs.every((run) => run.status === 'invalid')).toBe(
      true,
    );
    expect(
      invalidResult.runs.every((run) => run.error_class === 'contract_invalid'),
    ).toBe(true);

    const failedProvider = createFixtureProvider(() => {
      throw new Error('provider unavailable');
    }, requests);
    const failedResult = await runBudgetAnalyzeBenchmark({
      provider: failedProvider,
      fixture,
      runId: 'failed-provider-run',
      models: [{ modelId: 'gemini-3.5-flash', baseline: true }],
    });
    expect(failedResult.runs.every((run) => run.status === 'failed')).toBe(
      true,
    );
    expect(failedResult.metrics.every((metric) => metric.value === 0)).toBe(
      true,
    );
    await expect(
      runBudgetAnalyzeBenchmark({
        provider: invalidProvider,
        fixture,
        runId: 'invalid-repetitions-run',
        repetitions: 0,
      }),
    ).rejects.toThrow('positive integer');
  });
});

describe('objective score denominators', () => {
  it('defines empty, missing-prediction, and extra-prediction precision/recall', () => {
    expect(calculatePrecisionRecall([], [])).toMatchObject({
      precision: 1,
      recall: 1,
    });
    expect(calculatePrecisionRecall([], ['expected'])).toMatchObject({
      precision: 0,
      recall: 0,
    });
    expect(calculatePrecisionRecall(['extra'], [])).toMatchObject({
      precision: 0,
      recall: 0,
    });
    expect(calculatePrecisionRecall(['same', 'same'], ['same'])).toMatchObject({
      truePositives: 1,
      actualCount: 2,
      expectedCount: 1,
      precision: 0.5,
      recall: 1,
    });
    expect(meanObjectiveMetrics([])).toBe(0);
  });
});

describe('deterministic transaction-matcher preservation benchmark', () => {
  it('reproduces production ambiguity, oldest-event, duplicate, and account outputs', async () => {
    const fixture = await loadTransactionMatchFixtures();
    const result = runDeterministicTransactionBenchmark({
      fixture,
      runId: 'deterministic-fixture-run',
    });

    expect(result.runs).toHaveLength(fixture.cases.length);
    expect(result.runs.every((run) => run.model_id === 'deterministic')).toBe(
      true,
    );
    expect(
      result.runs.every((run) => run.executor_type === 'deterministic'),
    ).toBe(true);
    expect(result.runs.every((run) => run.calculated_cost_microusd === 0)).toBe(
      true,
    );
    expect(result.runs.every((run) => run.passed)).toBe(true);
    expect(findMetric(result.metrics, 'duplicate_suppression')).toBe(1);
    const abstentionMetrics = result.metrics.filter(
      (metric) => metric.case_id === 'ambiguous-merchant-abstention',
    );
    expect(findMetric(abstentionMetrics, 'match_precision')).toBe(1);
    expect(findMetric(abstentionMetrics, 'match_recall')).toBe(1);
  });
});
