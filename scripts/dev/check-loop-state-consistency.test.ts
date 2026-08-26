/**
 * check-loop-state-consistency.test.ts - proves the run-state record checker
 * still catches the contradiction it exists for, and still stays quiet on the
 * records that are honest.
 *
 * The gate self-tests this before trusting a clean result, on the same reasoning
 * as the SQL scanner and secret-scan self-tests: a detector that quietly stops
 * matching is worse than no detector, because it reads as green. That reasoning
 * puts three obligations on this file, and it failed the last two once already:
 *
 *  1. The REAL defect, verbatim in shape: a run summary claiming every slice was
 *     "independently reviewed" fifteen lines under a Metrics table recording
 *     four of them as never checked - both as a missing derived line and as
 *     prose written beside a correct one.
 *  2. POSITIVE assertions on the live tree. Asserting only that the real log has
 *     no findings passes vacuously when nothing parsed: renaming its
 *     `## Run summary` heading, or the `Reviewer rejections` column, used to
 *     leave this suite AND the gate green. The live-tree block now asserts what
 *     was actually read, so a structural rename reddens the self-test.
 *  3. The CLI, not just the library. The gate runs the script, and the script's
 *     exit code is the whole leg; the library's permissive "unrecognized
 *     markdown" return reached that path and printed a green for a check that
 *     never ran. The CLI block spawns the real script on real files.
 *
 * Runner: bun test scripts/dev/check-loop-state-consistency.test.ts
 */
import { describe, expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkLoopStateLog,
  readRunStateLog,
  reviewClaimsIn,
} from './check-loop-state-consistency';

const SCRIPT = join(import.meta.dir, 'check-loop-state-consistency.ts');
const REAL_STATE_LOG = join(
  import.meta.dir,
  '..',
  '..',
  'docs',
  'plans',
  'loop-runs',
  'receipt-scan-accuracy-state.md',
);
const TEMPLATE = join(
  import.meta.dir,
  '..',
  '..',
  'docs',
  'core-platform',
  'development',
  'loop-state-template.md',
);

const fails = (md: string, strict = false) =>
  checkLoopStateLog(md, { strict }).filter((f) => f.level === 'fail');
const warns = (md: string, strict = false) =>
  checkLoopStateLog(md, { strict }).filter((f) => f.level === 'warn');

/** A run-state log built from parts, in the real document's shape. */
function stateLog(opts: {
  slices: Array<[id: string, status: string]>;
  metrics: Array<[id: string, review: string]>;
  summary: string[];
  processTier?: string;
}): string {
  return [
    '# Loop run state - a plan',
    '',
    ...(opts.processTier
      ? [`- **Process tier:** ${opts.processTier}`, '']
      : []),
    '## Slices',
    '',
    '| #   | Slice        | Status | Gate  | Notes |',
    '| --- | ------------ | ------ | ----- | ----- |',
    ...opts.slices.map(
      ([id, status]) => `| ${id} | does a thing | ${status} | GREEN | - |`,
    ),
    '',
    'Status legend: TODO (not started), IN-PROGRESS (executing/iterating), DONE',
    '(gate-green + checker-signed + docs), BLOCKED (needs a human).',
    '',
    '## Metrics (observability)',
    '',
    '| Slice | Gate iterations to green | Reviewer rejections | Gate result | Tokens (workflow only) |',
    '| ----- | ------------------------ | ------------------- | ----------- | ---------------------- |',
    ...opts.metrics.map(
      ([id, review]) => `| ${id} | 1 | ${review} | GREEN | - |`,
    ),
    '',
    '## Run summary (fill on COMPLETE)',
    '',
    ...opts.summary,
    '',
  ].join('\n');
}

