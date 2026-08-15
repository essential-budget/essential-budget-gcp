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
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'fs/promises';
import { tmpdir } from 'os';
import { join } from 'path';
import {
  runReceiptGoldenCli,
  type ReceiptGoldenRunOptions,
  type ReceiptIdentityConvergenceReport,
  type ReceiptIdentityDiagnoseReport,
  type ReceiptIdentityExpectation,
  type ReceiptParseGoldenReport,
} from '../../../../../scripts/testing/receipt-golden/run-golden-receipts';
import {
  fakeReceiptParser,
  fixtureExpectation,
  fixtureParse,
  sequencedReceiptParser,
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
  /** The same report before it is read as one shape: `--converge` writes another. */
  rawReport: unknown;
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
  parserOverride?: FakeReceiptParser,
  /** A second corpus directory, standing in for gitignored `golden-local/`. */
  privateDir?: string,
): Promise<SuiteRun> {
  const parser = parserOverride ?? fakeReceiptParser(parsed);
  const runnerCalls: SuiteRun['runnerCalls'] = [];
  const reports: string[] = [];
  const errors: string[] = [];
  const options: ReceiptGoldenRunOptions = {
    goldenDirs: [
      dir,
      privateDir ?? join(dir, 'golden-local-that-does-not-exist'),
    ],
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
    rawReport: reports[0] ? (JSON.parse(reports[0]) as unknown) : undefined,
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
        brand: { scored: 0, matched: 0, accuracy: null },
        canonicalProduct: { scored: 0, matched: 0, accuracy: null },
        quantity: { scored: 2, matched: 2, accuracy: 1 },
        unit: { scored: 0, matched: 0, accuracy: null },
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

describe('receipt identity re-measurement run (--converge)', () => {
  /** The parse alpha gets on run `n`, with run 3 dropping the towels line. */
  const RUN_SEQUENCE = Array.from({ length: 12 }, (_, index) =>
    index === 2
      ? fixtureParse([HUMMUS_LINE])
      : fixtureParse([HUMMUS_LINE, TOWELS_LINE]),
  );

  function convergeReport(run: SuiteRun): ReceiptIdentityConvergenceReport {
    return run.rawReport as ReceiptIdentityConvergenceReport;
  }

  async function readIdentity(
    dir: string,
  ): Promise<ReceiptIdentityExpectation> {
    return (
      JSON.parse(
        await readFile(join(dir, `${ALPHA}.expected.json`), 'utf8'),
      ) as { identity: ReceiptIdentityExpectation }
    ).identity;
  }

  it('runs until the worst case settles, then pins the floors from it once', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(
        dir,
        ['--live', '--converge'],
        { RECEIPT_PARSE_FILTER: 'alpha' },
        null,
        sequencedReceiptParser(RUN_SEQUENCE),
      );

      const report = convergeReport(run);
      // Run 1 sets both minima, run 3 sets new ones, and runs 4, 5 and 6 set
      // none: three flat runs after the last minimum moved, past the floor of
      // five.
      expect(report.runCount).toBe(6);
      expect(report.stopReason).toBe('converged');
      expect(report.parseCallCount).toBe(6);
      expect(run.parser.calls).toBe(6);
      expect(report.recordedFixtureCount).toBe(1);
      expect(report.refusedFixtureCount).toBe(0);
      expect(run.exitCode).toBe(0);

      // What was pinned is the WORST run, not the last one and not the best.
      const recorded = await readIdentity(dir);
      expect(recorded.thresholds).toEqual({ upc: 0.5, quantity: 0.5 });
      expect(recorded.measured).toEqual({ upc: 0.5, quantity: 0.5 });
      expect(recorded.measuredRuns).toBe(6);
      expect(report.worstCaseAccuracy.upc).toEqual({
        scored: 2,
        matched: 1,
        accuracy: 0.5,
      });
      // Both floors came down, from a 1.00 each written by a single draw.
      expect(report.loweredFloorCount).toBe(2);
      // And no pass was judged on the way: a re-measurement that failed on the
      // floors it exists to replace could never run to the end.
      expect(report.mismatchCounts.identity_threshold).toBe(0);
      // The run that PINS a floor is also the run that can say what the floor
      // is made of: 0.5 on both fields is the second expected line, missing in
      // one run of the six (D-076).
      expect(report.fixtures).toEqual([
        {
          fixture: ALPHA,
          assertionCount: 4,
          missed: [
            { line: 1, field: 'upc', runs: 6, missed: 1 },
            { line: 1, field: 'quantity', runs: 6, missed: 1 },
          ],
        },
      ]);
    });
  });

  it('pays only for the fixtures that carry a floor', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(
        dir,
        ['--live', '--converge'],
        {},
        null,
        sequencedReceiptParser([fixtureParse([HUMMUS_LINE, TOWELS_LINE])]),
      );

      // Three fixtures in the corpus, one of which asserts identity. The other
      // two measure money, which carries no floor and takes no part in the
      // stopping rule, so a run of 5 costs 5 calls and not 15.
      const report = convergeReport(run);
      expect(report.fixtureCount).toBe(1);
      expect(report.runCount).toBe(5);
      expect(run.parser.calls).toBe(5);
      expect(report.stopReason).toBe('converged');
    });
  });

  it('refuses to pin a floor the runs never measured, and writes nothing', async () => {
    // A floor on a field the fixture asserts on no line cannot be shown to
    // have held by any number of runs, so it fails closed: the run reports the
    // refusal and the recorded floors are left exactly as they were.
    const orphanFloor = {
      ...fixtureExpectation({ upc: 1, name: 0.75 }),
    };
    await withCorpus(
      { ...CORPUS, [`${ALPHA}.expected.json`]: JSON.stringify(orphanFloor) },
      async (dir) => {
        const run = await runSuite(
          dir,
          ['--live', '--converge'],
          { RECEIPT_PARSE_FILTER: 'alpha' },
          null,
          sequencedReceiptParser(RUN_SEQUENCE),
        );

        const report = convergeReport(run);
        expect(report.refusedFixtureCount).toBe(1);
        expect(report.recordedFixtureCount).toBe(0);
        expect(run.exitCode).toBe(1);
        const untouched = await readIdentity(dir);
        expect(untouched.thresholds).toEqual({ upc: 1, name: 0.75 });
        expect(untouched.measuredRuns).toBeUndefined();
      },
    );
  });

  it('leaves out a fixture whose expectation cannot be read, and pays for none of it', async () => {
    // A re-measurement multiplies every fixture by every run, so a fixture
    // nothing can be read from must not be paid for five times over. The
    // normal run is what reports it as a broken fixture; this one skips it.
    await withCorpus(
      {
        ...CORPUS,
        'delta-unreadable.jpg': 'delta-image-bytes',
        'delta-unreadable.expected.json': '{ not json',
      },
      async (dir) => {
        const run = await runSuite(
          dir,
          ['--live', '--converge'],
          {},
          null,
          sequencedReceiptParser([fixtureParse([HUMMUS_LINE, TOWELS_LINE])]),
        );

        const report = convergeReport(run);
        expect(report.fixtureCount).toBe(1);
        expect(report.runCount).toBe(5);
        expect(run.parser.calls).toBe(5);
        expect(report.mismatchCounts.fixture_definition).toBe(0);
      },
    );
  });

  it('reports a corpus with no floors to re-measure instead of pretending it ran', async () => {
    await withCorpus(
      {
        [`${BETA}.jpg`]: 'beta-image-bytes',
        [`${BETA}.expected.json`]: JSON.stringify({ merchant: 'Test Store' }),
      },
      async (dir) => {
        const run = await runSuite(dir, ['--live', '--converge']);

        const report = convergeReport(run);
        expect(report.stopReason).toBe('no_fixtures');
        expect(report.runCount).toBe(0);
        expect(report.parseCallCount).toBe(0);
        expect(run.exitCode).toBe(1);
        expect(run.parser.calls).toBe(0);
      },
    );
  });
});

