export interface PrecisionRecallScore {
  truePositives: number;
  actualCount: number;
  expectedCount: number;
  precision: number;
  recall: number;
}

export interface ObjectiveMetricDefinition {
  metricId: string;
  threshold: number;
  critical: boolean;
  contributesToQuality: boolean;
}

export interface ObjectiveMetricScore extends ObjectiveMetricDefinition {
  value: number;
  passed: boolean;
}

export function normalizeFactKey(value: string): string {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function calculatePrecisionRecall(
  actualKeys: readonly string[],
  expectedKeys: readonly string[],
): PrecisionRecallScore {
  const expectedCounts = new Map<string, number>();
  for (const key of expectedKeys) {
    expectedCounts.set(key, (expectedCounts.get(key) ?? 0) + 1);
  }
  let truePositives = 0;
  for (const key of actualKeys) {
    const remaining = expectedCounts.get(key) ?? 0;
    if (remaining === 0) continue;
    truePositives += 1;
    expectedCounts.set(key, remaining - 1);
  }
  const bothEmpty = actualKeys.length === 0 && expectedKeys.length === 0;
  return {
    truePositives,
    actualCount: actualKeys.length,
    expectedCount: expectedKeys.length,
    precision: bothEmpty
      ? 1
      : actualKeys.length === 0
        ? 0
        : truePositives / actualKeys.length,
    recall: bothEmpty
      ? 1
      : expectedKeys.length === 0
        ? 0
        : truePositives / expectedKeys.length,
  };
}

export function createObjectiveMetric(
  definition: ObjectiveMetricDefinition,
  value: number,
): ObjectiveMetricScore {
  return {
    ...definition,
    value,
    passed: value >= definition.threshold,
  };
}

export function meanObjectiveMetrics(
  metrics: readonly ObjectiveMetricScore[],
): number {
  const qualityMetrics = metrics.filter(
    (metric) => metric.contributesToQuality,
  );
  if (qualityMetrics.length === 0) return 0;
  return (
    qualityMetrics.reduce((sum, metric) => sum + metric.value, 0) /
    qualityMetrics.length
  );
}