/** Two reviewed slices, two never checked - the run this checker was born in. */
const FOUR_UNCHECKED = {
  slices: [
    ['S1', 'DONE'],
    ['S2', 'DONE'],
    ['S5', 'GATE GREEN, CHECK OWED'],
    ['S6', 'GATE GREEN, CHECK OWED'],
  ] as Array<[string, string]>,
  metrics: [
    ['S1', '2 (round 1: an unenforced invariant; round 2: a fabricated code)'],
    ['S2', '1 (round 1: the fixture asserted what the receipt does not print)'],
    ['S5', 'NONE - no independent check ever ran'],
    ['S6', 'NONE - no independent check ever ran'],
  ] as Array<[string, string]>,
};

/** The one line the Metrics table above dictates. */
const DERIVED =
  '- **Independent review coverage:** 2 of 4 slices reviewed (S1, S2); 2 never reviewed (S5, S6).';

describe('the defect this checker exists for', () => {
  test('a summary claiming every slice was reviewed, over a table recording four as never checked, FAILS', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '**Run status: NOT COMPLETE.** All four in-scope slices are built,',
        "gate-green and independently reviewed, but the plan's definition of",
        'done is not satisfied: it waits on one paid measurement.',
        '',
        '- Slices built: 4/4 in scope (S1, S2, S5, S6).',
      ],
    });
    const found = fails(md);
    // Two independent legs catch it: the derived line is missing, AND the prose
    // asserts what the table denies. Either alone would have to hold.
    expect(found).toHaveLength(2);
    expect(found[0].message).toContain('Independent review coverage');
    // The failure names the line the table dictates, so the fix is mechanical.
    expect(found[0].message).toContain(
      '2 of 4 slices reviewed (S1, S2); 2 never reviewed (S5, S6)',
    );
    expect(found[1].message).toContain('claims review coverage in prose');
    expect(found[1].message).toContain('independently reviewed');
  });

  test('the same table with the derived coverage line PASSES', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '**Run status: NOT COMPLETE**, for two independent reasons.',
        '',
        DERIVED,
      ],
    });
    expect(fails(md)).toHaveLength(0);
  });

  test('a coverage line that understates who is unreviewed FAILS', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '- **Independent review coverage:** 3 of 4 slices reviewed (S1, S2, S5); 1 never reviewed (S6).',
      ],
    });
    const found = fails(md);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('single authority');
    expect(found[0].message).toContain(
      '2 of 4 slices reviewed (S1, S2); 2 never reviewed (S5, S6)',
    );
  });

  test('a coverage line naming the right count but the wrong slices FAILS', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '- **Independent review coverage:** 2 of 4 slices reviewed (S5, S6); 2 never reviewed (S1, S2).',
      ],
    });
    expect(fails(md)).toHaveLength(1);
  });
});

/**
 * The second half of the same defect. Rounds 1 and 2 of this slice's review both
 * rejected a SUMMARY SENTENCE, not a table cell, so a leg that only recomputes
 * the derived line leaves the sentence the owner actually reads unguarded.
 */
