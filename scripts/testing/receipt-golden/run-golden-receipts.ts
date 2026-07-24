#!/usr/bin/env bun
/**
 * Real receipt parse-fidelity evaluation.
 *
 * This suite spends live-provider tokens and reads both the tracked MIT corpus
 * and the optional gitignored golden-local corpus. It therefore requires two
 * explicit live signals, never runs in CI, and emits aggregate JSON only.
 * Expected values are still compared exactly in memory.
 *
 * Usage from apps/backend:
 *   RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
 *   RECEIPT_PARSE_FILTER=diner RECEIPT_PARSE_LIVE_PROVIDER=1 bun ../../scripts/testing/receipt-golden/run-golden-receipts.ts --live
 */

import { readdir, readFile } from 'fs/promises';
import { dirname, join } from 'path';
import { fileURLToPath } from 'url';
import {
  createLiveReceiptParseRunner,
  parseLiveReceiptBenchmarkModel,
  validateLiveReceiptParseEnvironment,
  type LiveReceiptParseEnvironment,
  type LiveReceiptParseInput,
  type LiveReceiptParseRunner,
} from '../../../apps/backend/scripts/lib/live-receipt-parse';
import type { BenchmarkModelId } from '../../../apps/backend/src/benchmarks/ai-models/model-matrix';

const ROOT = dirname(fileURLToPath(import.meta.url));
const GOLDEN_DIRS = [join(ROOT, 'golden'), join(ROOT, 'golden-local')];
const RECEIPT_PARSE_LIVE_OPT_IN = 'RECEIPT_PARSE_LIVE_PROVIDER';

export type ReceiptGoldenExpectedLine = {
  lineNo: number;
  [key: string]: unknown;
};

export type ReceiptGoldenExpected = {
  minConfidence?: number;
  lineItemCount?: number;
  lineItems?: ReceiptGoldenExpectedLine[];
  [key: string]: unknown;
};

export const RECEIPT_PARSE_MISMATCH_CATEGORIES = [
  'fixture_definition',
  'fixture_read',
  'provider_or_schema',
  'top_level_field',
  'confidence_floor',
  'line_item_count',
  'missing_line_item',
  'line_item_field',
] as const;

export type ReceiptParseMismatchCategory =
  (typeof RECEIPT_PARSE_MISMATCH_CATEGORIES)[number];
export type ReceiptParseMismatchCounts = Record<
  ReceiptParseMismatchCategory,
  number
>;

type ReceiptGoldenFixture = {
  name: string;
  kind: 'image' | 'pdf';
  file: string;
  dir: string;
};

type ReceiptGoldenArguments = {
  liveRequested: boolean;
  filter: string | undefined;
  model: BenchmarkModelId | undefined;
};

export type ReceiptParseGoldenReport = {
  schemaVersion: 1;
  suite: 'receipt-parse-fidelity';
  evaluationMode: 'live';
  filterApplied: boolean;
  fixtureCount: number;
  passedFixtureCount: number;
  failedFixtureCount: number;
  mismatchCounts: ReceiptParseMismatchCounts;
};

export function parseReceiptGoldenArguments(
  argv: string[],
  environment: LiveReceiptParseEnvironment = {},
): ReceiptGoldenArguments {
  let liveRequested = false;
  let model: BenchmarkModelId | undefined;
  for (const argument of argv) {
    if (argument === '--live') {
      if (liveRequested) throw new Error('Duplicate live argument.');
      liveRequested = true;
      continue;
    }
    if (argument.startsWith('--model=')) {
      if (model !== undefined) throw new Error('Duplicate model argument.');
      model = parseLiveReceiptBenchmarkModel(argument.slice('--model='.length));
      continue;
    }
    throw new Error('Unknown receipt parse evaluation argument.');
  }
  const filter = environment.RECEIPT_PARSE_FILTER?.trim() || undefined;
  if (filter && filter.length > 200) {
    throw new Error('Receipt parse filter is too long.');
  }
  return { liveRequested, filter, model };
}

function goldenValuesMatch(
  key: string,
  expected: unknown,
  actual: unknown,
): boolean {
  if (
    key === 'merchant' &&
    typeof expected === 'string' &&
    typeof actual === 'string'
  ) {
    return actual.toUpperCase() === expected.toUpperCase();
  }
  return JSON.stringify(actual) === JSON.stringify(expected);
}

