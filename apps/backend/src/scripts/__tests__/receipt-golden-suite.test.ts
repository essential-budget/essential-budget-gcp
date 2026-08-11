/**
 * The receipt golden suite driven END TO END, over a throwaway corpus.
 *
 * `receipt-golden-runner.test.ts` covers the pieces (scoring, thresholds,
 * baseline recording, one fixture's evaluation). This file covers the run
 * itself: what the corpus scanner finds, how per-fixture outcomes aggregate
 * into the single reported number, and what the command line exits with.
 * None of that is reachable in production without a paid provider call, so
 * the corpus directory and the parser are handed in instead.
 */
import { describe, expect, it } from 'bun:test';
import { mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  runReceiptGoldenCli,
  type ReceiptGoldenRunOptions,
  type ReceiptIdentityExpectation,
  type ReceiptParseGoldenReport,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import {
  fakeReceiptParser,
  fixtureExpectation,
  fixtureParse,
  type FakeReceiptParser,
  HUMMUS_LINE,
  TOWELS_LINE,
} from './helpers/fake-receipt-parser';
import type { LiveReceiptParseGuardOptions } from '../../../scripts/lib/live-receipt-parse';

/**
 * An environment the live guard accepts. It is a plain object, never
 * `process.env`, so the guard's real refusals (CI, the test AI mock, a missing
 * key) stay in force for the actual command while this run stays hermetic. No
 * provider is loaded either way: the runner factory below replaces it.
 */
const LIVE_ENVIRONMENT: Record<string, string | undefined> = {
  RECEIPT_PARSE_LIVE_PROVIDER: '1',
  GEMINI_API_KEY: 'unused-test-key',
  NODE_ENV: 'development',
};

/** The one answer the fake parser gives to every fixture in the corpus. */
const CORPUS_PARSE = fixtureParse([HUMMUS_LINE, TOWELS_LINE]);

const ALPHA = 'alpha-identity';
const BETA = 'beta-wrong-merchant';
const GAMMA = 'gamma-invoice';

/**
 * Three fixtures, one of each shape the suite has to handle: an image that
 * asserts identity and is answered correctly, an image whose exact
 * expectation the answer misses, and a PDF. Alpha also carries a second
 * image, which is how a long receipt is photographed in segments.
 */
const CORPUS: Record<string, string> = {
  [`${ALPHA}.jpg`]: 'alpha-first-image-bytes',
  [`${ALPHA}.seg1.jpg`]: 'alpha-second-image-bytes',
  [`${ALPHA}.expected.json`]: JSON.stringify(
    fixtureExpectation({ upc: 1, quantity: 1 }),
  ),
  [`${BETA}.jpg`]: 'beta-image-bytes',
  [`${BETA}.expected.json`]: JSON.stringify({ merchant: 'Other Store' }),
  [`${GAMMA}.pdf`]: 'gamma-pdf-bytes',
  [`${GAMMA}.expected.json`]: JSON.stringify({ merchant: 'Test Store' }),
};

type SuiteRun = {
  exitCode: number;
  report: ReceiptParseGoldenReport | undefined;
  errors: string[];
  parser: FakeReceiptParser;
  runnerCalls: Array<{
    guard: LiveReceiptParseGuardOptions;
    model: string | undefined;
  }>;
};

async function withCorpus(
  files: Record<string, string>,
  run: (dir: string) => Promise<void>,
): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'receipt-golden-suite-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      await writeFile(join(dir, name), content);
    }
    await run(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/**
 * Runs the command line the way the shell does, but against `dir` and the
 * fake parser. The absent second directory is the real shape: `golden-local/`
 * is gitignored and missing on most machines, so the scanner must skip it.
 */
async function runSuite(
  dir: string,
  argv: string[],
  environment: Record<string, string | undefined> = {},
  parsed: Record<string, unknown> | null = CORPUS_PARSE,
): Promise<SuiteRun> {
  const parser = fakeReceiptParser(parsed);
  const runnerCalls: SuiteRun['runnerCalls'] = [];
  const reports: string[] = [];
  const errors: string[] = [];
  const options: ReceiptGoldenRunOptions = {
    goldenDirs: [dir, join(dir, 'golden-local-that-does-not-exist')],
    createRunner: async (guard, runnerOptions) => {
      runnerCalls.push({ guard, model: runnerOptions.model });
      return parser;
    },
    writeReport: (text) => reports.push(text),
    writeError: (text) => errors.push(text),
  };
  const exitCode = await runReceiptGoldenCli(
    argv,
    { ...LIVE_ENVIRONMENT, ...environment },
    options,
  );
  expect(reports.length).toBeLessThanOrEqual(1);
  return {
    exitCode,
    report: reports[0]
      ? (JSON.parse(reports[0]) as ReceiptParseGoldenReport)
      : undefined,
    errors,
    parser,
    runnerCalls,
  };
}

function decode(base64: string): string {
  return Buffer.from(base64, 'base64').toString('utf8');
}

describe('receipt golden suite run', () => {
  it('aggregates every fixture it found into one report and fails on any miss', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(dir, ['--live']);

      // Three fixtures, not four: `alpha.seg1.jpg` is a second photo OF alpha,
      // never a fixture of its own.
      expect(run.report?.fixtureCount).toBe(3);
      expect(run.parser.calls).toBe(3);
      expect(run.report?.passedFixtureCount).toBe(2);
      expect(run.report?.failedFixtureCount).toBe(1);
      // Only alpha asserts identity; the reported rate must not be diluted by
      // the two fixtures that say nothing about it.
      expect(run.report?.identityFixtureCount).toBe(1);
      expect(run.report?.filterApplied).toBe(false);
      expect(run.report?.mismatchCounts).toEqual({
        fixture_definition: 0,
        fixture_read: 0,
        provider_or_schema: 0,
        top_level_field: 1,
        confidence_floor: 0,
        line_item_count: 0,
        missing_line_item: 0,
        line_item_field: 0,
        identity_threshold: 0,
        brand_conflict: 0,
      });
      expect(run.report?.identityAccuracy).toEqual({
        upc: { scored: 2, matched: 2, accuracy: 1 },
        name: { scored: 0, matched: 0, accuracy: null },
        canonicalProduct: { scored: 0, matched: 0, accuracy: null },
        quantity: { scored: 2, matched: 2, accuracy: 1 },
      });
      // One failed fixture fails the run, whatever the identity rate was.
      expect(run.exitCode).toBe(1);

      // The parser was built once, after the guard, and got the whole corpus:
      // both of alpha's images together, and the PDF as a PDF.
      expect(run.runnerCalls).toHaveLength(1);
      expect(run.runnerCalls[0]?.guard.liveRequested).toBe(true);
      expect(run.runnerCalls[0]?.model).toBeUndefined();
      const alpha = run.parser.inputs.find(
        (input) =>
          input.kind === 'image' &&
          decode(input.imageBase64) === 'alpha-first-image-bytes',
      );
      expect(
        alpha?.kind === 'image'
          ? alpha.additionalImagesBase64.map(decode)
          : undefined,
      ).toEqual(['alpha-second-image-bytes']);
      const gamma = run.parser.inputs.find((input) => input.kind === 'pdf');
      expect(gamma?.kind === 'pdf' ? decode(gamma.pdfBase64) : undefined).toBe(
        'gamma-pdf-bytes',
      );
    });
  });

  it('evaluates only the filtered fixtures and passes when they all hold', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(dir, ['--live'], {
        RECEIPT_PARSE_FILTER: 'alpha',
      });

      expect(run.report?.filterApplied).toBe(true);
      expect(run.report?.fixtureCount).toBe(1);
      expect(run.report?.passedFixtureCount).toBe(1);
      expect(run.parser.calls).toBe(1);
      expect(run.exitCode).toBe(0);
    });
  });

  it('fails a run whose measured identity fell below the recorded floor', async () => {
    await withCorpus(CORPUS, async (dir) => {
      // The paper-towel line is gone: dropped, or merged into the line above
      // it. Every other expectation alpha makes still holds, so the ONLY thing
      // that can fail this run is the identity rate it measured.
      const run = await runSuite(
        dir,
        ['--live'],
        { RECEIPT_PARSE_FILTER: 'alpha' },
        fixtureParse([HUMMUS_LINE]),
      );

      expect(run.report?.mismatchCounts.identity_threshold).toBe(2);
      expect(run.report?.mismatchCounts.top_level_field).toBe(0);
      expect(run.report?.failedFixtureCount).toBe(1);
      expect(run.report?.identityAccuracy.quantity).toEqual({
        scored: 2,
        matched: 1,
        accuracy: 0.5,
      });
      expect(run.exitCode).toBe(1);
    });
  });

  it('refuses to record floors weaker than the ones already recorded', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(
        dir,
        ['--live', '--record-baseline'],
        { RECEIPT_PARSE_FILTER: 'alpha' },
        fixtureParse([HUMMUS_LINE]),
      );

      // End to end, through the CLI: this half-right run measures 0.5 against
      // floors of 1. Recording it would have replaced those floors with 0.5
      // and exited 0, and since a recording run is otherwise not judged, the
      // weakened bar is all that would have survived.
      expect(run.exitCode).toBe(1);
      expect(run.report?.mismatchCounts.identity_threshold).toBe(2);
      const untouched = (
        JSON.parse(
          await readFile(join(dir, `${ALPHA}.expected.json`), 'utf8'),
        ) as { identity: ReceiptIdentityExpectation }
      ).identity;
      expect(untouched.thresholds).toEqual({ upc: 1, quantity: 1 });
    });
  });

  it('records the measured floors back into a fixture that has none', async () => {
    await withCorpus(
      {
        ...CORPUS,
        [`${ALPHA}.expected.json`]: JSON.stringify(
          fixtureExpectation(undefined),
        ),
      },
      async (dir) => {
        const run = await runSuite(
          dir,
          ['--live', '--record-baseline'],
          { RECEIPT_PARSE_FILTER: 'alpha' },
          fixtureParse([HUMMUS_LINE]),
        );

        // Nothing recorded means nothing to regress against, so this run
        // establishes the bar rather than being judged against it.
        expect(run.exitCode).toBe(0);
        const recorded = (
          JSON.parse(
            await readFile(join(dir, `${ALPHA}.expected.json`), 'utf8'),
          ) as { identity: ReceiptIdentityExpectation }
        ).identity;
        expect(recorded.thresholds).toEqual({ upc: 0.5, quantity: 0.5 });
        expect(recorded.measuredModel).toBe(run.parser.model);
      },
    );
  });

  it('reports an empty corpus as a failure and never builds a parser', async () => {
    await withCorpus({}, async (dir) => {
      const run = await runSuite(dir, ['--live']);

      expect(run.report?.fixtureCount).toBe(0);
      expect(run.report?.identityFixtureCount).toBe(0);
      expect(run.report?.identityAccuracy.upc).toEqual({
        scored: 0,
        matched: 0,
        accuracy: null,
      });
      // A suite that measured nothing has not passed: it never ran.
      expect(run.exitCode).toBe(1);
      // And it must not have paid for a provider it had nothing to ask.
      expect(run.runnerCalls).toEqual([]);
    });
  });

  it('passes a pinned model through to the parser it builds', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(dir, ['--live', '--model=gemini-3.6-flash']);

      expect(run.runnerCalls[0]?.model).toBe('gemini-3.6-flash');
    });
  });

  it('exits 2 with one aggregate line when the run cannot start', async () => {
    await withCorpus(CORPUS, async (dir) => {
      for (const [argv, environment] of [
        [['--live'], { CI: 'true' }],
        [['--live'], { GEMINI_API_KEY: undefined }],
        [['--live', '--live'], {}],
        [['--not-an-argument'], {}],
      ] as Array<[string[], Record<string, string | undefined>]>) {
        const run = await runSuite(dir, argv, environment);

        expect(run.exitCode).toBe(2);
        // One aggregate line, and nothing of the provider's or the fixture's:
        // no stack, no message, no fixture name.
        expect(run.errors).toEqual([
          '{"schemaVersion":1,"suite":"receipt-parse-fidelity","status":"error"}\n',
        ]);
        expect(run.report).toBeUndefined();
        expect(run.runnerCalls).toEqual([]);
        expect(run.parser.calls).toBe(0);
      }
    });
  });
});