describe('prose beside a correct derived line', () => {
  test('the exact sentence review round 2 rejected FAILS, even with the derived line right there', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '- All four in-scope slices are built, gate-green and independently reviewed.',
        DERIVED,
      ],
    });
    const found = fails(md);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('claims review coverage in prose');
    expect(found[0].message).toContain('All four in-scope slices are built');
    expect(found[0].message).toContain('S5, S6');
  });

  test('the same sentence injected into the REAL state log FAILS', () => {
    // The regression the reviewer reproduced by hand: the shipped log is clean,
    // and putting the round-2 sentence back above its derived line must redden.
    const real = readFileSync(REAL_STATE_LOG, 'utf8');
    const anchor = '- **Independent review coverage:**';
    expect(real).toContain(anchor);
    const md = real.replace(
      anchor,
      '- All nine in-scope slices are built, gate-green and independently reviewed.\n' +
        anchor,
    );
    const found = fails(md, true);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('All nine in-scope slices');
  });

  test.each([
    ['every slice has been independently reviewed'],
    ['all nine slices are checker-signed'],
    ['S5 and S6 were independently reviewed after the audit'],
    ['all four slices passed independent review'],
  ])('an over-claim phrased "%s" FAILS', (sentence) => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [`- The run is finished: ${sentence}.`, DERIVED],
    });
    expect(fails(md)).toHaveLength(1);
  });

  test.each([
    ['four slices have never been independently reviewed'],
    [
      'S5, S6, S7a and S7b were built and gated, but no reviewer looked at them',
    ],
    ['an independent review of S5 and S6 is owed before this run is complete'],
    ['S5 and S6 are gate-green with their review owed'],
    ['see "Why four slices were never independently checked" above'],
    ['the Metrics table owns which slices were independently reviewed'],
    ['every slice in this run that WAS reviewed was rejected at least once'],
  ])('naming what is still owed - "%s" - does NOT fail', (sentence) => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [`- ${sentence}.`, DERIVED],
    });
    expect(checkLoopStateLog(md)).toHaveLength(0);
  });

  test('a claim wrapped across two lines of markdown is still caught', () => {
    // Prose wraps at 80 columns; splitting the summary on newlines would hide
    // exactly the sentence that was written, which wrapped mid-claim.
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '- All four in-scope slices are built, gate-green and',
        '  independently reviewed.',
        DERIVED,
      ],
    });
    expect(fails(md)).toHaveLength(1);
  });

  test('a prose restatement WARNS rather than fails when the table records no gap', () => {
    // Nothing is contradicted, so the gate stays green; but it is still a second
    // authority beside the derived line, which is what drifted twice.
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', '0']],
      summary: [
        '- All one in-scope slices are built and independently reviewed.',
        '- **Independent review coverage:** 1 of 1 slices reviewed (S1); 0 never reviewed.',
      ],
    });
    expect(fails(md)).toHaveLength(0);
    const warned = warns(md);
    expect(warned).toHaveLength(1);
    expect(warned[0].message).toContain('single authority');
  });

  test('reviewClaimsIn reads the assertion, not the mention', () => {
    expect(
      reviewClaimsIn('All nine slices are independently reviewed.'),
    ).toHaveLength(1);
    expect(
      reviewClaimsIn('Nine slices are still awaiting an independent review.'),
    ).toHaveLength(0);
  });
});

describe('a fully reviewed run', () => {
  const reviewed = {
    slices: [
      ['S1', 'DONE'],
      ['S2', 'DONE'],
    ] as Array<[string, string]>,
    metrics: [
      ['S1', '0'],
      ['S2', '3 (round 1: ...; round 2: ...; round 3: ...)'],
    ] as Array<[string, string]>,
  };

  test('reports every slice reviewed, with no never-reviewed parenthesis', () => {
    const md = stateLog({
      ...reviewed,
      summary: [
        '- **Independent review coverage:** 2 of 2 slices reviewed (S1, S2); 0 never reviewed.',
      ],
    });
    expect(checkLoopStateLog(md)).toHaveLength(0);
  });

  test('a zero-rejection check still counts as reviewed', () => {
    // `0` is the value a clean check writes. Reading it as "not reviewed" would
    // punish exactly the slices that passed first time.
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', '0']],
      summary: [
        '- **Independent review coverage:** 1 of 1 slices reviewed (S1); 0 never reviewed.',
      ],
    });
    expect(checkLoopStateLog(md)).toHaveLength(0);
  });

  test('naming slices as never reviewed when the table records a check for all FAILS', () => {
    const md = stateLog({
      ...reviewed,
      summary: [
        '- **Independent review coverage:** 2 of 2 slices reviewed (S1, S2); 0 never reviewed (S2).',
      ],
    });
    expect(fails(md).length).toBeGreaterThan(0);
  });
});

