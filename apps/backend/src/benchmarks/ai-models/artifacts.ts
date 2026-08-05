import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { format } from 'prettier';
import { z } from 'zod';
import { serializeCsvRows, type CsvPrimitive } from './csv';
import { hashBenchmarkContract } from './hash';
import type { PublicBenchmarkExport } from './public-export';
import type { BenchmarkSelection } from './selection';
import { BenchmarkSelectionSchema } from './selection';
import {
  BenchmarkMetricRowSchema,
  BenchmarkRunRowSchema,
  BenchmarkSummaryRowSchema,
  type BenchmarkMetricRow,
  type BenchmarkRunRow,
  type BenchmarkSummaryRow,
} from './schemas';

function csvRecord(row: Record<string, unknown>): Record<string, CsvPrimitive> {
  return Object.fromEntries(
    Object.entries(row).map(([key, value]) => {
      if (
        typeof value !== 'string' &&
        typeof value !== 'number' &&
        typeof value !== 'boolean' &&
        value !== null
      ) {
        throw new Error(`Non-tabular benchmark value in ${key}`);
      }
      return [key, value];
    }),
  );
}

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, { mode: 0o600 });
}

export async function writePrivateBenchmarkArtifacts(input: {
  directory: string;
  runs: readonly BenchmarkRunRow[];
  metrics: readonly BenchmarkMetricRow[];
  summary: readonly BenchmarkSummaryRow[];
  selections: readonly BenchmarkSelection[];
}): Promise<void> {
  // Serialize EVERYTHING before the first write starts. csvRecord throws on
  // non-tabular values; when that throw happened inside the same Promise.all
  // as the JSON writes, the rejection settled the Promise.all and ABANDONED
  // the in-flight writes, whose later failures (for example ENOENT once a
  // caller cleaned up the directory) surfaced as unhandled rejections in
  // whatever context ran next. That orphan was the last intermittent CI
  // failure in D-035's trail. Validation must finish before I/O begins.
  const runsCsv = serializeCsvRows(
    Object.keys(BenchmarkRunRowSchema.shape),
    input.runs.map((row) => csvRecord(row)),
  );
  const metricsCsv = serializeCsvRows(
    Object.keys(BenchmarkMetricRowSchema.shape),
    input.metrics.map((row) => csvRecord(row)),
  );
  const summaryCsv = serializeCsvRows(
    Object.keys(BenchmarkSummaryRowSchema.shape),
    input.summary.map((row) => csvRecord(row)),
  );
  await mkdir(input.directory, { recursive: true, mode: 0o700 });
  // allSettled so a failing write can never orphan its siblings mid-flight;
  // the first failure still propagates to the caller.
  const results = await Promise.allSettled([
    writeJson(join(input.directory, 'runs.json'), input.runs),
    writeJson(join(input.directory, 'metrics.json'), input.metrics),
    writeJson(join(input.directory, 'summary.json'), input.summary),
    writeJson(join(input.directory, 'selection.json'), input.selections),
    writeFile(join(input.directory, 'runs.csv'), runsCsv, { mode: 0o600 }),
    writeFile(join(input.directory, 'metrics.csv'), metricsCsv, {
      mode: 0o600,
    }),
    writeFile(join(input.directory, 'summary.csv'), summaryCsv, {
      mode: 0o600,
    }),
  ]);
  const firstFailure = results.find(
    (result): result is PromiseRejectedResult => result.status === 'rejected',
  );
  if (firstFailure) {
    throw firstFailure.reason;
  }
}

export async function validatePrivateBenchmarkArtifacts(
  directory: string,
): Promise<void> {
  await readPrivateBenchmarkArtifacts(directory);
}

export interface PrivateBenchmarkArtifacts {
  runs: BenchmarkRunRow[];
  metrics: BenchmarkMetricRow[];
  summary: BenchmarkSummaryRow[];
  selections: BenchmarkSelection[];
  responseJobKeys: string[];
  responseContractHashes: ReadonlyMap<string, string>;
}