describe('which assertion missed, and how often (--diagnose, D-076)', () => {
  /** Alpha's parse per run: run 2 of 3 loses the paper-towel line. */
  const RUN_SEQUENCE = [
    fixtureParse([HUMMUS_LINE, TOWELS_LINE]),
    fixtureParse([HUMMUS_LINE]),
    fixtureParse([HUMMUS_LINE, TOWELS_LINE]),
  ];

  function diagnoseReport(run: SuiteRun): ReceiptIdentityDiagnoseReport {
    return run.rawReport as ReceiptIdentityDiagnoseReport;
  }

  it('runs the identity fixtures the given number of times and names what missed', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(
        dir,
        ['--live', '--diagnose=3'],
        { RECEIPT_PARSE_FILTER: 'alpha' },
        null,
        sequencedReceiptParser(RUN_SEQUENCE),
      );

      const report = diagnoseReport(run);
      expect(report.mode).toBe('diagnose');
      expect(report.runCount).toBe(3);
      expect(report.fixtureCount).toBe(1);
      expect(report.parseCallCount).toBe(3);
      expect(run.parser.calls).toBe(3);
      // WHICH line, and in how many runs. A floor would have said 0.5 and
      // named neither.
      expect(report.fixtures).toEqual([
        {
          fixture: ALPHA,
          assertionCount: 4,
          missed: [
            { line: 1, field: 'upc', runs: 3, missed: 1 },
            { line: 1, field: 'quantity', runs: 3, missed: 1 },
          ],
        },
      ]);
      // The rate over ALL the runs, which is the number a floor cannot report:
      // 5 of 6 here, against a worst case of 0.5 that a floor would pin.
      expect(report.identityAccuracy.upc).toEqual({
        scored: 6,
        matched: 5,
        accuracy: 0.8333,
      });
      expect(run.exitCode).toBe(0);
    });
  });

  it('judges nothing and records nothing, whatever it measured', async () => {
    await withCorpus(CORPUS, async (dir) => {
      const run = await runSuite(
        dir,
        ['--live', '--diagnose=3'],
        { RECEIPT_PARSE_FILTER: 'alpha' },
        null,
        sequencedReceiptParser(RUN_SEQUENCE),
      );

      // Alpha's floors are 1.00 and one run of the three measured 0.5, so a
      // judging run would have failed and a recording one would have written
      // the weaker bar. A diagnosis does neither: it is the command an
      // operator reaches for while a number looks wrong, and it must not be
      // able to move the bar it looked wrong against.
      expect(diagnoseReport(run).mismatchCounts.identity_threshold).toBe(0);
      const untouched = (
        JSON.parse(
          await readFile(join(dir, `${ALPHA}.expected.json`), 'utf8'),
        ) as { identity: ReceiptIdentityExpectation }
      ).identity;
      expect(untouched.thresholds).toEqual({ upc: 1, quantity: 1 });
      expect(untouched.measuredAt).toBe('2026-08-09');
      expect(untouched.measuredRuns).toBeUndefined();
    });
  });

  it('measures a private fixture without ever naming it', async () => {
    await withCorpus(CORPUS, async (dir) => {
      // `golden-local/` is gitignored because a personal receipt carries
      // addresses, account numbers and card digits - and the operator names
      // those files themselves. So a private fixture is measured and counted,
      // and never named or detailed.
      const privateDir = join(dir, 'private-corpus');
      await mkdir(privateDir);
      await writeFile(
        join(privateDir, 'delta-personal.jpg'),
        'delta-image-bytes',
      );
      await writeFile(
        join(privateDir, 'delta-personal.expected.json'),
        JSON.stringify(fixtureExpectation({ upc: 1, quantity: 1 })),
      );

      const run = await runSuite(
        dir,
        ['--live', '--diagnose=2'],
        {},
        null,
        sequencedReceiptParser(RUN_SEQUENCE),
        privateDir,
      );

      const report = diagnoseReport(run);
      expect(report.fixtureCount).toBe(2);
      expect(report.parseCallCount).toBe(4);
      expect(report.fixtures.map((fixture) => fixture.fixture)).toEqual([
        ALPHA,
      ]);
      expect(JSON.stringify(report.fixtures)).not.toContain('delta');
      // And it was measured, not skipped: the rate covers both fixtures.
      expect(report.identityAccuracy.upc.scored).toBe(8);
    });
  });

  it('reports a corpus with no identity fixtures instead of pretending it ran', async () => {
    await withCorpus(
      {
        [`${BETA}.jpg`]: 'beta-image-bytes',
        [`${BETA}.expected.json`]: JSON.stringify({ merchant: 'Test Store' }),
      },
      async (dir) => {
        const run = await runSuite(dir, ['--live', '--diagnose']);

        const report = diagnoseReport(run);
        expect(report.fixtureCount).toBe(0);
        expect(report.runCount).toBe(0);
        expect(report.parseCallCount).toBe(0);
        expect(run.parser.calls).toBe(0);
        expect(run.exitCode).toBe(1);
      },
    );
  });
});