describe('the closed vocabulary of the Reviewer rejections cell', () => {
  test.each([
    ['pending independent check'],
    ['NONE - no independent check ever ran'],
    ['none'],
    ['not reviewed'],
  ])('%s reads as NOT reviewed', (cell) => {
    const md = stateLog({
      slices: [['S1', 'GATE GREEN, CHECK OWED']],
      metrics: [['S1', cell]],
      summary: [
        '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S1).',
      ],
    });
    expect(fails(md)).toHaveLength(0);
  });

  test('a phrasing outside the vocabulary is rejected, never guessed at', () => {
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', 'reviewed, all good']],
      summary: [
        '- **Independent review coverage:** 1 of 1 slices reviewed (S1); 0 never reviewed.',
      ],
    });
    const found = fails(md);
    expect(found.length).toBeGreaterThan(0);
    expect(found[0].message).toContain('reviewed, all good');
  });

  test('an empty cell is rejected rather than read as a clean check', () => {
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', '']],
      summary: [
        '- **Independent review coverage:** 1 of 1 slices reviewed (S1); 0 never reviewed.',
      ],
    });
    expect(fails(md).length).toBeGreaterThan(0);
  });
});

describe('Wall clock and full-gate runs are parsed, not ignored', () => {
  const withCost = (clock: string, full: string, review = '0') => `## Slices

| #   | Slice | Status | Gate  |
| --- | ----- | ------ | ----- |
| 1   | S1    | DONE   | GREEN |

## Metrics (observability)

| Slice | Gate iterations to green | Reviewer rejections | Gate result | Wall clock | Full-gate runs | Tokens (workflow only) |
| ----- | ------------------------ | ------------------- | ----------- | ---------- | -------------- | ---------------------- |
| S1    | 1                        | ${review}           | GREEN       | ${clock}   | ${full}        | 10k                    |

## Run summary (fill on COMPLETE)

- **Independent review coverage:** 1 of 1 slices reviewed (S1); 0 never reviewed.
`;

  test('a free-text Wall clock cell FAILS', () => {
    const found = fails(withCost('a while', '1'));
    expect(found.some((f) => f.message.includes('Wall clock'))).toBe(true);
  });

  test('a free-text Full-gate runs cell FAILS', () => {
    const found = fails(withCost('12 min', 'once'));
    expect(found.some((f) => f.message.includes('Full-gate runs'))).toBe(true);
  });

  test('a duration and a count PASS', () => {
    expect(fails(withCost('12 min', '1'))).toHaveLength(0);
  });
});

/**
 * A run-state log this tool cannot parse is a rename that moved the anchors out
 * from under it, not a document with nothing to check. The library stays
 * permissive for arbitrary markdown; strict mode - what the CLI and therefore
 * the gate always use - turns a missing anchor red.
 */