function normalizePrivateAuditMessages(messages: unknown[]): unknown[] {
  return messages.map((message) => {
    if (message === null || typeof message !== 'object') return message;
    return Object.fromEntries(
      Object.entries(message as Record<string, unknown>).map(([key, value]) => [
        key,
        key === 'imageBase64'
          ? '<image>'
          : key === 'fileBase64'
            ? '<pdf>'
            : value,
      ]),
    );
  });
}

export async function readPrivateBenchmarkArtifacts(
  directory: string,
): Promise<PrivateBenchmarkArtifacts> {
  const [runs, metrics, summary, selections, responses] = await Promise.all([
    readFile(join(directory, 'runs.json'), 'utf8'),
    readFile(join(directory, 'metrics.json'), 'utf8'),
    readFile(join(directory, 'summary.json'), 'utf8'),
    readFile(join(directory, 'selection.json'), 'utf8'),
    readFile(join(directory, 'responses.jsonl'), 'utf8'),
  ]);
  const parsedRuns = z.array(BenchmarkRunRowSchema).parse(JSON.parse(runs));
  const parsedMetrics = z
    .array(BenchmarkMetricRowSchema)
    .parse(JSON.parse(metrics));
  const parsedSummary = z
    .array(BenchmarkSummaryRowSchema)
    .parse(JSON.parse(summary));
  const parsedSelections = z
    .array(BenchmarkSelectionSchema)
    .parse(JSON.parse(selections));
  const responseAudits = responses
    .split('\n')
    .filter(Boolean)
    .map((line) =>
      z
        .object({
          job_key: z.string().min(1),
          messages: z.array(z.unknown()),
          config: z.record(z.string(), z.unknown()),
        })
        .passthrough()
        .parse(JSON.parse(line)),
    );
  const responseJobKeys = responseAudits.map((audit) => audit.job_key);
  const responseContractHashes = new Map(
    responseAudits.map((audit) => [
      audit.job_key,
      hashBenchmarkContract({
        messages: normalizePrivateAuditMessages(audit.messages),
        config: audit.config,
      }),
    ]),
  );
  const [runsCsv, metricsCsv, summaryCsv] = await Promise.all([
    readFile(join(directory, 'runs.csv'), 'utf8'),
    readFile(join(directory, 'metrics.csv'), 'utf8'),
    readFile(join(directory, 'summary.csv'), 'utf8'),
  ]);
  const expectedRunsCsv = serializeCsvRows(
    Object.keys(BenchmarkRunRowSchema.shape),
    parsedRuns.map((row) => csvRecord(row)),
  );
  const expectedMetricsCsv = serializeCsvRows(
    Object.keys(BenchmarkMetricRowSchema.shape),
    parsedMetrics.map((row) => csvRecord(row)),
  );
  const expectedSummaryCsv = serializeCsvRows(
    Object.keys(BenchmarkSummaryRowSchema.shape),
    parsedSummary.map((row) => csvRecord(row)),
  );
  if (
    runsCsv !== expectedRunsCsv ||
    metricsCsv !== expectedMetricsCsv ||
    summaryCsv !== expectedSummaryCsv
  ) {
    throw new Error('Private benchmark CSV does not reproduce its JSON rows');
  }
  return {
    runs: parsedRuns,
    metrics: parsedMetrics,
    summary: parsedSummary,
    selections: parsedSelections,
    responseJobKeys,
    responseContractHashes,
  };
}

export async function writePublicBenchmarkArtifacts(
  directory: string,
  output: PublicBenchmarkExport,
): Promise<void> {
  await mkdir(directory, { recursive: true });
  const formattedJson = await format(output.json, {
    parser: 'json',
    endOfLine: 'lf',
  });
  await Promise.all([
    writeFile(join(directory, 'latest.json'), formattedJson),
    writeFile(join(directory, 'latest-runs.csv'), output.runsCsv),
    writeFile(join(directory, 'latest-metrics.csv'), output.metricsCsv),
    writeFile(join(directory, 'latest-summary.csv'), output.summaryCsv),
  ]);
}