function compareReceiptGoldenLines(
  expectedLines: ReceiptGoldenExpectedLine[],
  result: Record<string, unknown>,
): ReceiptParseMismatchCategory[] {
  const mismatches: ReceiptParseMismatchCategory[] = [];
  const actualLines = Array.isArray(result.lineItems)
    ? (result.lineItems as Array<Record<string, unknown>>)
    : [];
  for (const expectedLine of expectedLines) {
    const actualLine = actualLines.find(
      (line) => line.lineNo === expectedLine.lineNo,
    );
    if (!actualLine) {
      mismatches.push('missing_line_item');
      continue;
    }
    for (const [key, expectedValue] of Object.entries(expectedLine)) {
      if (key === 'lineNo') continue;
      if (!goldenValuesMatch(key, expectedValue, actualLine[key])) {
        mismatches.push('line_item_field');
      }
    }
  }
  return mismatches;
}

/** Compares the same exact expected subset as the original golden runner. */
export function compareReceiptGoldenResult(
  expected: ReceiptGoldenExpected,
  result: Record<string, unknown>,
): ReceiptParseMismatchCategory[] {
  const mismatches: ReceiptParseMismatchCategory[] = [];
  for (const [key, expectedValue] of Object.entries(expected)) {
    if (['lineItems', 'minConfidence', 'lineItemCount'].includes(key)) continue;
    if (!goldenValuesMatch(key, expectedValue, result[key])) {
      mismatches.push('top_level_field');
    }
  }
  if (
    expected.minConfidence !== undefined &&
    (typeof result.confidence !== 'number' ||
      result.confidence < expected.minConfidence)
  ) {
    mismatches.push('confidence_floor');
  }
  if (
    expected.lineItemCount !== undefined &&
    (!Array.isArray(result.lineItems) ||
      result.lineItems.length !== expected.lineItemCount)
  ) {
    mismatches.push('line_item_count');
  }
  mismatches.push(
    ...compareReceiptGoldenLines(expected.lineItems ?? [], result),
  );
  return mismatches;
}

function createEmptyReceiptParseMismatchCounts(): ReceiptParseMismatchCounts {
  return {
    fixture_definition: 0,
    fixture_read: 0,
    provider_or_schema: 0,
    top_level_field: 0,
    confidence_floor: 0,
    line_item_count: 0,
    missing_line_item: 0,
    line_item_field: 0,
  };
}

function incrementReceiptParseMismatches(
  counts: ReceiptParseMismatchCounts,
  mismatches: ReceiptParseMismatchCategory[],
): void {
  for (const mismatch of mismatches) counts[mismatch]++;
}

async function discoverReceiptGoldenFixtures(
  filter: string | undefined,
): Promise<{
  fixtures: ReceiptGoldenFixture[];
  entriesByDir: Map<string, string[]>;
}> {
  const fixtures: ReceiptGoldenFixture[] = [];
  const entriesByDir = new Map<string, string[]>();
  for (const dir of GOLDEN_DIRS) {
    let entries: string[];
    try {
      entries = await readdir(dir);
    } catch {
      continue;
    }
    entriesByDir.set(dir, entries);
    for (const file of entries) {
      const supported =
        (file.endsWith('.jpg') && !/\.seg\d+\.jpg$/.test(file)) ||
        file.endsWith('.pdf');
      if (!supported || (filter && !file.includes(filter))) continue;
      fixtures.push({
        name: file.replace(/\.(jpg|pdf)$/, ''),
        kind: file.endsWith('.pdf') ? 'pdf' : 'image',
        file,
        dir,
      });
    }
  }
  return { fixtures, entriesByDir };
}

async function readReceiptGoldenInput(
  fixture: ReceiptGoldenFixture,
  entriesByDir: Map<string, string[]>,
): Promise<LiveReceiptParseInput> {
  if (fixture.kind === 'pdf') {
    const pdfBase64 = (
      await readFile(join(fixture.dir, fixture.file))
    ).toString('base64');
    return { kind: 'pdf', pdfBase64 };
  }
  const imageBase64 = (
    await readFile(join(fixture.dir, fixture.file))
  ).toString('base64');
  const segments = (entriesByDir.get(fixture.dir) ?? [])
    .filter(
      (file) => file.startsWith(`${fixture.name}.seg`) && file.endsWith('.jpg'),
    )
    .sort();
  const additionalImagesBase64 = await Promise.all(
    segments.map(async (segment) =>
      (await readFile(join(fixture.dir, segment))).toString('base64'),
    ),
  );
  return { kind: 'image', imageBase64, additionalImagesBase64 };
}