describe('strict mode: an unparseable run-state log is a failure, not silence', () => {
  test('a renamed Run summary heading FAILS strict, and is silent unstrict', () => {
    const real = readFileSync(REAL_STATE_LOG, 'utf8');
    // Anchored to the heading LINE: the words also appear in prose elsewhere in
    // the document, and renaming a mention would prove nothing.
    const md = real.replace(/^## Run summary.*$/m, '## Summary');
    expect(fails(md, true)).toHaveLength(1);
    expect(fails(md, true)[0].message).toContain('## Run summary');
    expect(fails(md)).toHaveLength(0);
  });

  test('a renamed Reviewer rejections column FAILS strict', () => {
    const real = readFileSync(REAL_STATE_LOG, 'utf8');
    const md = real.replaceAll('Reviewer rejections', 'Independent review');
    const found = fails(md, true);
    expect(found).toHaveLength(1);
    expect(found[0].message).toContain('Reviewer rejections');
    expect(fails(md)).toHaveLength(0);
  });

  test('markdown that is not a run-state log at all FAILS strict', () => {
    const md = '# Some plan\n\nProse about slices and reviews.\n';
    expect(fails(md, true)).toHaveLength(1);
    expect(fails(md)).toHaveLength(0);
  });

  test("this repo's own run-state log passes strict", () => {
    expect(
      checkLoopStateLog(readFileSync(REAL_STATE_LOG, 'utf8'), { strict: true }),
    ).toHaveLength(0);
  });

  test('the shipped template passes strict - it carries both anchors', () => {
    expect(
      checkLoopStateLog(readFileSync(TEMPLATE, 'utf8'), { strict: true }),
    ).toHaveLength(0);
  });
});

/**
 * The gate runs the SCRIPT and reads its exit code, so the script is what has to
 * be right. The library returning "nothing to say" reached this path once and
 * printed a green for a check that never ran.
 */
describe('the CLI the gate actually runs', () => {
  const dir = mkdtempSync(join(tmpdir(), 'loop-state-cli-'));
  const write = (name: string, body: string) => {
    const path = join(dir, name);
    writeFileSync(path, body);
    return path;
  };
  const run = (...files: string[]) => {
    const proc = Bun.spawnSync(['bun', SCRIPT, ...files]);
    return {
      code: proc.exitCode,
      err: new TextDecoder().decode(proc.stderr),
    };
  };
  const real = readFileSync(REAL_STATE_LOG, 'utf8');

  test('exits 0 on the real, consistent run-state log', () => {
    expect(run(REAL_STATE_LOG).code).toBe(0);
  });

  test('exits 1 when the Run summary heading was renamed', () => {
    const { code, err } = run(
      write(
        'renamed-heading.md',
        real.replace(/^## Run summary.*$/m, '## Summary'),
      ),
    );
    expect(code).toBe(1);
    expect(err).toContain('## Run summary');
  });

  test('exits 1 when the Reviewer rejections column was renamed', () => {
    const { code, err } = run(
      write(
        'renamed-column.md',
        real.replaceAll('Reviewer rejections', 'Independent review'),
      ),
    );
    expect(code).toBe(1);
    expect(err).toContain('Reviewer rejections');
  });

  test('exits 1 on a summary that over-claims in prose', () => {
    const { code, err } = run(
      write(
        'over-claim.md',
        real.replace(
          '- **Independent review coverage:**',
          '- All nine in-scope slices are built, gate-green and independently reviewed.\n- **Independent review coverage:**',
        ),
      ),
    );
    expect(code).toBe(1);
    expect(err).toContain('claims review coverage in prose');
  });

  test('exits 2 with no arguments, rather than passing silently', () => {
    expect(run().code).toBe(2);
  });
});

describe('what must NOT turn the gate red', () => {
  test('a DONE slice with no recorded check WARNS, and does not fail', () => {
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', 'pending independent check']],
      summary: [
        '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S1).',
      ],
    });
    // A maker writes its own row before the checker runs; reddening there would
    // fight the loop's own flow. The checker agent judges the warning.
    expect(fails(md)).toHaveLength(0);
    const warned = warns(md);
    expect(warned).toHaveLength(1);
    expect(warned[0].message).toContain('S1');
    expect(warned[0].message).toContain('checker-signed');
  });

  test('a fix-tier DONE slice with NONE does not warn', () => {
    const md = stateLog({
      processTier: 'fix',
      slices: [['S1', 'DONE']],
      metrics: [['S1', 'NONE']],
      summary: [
        '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S1).',
      ],
    });
    expect(checkLoopStateLog(md)).toHaveLength(0);
  });

  test('a task-tier DONE slice with NONE still warns (task has a checker)', () => {
    const md = stateLog({
      processTier: 'task',
      slices: [['S1', 'DONE']],
      metrics: [['S1', 'NONE']],
      summary: [
        '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S1).',
      ],
    });
    expect(fails(md)).toHaveLength(0);
    expect(warns(md)).toHaveLength(1);
  });

  test('a status that already says the check is owed does not warn', () => {
    const md = stateLog({
      slices: [['S1', 'GATE GREEN, CHECK OWED']],
      metrics: [['S1', 'pending independent check']],
      summary: [
        '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S1).',
      ],
    });
    expect(checkLoopStateLog(md)).toHaveLength(0);
  });

  test('a run still in flight - the summary is untouched template - is not asked for the line', () => {
    const md = stateLog({
      slices: [['S1', 'DONE']],
      metrics: [['S1', 'pending independent check']],
      summary: [
        '- Slices completed: <n>/<n>',
        '- Gate: all GREEN (+ checker-signed)',
        '- Follow-ups / deferred (with reasons): <none, or list>',
      ],
    });
    expect(fails(md, true)).toHaveLength(0);
  });

  test('a state log still on the template - placeholder rows - is left alone', () => {
    // The gate runs on a run-state log from the FIRST slice, when most of it is
    // still `<id>` / `<n>` slots. Reading those as a broken vocabulary would
    // redden every new run's first gate.
    const md = stateLog({
      slices: [['<id>', 'TODO / IN-PROGRESS / DONE / BLOCKED']],
      metrics: [['<id>', '<n>']],
      summary: ['- Slices completed: <n>/<n>'],
    });
    expect(checkLoopStateLog(md, { strict: true })).toHaveLength(0);
  });

  test('the shipped state-log template itself passes', () => {
    expect(checkLoopStateLog(readFileSync(TEMPLATE, 'utf8'))).toHaveLength(0);
  });

  test('the slice id is matched by value, not by column position', () => {
    // Some runs put the id in the `#` column, some in `Slice`. Keying on a
    // column index would silently skip every row in the other layout.
    const md = [
      '## Slices',
      '',
      '| #   | Slice | Status | Gate  |',
      '| --- | ----- | ------ | ----- |',
      '| 1   | S7a   | DONE   | GREEN |',
      '',
      '## Metrics (observability)',
      '',
      '| Slice | Gate iterations to green | Reviewer rejections | Gate result |',
      '| ----- | ------------------------ | ------------------- | ----------- |',
      '| S7a   | 2                        | NONE                | GREEN       |',
      '',
      '## Run summary (fill on COMPLETE)',
      '',
      '- **Independent review coverage:** 0 of 1 slices reviewed (none); 1 never reviewed (S7a).',
      '',
    ].join('\n');
    const warned = warns(md);
    expect(warned).toHaveLength(1);
    expect(warned[0].message).toContain('S7a');
    expect(fails(md)).toHaveLength(0);
  });

  test('a document with no metrics table is left alone by the LIBRARY', () => {
    // The permissive return is for arbitrary markdown only. The CLI, which only
    // ever sees run-state logs, fails it - see the strict-mode block.
    expect(
      checkLoopStateLog('# Some plan\n\nProse about slices and reviews.\n'),
    ).toHaveLength(0);
  });

  test('extra spacing and bold ids in the coverage line still parse', () => {
    const md = stateLog({
      ...FOUR_UNCHECKED,
      summary: [
        '- **Independent review coverage:**  2  of  4  slices  reviewed  ( S1 , S2 ) ;  2  never  reviewed  ( S5 , S6 ).',
      ],
    });
    expect(fails(md)).toHaveLength(0);
  });
});

