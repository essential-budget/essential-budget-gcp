import { calculateKnownModelTokenCost } from '../../lib/config/ai-pricing.config';
import { BENCHMARK_MAX_REPETITIONS } from './live-guard';
import {
  BENCHMARK_MODELS,
  type BenchmarkModelConfig,
  type BenchmarkModelId,
} from './model-matrix';
import type { BenchmarkSelectionPolicy } from './selection-policy';
import type { StructuredFinancialContract } from './structured-financial-runner';

export interface BenchmarkMatrixJob {
  key: string;
  contract: StructuredFinancialContract;
  model: BenchmarkModelConfig;
  repetition: number;
  estimatedCostMicrousd: number;
}

export interface BenchmarkMatrixPlan {
  jobs: BenchmarkMatrixJob[];
  estimatedCostMicrousd: number;
}

const OUTPUT_TOKEN_ESTIMATES: Record<
  StructuredFinancialContract['featureId'],
  number
> = {
  'budget-create': 5000,
  'budget-analyze': 3500,
  'receipt-parse': 4000,
  'product-flow-map': 1200,
  'recipe-scan': 3000,
  // Three booleans and nothing else; the schema caps output at 256 tokens.
  'recipe-photo-review': 120,
  // Integer references plus short names/cadences per residue item.
  'receipt-budget-build': 2500,
  // A short name, three numbers and one boolean off a single package front.
  'receipt-front-of-package': 300,
  'theme-colors': 2500,
  'icon-metadata-text': 1000,
  'icon-metadata-vision': 1200,
};

function estimateInputTokens(contract: StructuredFinancialContract): number {
  return contract.messages.reduce((total, message) => {
    const textTokens = Math.ceil(message.content.length / 4);
    const imageTokens = message.imageBase64 ? 1600 : 0;
    const documentTokens = message.fileBase64 ? 3200 : 0;
    return total + textTokens + imageTokens + documentTokens;
  }, 0);
}

export function estimateBenchmarkJobCostMicrousd(
  contract: StructuredFinancialContract,
  modelId: BenchmarkModelId,
): number {
  const cost = calculateKnownModelTokenCost(
    modelId,
    estimateInputTokens(contract),
    OUTPUT_TOKEN_ESTIMATES[contract.featureId],
  );
  return Math.ceil(cost.totalCostCents * 10_000);
}

function createJobKey(
  contract: StructuredFinancialContract,
  repetition: number,
  modelId: BenchmarkModelId,
): string {
  return [
    contract.featureId,
    contract.benchmarkId,
    contract.caseId,
    repetition,
    modelId,
  ].join('\u0000');
}

export function createBenchmarkMatrixPlan(input: {
  contracts: readonly StructuredFinancialContract[];
  repetitions: number;
  policy: BenchmarkSelectionPolicy;
  modelIds?: ReadonlySet<BenchmarkModelId>;
  caseIds?: ReadonlySet<string>;
}): BenchmarkMatrixPlan {
  if (
    !Number.isInteger(input.repetitions) ||
    input.repetitions < input.policy.minimum_repetitions ||
    input.repetitions > BENCHMARK_MAX_REPETITIONS
  ) {
    throw new Error(
      `Repetitions must be ${input.policy.minimum_repetitions}-${BENCHMARK_MAX_REPETITIONS}`,
    );
  }
  const contracts = input.caseIds
    ? input.contracts.filter((contract) => input.caseIds!.has(contract.caseId))
    : [...input.contracts];
  const models = input.modelIds
    ? BENCHMARK_MODELS.filter((model) => input.modelIds!.has(model.modelId))
    : [...BENCHMARK_MODELS];
  if (models.length === 0)
    throw new Error('Model filters selected an empty matrix');
  const jobs: BenchmarkMatrixJob[] = [];
  for (const contract of contracts) {
    for (let repetition = 1; repetition <= input.repetitions; repetition += 1) {
      for (const model of models) {
        jobs.push({
          key: createJobKey(contract, repetition, model.modelId),
          contract,
          model,
          repetition,
          estimatedCostMicrousd: estimateBenchmarkJobCostMicrousd(
            contract,
            model.modelId,
          ),
        });
      }
    }
  }
  return {
    jobs,
    estimatedCostMicrousd: jobs.reduce(
      (sum, job) => sum + job.estimatedCostMicrousd,
      0,
    ),
  };
}