async function evaluateReceiptGoldenFixture(
  fixture: ReceiptGoldenFixture,
  entriesByDir: Map<string, string[]>,
  parser: LiveReceiptParseRunner,
): Promise<ReceiptParseMismatchCategory[]> {
  let expected: ReceiptGoldenExpected;
  try {
    expected = JSON.parse(
      await readFile(
        join(fixture.dir, `${fixture.name}.expected.json`),
        'utf8',
      ),
    ) as ReceiptGoldenExpected;
  } catch {
    return ['fixture_definition'];
  }
  let input: LiveReceiptParseInput;
  try {
    input = await readReceiptGoldenInput(fixture, entriesByDir);
  } catch {
    return ['fixture_read'];
  }
  const attempt = await parser.parse(input);
  if (!attempt.succeeded) return ['provider_or_schema'];
  return compareReceiptGoldenResult(
    expected,
    attempt.parsed as unknown as Record<string, unknown>,
  );
}

export function serializeReceiptParseGoldenReport(
  report: ReceiptParseGoldenReport,
): string {
  return JSON.stringify(
    {
      schemaVersion: report.schemaVersion,
      suite: report.suite,
      evaluationMode: report.evaluationMode,
      filterApplied: report.filterApplied,
      fixtureCount: report.fixtureCount,
      passedFixtureCount: report.passedFixtureCount,
      failedFixtureCount: report.failedFixtureCount,
      mismatchCounts: {
        fixture_definition: report.mismatchCounts.fixture_definition,
        fixture_read: report.mismatchCounts.fixture_read,
        provider_or_schema: report.mismatchCounts.provider_or_schema,
        top_level_field: report.mismatchCounts.top_level_field,
        confidence_floor: report.mismatchCounts.confidence_floor,
        line_item_count: report.mismatchCounts.line_item_count,
        missing_line_item: report.mismatchCounts.missing_line_item,
        line_item_field: report.mismatchCounts.line_item_field,
      },
    },
    null,
    2,
  );
}

export async function main(
  argv: string[] = process.argv.slice(2),
  environment: LiveReceiptParseEnvironment = process.env,
): Promise<number> {
  const args = parseReceiptGoldenArguments(argv, environment);
  const guard = {
    liveRequested: args.liveRequested,
    optInEnvironmentVariable: RECEIPT_PARSE_LIVE_OPT_IN,
    environment,
  };
  validateLiveReceiptParseEnvironment(guard);
  const { fixtures, entriesByDir } = await discoverReceiptGoldenFixtures(
    args.filter,
  );
  const mismatchCounts = createEmptyReceiptParseMismatchCounts();
  let passedFixtureCount = 0;
  if (fixtures.length > 0) {
    const parser = await createLiveReceiptParseRunner(guard, {
      model: args.model,
    });
    for (const fixture of fixtures) {
      const mismatches = await evaluateReceiptGoldenFixture(
        fixture,
        entriesByDir,
        parser,
      );
      if (mismatches.length === 0) passedFixtureCount++;
      incrementReceiptParseMismatches(mismatchCounts, mismatches);
    }
  }
  const report: ReceiptParseGoldenReport = {
    schemaVersion: 1,
    suite: 'receipt-parse-fidelity',
    evaluationMode: 'live',
    filterApplied: args.filter !== undefined,
    fixtureCount: fixtures.length,
    passedFixtureCount,
    failedFixtureCount: fixtures.length - passedFixtureCount,
    mismatchCounts,
  };
  process.stdout.write(`${serializeReceiptParseGoldenReport(report)}\n`);
  return fixtures.length > 0 && report.failedFixtureCount === 0 ? 0 : 1;
}

if (import.meta.main) {
  void main()
    .then((code) => {
      process.exitCode = code;
    })
    .catch(() => {
      process.stderr.write(
        '{"schemaVersion":1,"suite":"receipt-parse-fidelity","status":"error"}\n',
      );
      process.exitCode = 2;
    });
}