/**
 * The live regression proof. Asserting only an ABSENCE here passes vacuously
 * when nothing parsed, which is how a renamed anchor stayed green; so this
 * block asserts what the checker READ from the real document first.
 */
describe('the live tree', () => {
  const real = readFileSync(REAL_STATE_LOG, 'utf8');
  const record = readRunStateLog(real);

  test('the checker finds its anchors in the real run-state log', () => {
    expect(record.hasMetricsTable).toBe(true);
    expect(record.hasRunSummary).toBe(true);
    expect(record.summaryFilled).toBe(true);
  });

  test('every Metrics row was read into the closed vocabulary', () => {
    expect(record.metricsRows).toBeGreaterThan(0);
    expect(record.unreadable).toEqual([]);
    expect(record.reviewed.length + record.notReviewed.length).toBe(
      record.metricsRows,
    );
  });

  test('the derived coverage line was matched, and matches the table', () => {
    expect(record.coverage).not.toBeNull();
    expect(record.coverage?.reviewedCount).toBe(record.reviewed.length);
    expect(record.coverage?.total).toBe(record.metricsRows);
    expect(record.coverage?.notReviewedCount).toBe(record.notReviewed.length);
  });

  test("this repo's own run-state log is consistent", () => {
    const findings = checkLoopStateLog(real, { strict: true });
    const hard = findings.filter((f) => f.level === 'fail');
    expect(hard.map((f) => f.message)).toEqual([]);
  });
});
