import type {
  BenchmarkMetricRow,
  BenchmarkRunRow,
  BenchmarkSummaryRow,
} from './schemas';
import { BenchmarkSummaryRowSchema } from './schemas';
import type { BenchmarkSelectionPolicy } from './selection-policy';

interface AggregateValue {
  run: BenchmarkRunRow;
  metricId: string;
  metricUnit: string;
  value: number;
  threshold: number | null;
  passed: boolean;
}

interface BenchmarkStatistics {
  mean: number;
  median: number;
  standardDeviation: number;
  p95: number;
  minimum: number;
  maximum: number;
}

function roundStatistic(value: number): number {
  return Number(value.toFixed(12));
}

export function calculateBenchmarkStatistics(
  values: readonly number[],
): BenchmarkStatistics {
  if (values.length === 0) throw new Error('Cannot aggregate zero values');
  const sorted = [...values].sort((left, right) => left - right);
  const mean = sorted.reduce((sum, value) => sum + value, 0) / sorted.length;
  const middle = Math.floor(sorted.length / 2);
  const median =
    sorted.length % 2 === 0
      ? (sorted[middle - 1] + sorted[middle]) / 2
      : sorted[middle];
  const variance =
    sorted.reduce((sum, value) => sum + (value - mean) ** 2, 0) / sorted.length;
  return {
    mean: roundStatistic(mean),
    median: roundStatistic(median),
    standardDeviation: roundStatistic(Math.sqrt(variance)),
    p95: sorted[Math.max(0, Math.ceil(sorted.length * 0.95) - 1)],
    minimum: sorted[0],
    maximum: sorted.at(-1)!,
  };
}

function runMetricThreshold(
  run: BenchmarkRunRow,
  metricId: string,
  policy: BenchmarkSelectionPolicy,
): number | null {
  const featurePolicy =
    policy.features[run.feature_id as keyof typeof policy.features];
  if (!featurePolicy) return metricId === 'contract_validity' ? 1 : null;
  if (metricId === 'quality_score') return featurePolicy.minimum_quality;
  if (metricId === 'contract_validity') return 1;
  if (metricId === 'failure_rate') return featurePolicy.maximum_failure_rate;
  if (metricId === 'calculated_cost_microusd') {
    return featurePolicy.maximum_mean_cost_microusd;
  }
  if (metricId === 'critical_invariant_pass') return 1;
  return null;
}

function passesRunMetric(
  metricId: string,
  value: number,
  threshold: number | null,
): boolean {
  if (threshold === null) return true;
  if (['failure_rate', 'calculated_cost_microusd'].includes(metricId)) {
    return value <= threshold;
  }
  return value >= threshold;
}

function runAggregateValues(
  run: BenchmarkRunRow,
  criticalPassed: boolean,
  policy: BenchmarkSelectionPolicy,
): AggregateValue[] {
  const values: Array<[string, string, number]> = [
    ['quality_score', 'ratio', run.quality_score],
    ['contract_validity', 'ratio', run.contract_valid ? 1 : 0],
    ['failure_rate', 'ratio', run.status === 'success' ? 0 : 1],
    ['critical_invariant_pass', 'ratio', criticalPassed ? 1 : 0],
    ['latency_ms', 'milliseconds', run.latency_ms],
    ['calculated_cost_microusd', 'microusd', run.calculated_cost_microusd],
    ['input_tokens', 'tokens', run.input_tokens],
    ['output_tokens', 'tokens', run.output_tokens],
    ['thinking_tokens', 'tokens', run.thinking_tokens],
  ];
  return values.map(([metricId, metricUnit, value]) => {
    const threshold = runMetricThreshold(run, metricId, policy);
    return {
      run,
      metricId,
      metricUnit,
      value,
      threshold,
      passed: passesRunMetric(metricId, value, threshold),
    };
  });
}

function aggregateKey(value: AggregateValue): string {
  return [
    value.run.feature_id,
    value.run.benchmark_id,
    value.run.model_id,
    value.metricId,
  ].join('\u0000');
}

function summarizeGroup(values: AggregateValue[]): BenchmarkSummaryRow {
  const first = values[0];
  const statistics = calculateBenchmarkStatistics(
    values.map((value) => value.value),
  );
  return BenchmarkSummaryRowSchema.parse({
    suite_version: first.run.suite_version,
    dataset_version: first.run.dataset_version,
    run_id: first.run.run_id,
    feature_id: first.run.feature_id,
    benchmark_id: first.run.benchmark_id,
    model_id: first.run.model_id,
    metric_id: first.metricId,
    metric_unit: first.metricUnit,
    sample_count: values.length,
    mean: statistics.mean,
    median: statistics.median,
    standard_deviation: statistics.standardDeviation,
    p95: statistics.p95,
    minimum: statistics.minimum,
    maximum: statistics.maximum,
    pass_rate: roundStatistic(
      values.filter((value) => value.passed).length / values.length,
    ),
    threshold: first.threshold,
    eligible: values.every((value) => value.passed),
  });
}

export function aggregateBenchmarkRows(
  runs: readonly BenchmarkRunRow[],
  metrics: readonly BenchmarkMetricRow[],
  policy: BenchmarkSelectionPolicy,
): BenchmarkSummaryRow[] {
  const metricByRun = new Map<string, BenchmarkMetricRow[]>();
  for (const metric of metrics) {
    const key = `${metric.feature_id}\u0000${metric.benchmark_id}\u0000${metric.case_id}\u0000${metric.repetition}\u0000${metric.model_id}`;
    metricByRun.set(key, [...(metricByRun.get(key) ?? []), metric]);
  }
  const values: AggregateValue[] = [];
  for (const run of runs) {
    const key = `${run.feature_id}\u0000${run.benchmark_id}\u0000${run.case_id}\u0000${run.repetition}\u0000${run.model_id}`;
    const runMetrics = metricByRun.get(key) ?? [];
    values.push(
      ...runAggregateValues(
        run,
        runMetrics
          .filter((metric) => metric.critical)
          .every((metric) => metric.passed),
        policy,
      ),
      ...runMetrics.map((metric) => ({
        run,
        metricId: metric.metric_id,
        metricUnit: metric.metric_unit,
        value: metric.value,
        threshold: metric.threshold,
        passed: metric.passed,
      })),
    );
  }
  const groups = new Map<string, AggregateValue[]>();
  for (const value of values) {
    const key = aggregateKey(value);
    groups.set(key, [...(groups.get(key) ?? []), value]);
  }
  return [...groups.values()]
    .map(summarizeGroup)
    .sort((left, right) =>
      [left.feature_id, left.benchmark_id, left.model_id, left.metric_id]
        .join('\u0000')
        .localeCompare(
          [
            right.feature_id,
            right.benchmark_id,
            right.model_id,
            right.metric_id,
          ].join('\u0000'),
        ),
    );
}
