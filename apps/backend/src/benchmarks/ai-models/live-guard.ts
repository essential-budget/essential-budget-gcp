export const BENCHMARK_MAX_CONCURRENCY = 4;
export const BENCHMARK_MAX_REPETITIONS = 20;

export interface BenchmarkRuntime {
  ci: boolean;
  nodeEnv: string;
  testAiMock: boolean;
  providerMode: string;
}

export interface LiveBenchmarkOptions {
  live: boolean;
  apiKey?: string;
  maxCostUsd?: number;
  concurrency?: number;
  repetitions?: number;
  runtime?: BenchmarkRuntime;
}

export interface BenchmarkCostReservation {
  maxCostMicrousd: number;
  scheduledCostMicrousd: number;
}

export function benchmarkRuntimeFromEnvironment(): BenchmarkRuntime {
  return {
    ci: process.env.CI === 'true',
    nodeEnv: process.env.NODE_ENV ?? '',
    testAiMock: process.env.TEST_AI_MOCK === 'true',
    providerMode: process.env.AI_PROVIDER ?? '',
  };
}

export function toCostMicrousd(costUsd: number): number {
  return Math.round(costUsd * 1_000_000);
}

function isBenchmarkRuntimeForbidden(runtime: BenchmarkRuntime): boolean {
  return (
    runtime.ci ||
    runtime.nodeEnv === 'test' ||
    runtime.testAiMock ||
    ['mock', 'stub', 'test'].includes(runtime.providerMode.toLowerCase())
  );
}

export function assertLiveBenchmarkAllowed(
  options: LiveBenchmarkOptions,
): BenchmarkCostReservation {
  const runtime = options.runtime ?? benchmarkRuntimeFromEnvironment();
  if (!options.live) throw new Error('Live benchmark requires --live');
  if (isBenchmarkRuntimeForbidden(runtime)) {
    throw new Error(
      'Live benchmark is disabled in CI, test, mock, and stub runtimes',
    );
  }
  if (!options.apiKey || options.apiKey.trim().length < 20) {
    throw new Error('Live benchmark requires a valid GEMINI_API_KEY');
  }
  if (!Number.isFinite(options.maxCostUsd) || (options.maxCostUsd ?? 0) <= 0) {
    throw new Error('Live benchmark requires a positive --max-cost-usd');
  }
  if (
    !Number.isInteger(options.concurrency) ||
    (options.concurrency ?? 0) < 1 ||
    (options.concurrency ?? 0) > BENCHMARK_MAX_CONCURRENCY
  ) {
    throw new Error(
      `Live benchmark concurrency must be 1-${BENCHMARK_MAX_CONCURRENCY}`,
    );
  }
  if (
    !Number.isInteger(options.repetitions) ||
    (options.repetitions ?? 0) < 1 ||
    (options.repetitions ?? 0) > BENCHMARK_MAX_REPETITIONS
  ) {
    throw new Error(
      `Live benchmark repetitions must be 1-${BENCHMARK_MAX_REPETITIONS}`,
    );
  }
  return {
    maxCostMicrousd: toCostMicrousd(options.maxCostUsd!),
    scheduledCostMicrousd: 0,
  };
}

export function reserveBenchmarkCost(
  reservation: BenchmarkCostReservation,
  estimatedCostMicrousd: number,
): BenchmarkCostReservation | null {
  if (!Number.isInteger(estimatedCostMicrousd) || estimatedCostMicrousd < 0) {
    throw new Error('Estimated benchmark cost must be non-negative microusd');
  }
  const scheduledCostMicrousd =
    reservation.scheduledCostMicrousd + estimatedCostMicrousd;
  if (scheduledCostMicrousd > reservation.maxCostMicrousd) return null;
  return { ...reservation, scheduledCostMicrousd };
}
