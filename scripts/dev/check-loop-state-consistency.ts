#!/usr/bin/env bun
/**
 * check-loop-state-consistency.ts - keeps a dev-loop run-state log from
 * asserting and denying the same load-bearing fact.
 *
 * The run-state log (`docs/plans/loop-runs/<plan>-state.md`) is what the owner
 * reads to decide whether a branch is ready for a PR, and its most load-bearing
 * claim is a PROCESS claim: was this slice independently reviewed? That claim
 * lives in two places at once - the Metrics table records it per slice, and the
 * Run summary describes it in prose - so the two can drift, and twice in one run
 * they did: a summary saying every slice was "independently reviewed" sat
 * fifteen lines under a Metrics table recording four of them as never checked.
 *
 * The rule this enforces is single authority. The **Metrics table** owns
 * "was this slice independently reviewed". The Run summary may not restate it in
 * prose; it carries ONE derived line that this checker recomputes from the table:
 *
 *   - **Independent review coverage:** 5 of 9 slices reviewed (S1, S2, S3, S4,
 *     S8); 4 never reviewed (S5, S6, S7a, S7b).
 *
 * A summary that over-claims now fails the gate instead of reading as finished.
 * Three legs enforce that, because each of them has failed on its own:
 *
 *  1. **The derived line must agree with the table** (counts and ids both).
 *  2. **The prose around it may not assert coverage the table denies.** The
 *     line agreeing is not enough: a sentence beside it saying "all nine slices
 *     are built, gate-green and independently reviewed" is the over-claim the
 *     owner actually reads, and it was written twice. `reviewClaimsIn` matches
 *     the shapes that assert a review HAPPENED over a quantified set of slices
 *     ("all/every/each", a count, or named slice ids) and are not negated, so
 *     naming owed work ("four slices have never been independently reviewed",
 *     "an independent review of S5 is owed") stays writable - that phrasing is
 *     the honest one. It is a heuristic backstop over a prose ban, not a proof
 *     that all prose is honest; leg 1 remains the mechanical guarantee.
 *  3. **A file the checker cannot parse is a FAILURE, not silence** (strict
 *     mode, which the CLI always uses). The gate only ever hands this tool
 *     `docs/plans/loop-runs/*.md`, so a missing Metrics table or missing
 *     `## Run summary` heading means a rename has moved the anchors out from
 *     under the detector, not that there is nothing to check. Returning
 *     "consistent" there would print a green for a check that never ran, which
 *     is the exact failure this file's self-test exists to prevent. The library
 *     stays permissive by default so it can be pointed at arbitrary markdown.
 *
 * The "Reviewer rejections" cell has a closed vocabulary: a COUNT (`0`,
 * `2 (round 1: ...)`) means a check ran; `NONE` / `PENDING` means none has.
 * Anything else is rejected rather than guessed at, so a new phrasing cannot
 * silently read as "reviewed".
 *
 * A slice marked bare `DONE` whose cell records no check is a WARNING, not a
 * failure, except on the `fix` tier (header `**Process tier:** fix`), where
 * DONE and NONE together are the outcome: a maker legitimately writes its own
 * row before the checker runs, and a gate that reddened there would fight the
 * loop's own flow. The checker agent judges the warning; the hard rule is
 * reserved for the published summary.
 *
 * Runner: `scripts/dev/loop-gate.sh` (leg G5b), on the run-state logs in the
 * slice diff, after self-testing this file - a detector that quietly stops
 * matching is worse than no detector, because it reads as green.
 *
 * Usage: bun scripts/dev/check-loop-state-consistency.ts <state-log.md>...
 * Exit codes: 0 = consistent (warnings may print), 1 = a contradiction.
 */
import { readFileSync } from 'node:fs';

export interface Finding {
  level: 'fail' | 'warn';
  message: string;
}

/** The Run summary's derived coverage line, split into the parts it must match. */
export interface CoverageClaim {
  /** The line as written, for quoting back in a failure. */
  text: string;
  reviewedCount: number;
  total: number;
  reviewedIds: string[];
  notReviewedCount: number;
  /** `undefined` when the line carries no never-reviewed parenthesis at all. */
  notReviewedIds: string[] | undefined;
}

/** What one run-state log says about its own review coverage, parsed. */
export interface RunStateRecord {
  /** A Metrics table carrying both a `Slice` and a `Reviewer rejections` column. */
  hasMetricsTable: boolean;
  /** A `## Run summary` heading. */
  hasRunSummary: boolean;
  /** The summary has content and no `<placeholder>` slot left to fill. */
  summaryFilled: boolean;
  /** Metrics rows read - the denominator the summary's line must quote. */
  metricsRows: number;
  /** Slice ids whose cell records a check that ran. */
  reviewed: string[];
  /** Slice ids whose cell records that no check has run. */
  notReviewed: string[];
  /** Cells outside the closed vocabulary: neither a count nor NONE/PENDING. */
  unreadable: Array<{ id: string; cell: string }>;
  /** Wall clock or full-gate-runs cells that are not a number, duration, or placeholder. */
  malformedCost: Array<{ id: string; column: string; cell: string }>;
  /** Slices the Slices table marks DONE whose Metrics row records no check. */
  doneWithoutCheck: string[];
  /** `fix` / `task` / `slice` / ... from the header, or null if the log has none. */
  processTier: string | null;
  /** The derived coverage line, parsed, when the summary carries one. */
  coverage: CoverageClaim | null;
  /** Summary sentences that assert review coverage outside the derived line. */
  proseClaims: string[];
}

interface TableRow {
  /** First-column value, the fallback id when no column is named `Slice`. */
  id: string;
  cells: string[];
}

/** A count means a check ran; NONE/PENDING means one never did. */
const REVIEWED = /^\d+/;
const NOT_REVIEWED = /^(none|pending|not reviewed|no independent check)\b/i;

const COVERAGE_LINE =
  /\*\*Independent review coverage:\*\*\s*(\d+)\s+of\s+(\d+)\s+slices\s+reviewed\s*\(([^)]*)\)\s*;\s*(\d+)\s+never\s+reviewed(?:\s*\(([^)]*)\))?/;

const PROCESS_TIER =
  /\*\*Process tier:\*\*\s*(fix|task|slice|solo|reviewed|parallel)\b/i;

/**
 * Shapes a sentence uses to assert that a review HAPPENED. The bare NOUN is
 * deliberately absent ("an independent review of S5, S6"): naming owed work is
 * the honest form and must stay writable.
 */
const REVIEW_CLAIM =
  /\bindependently\s+(?:reviewed|checked)\b|\bchecker[-\s]signed\b|\b(?:been|were|was|are|is)\s+[^.;:!?]{0,60}?\b(?:reviewed|independently\s+checked)\b|\bpassed\s+(?:the\s+)?(?:independent\s+)?(?:review|check)\b|\breviews?\s+(?:is|are)\s+(?:complete|clean|done)\b/gi;

/**
 * The quantified subject that turns a review verb into a COVERAGE claim: a
 * universal, a count, or named slice ids. "The Metrics table owns which slices
 * were independently reviewed" has none of these and is not a claim about how
 * many were reviewed.
 */
const CLAIM_SUBJECT =
  /\b(?:all|every|each|both|two|three|four|five|six|seven|eight|nine|ten|\d+(?:\/\d+)?|S\d+[a-z]?)\b/gi;

/** Words that turn the same sentence into a statement of what is still OWED. */
const NEGATED =
  /\b(?:no|not|never|none|nor|cannot|can't|without|unreviewed|unchecked|owe|owed|owes|pending|skipped|await|awaits|awaiting|missing|lack|lacks|outstanding|yet)\b/i;

/**
 * A relative pronoun immediately before the verb makes the clause RESTRICT the
 * subject rather than assert coverage over it: "every slice in this run THAT
 * was reviewed was rejected" counts the reviewed ones, it does not claim all of
 * them were.
 */
const RESTRICTIVE = /\b(?:that|which|who|whether|if)\s*$/i;

/** Strip markdown emphasis/code fences from a cell so ids compare as text. */
function plain(cell: string): string {
  return cell.replace(/[`*_]/g, '').trim();
}

/** Split one markdown table row into trimmed cells. */
function cellsOf(line: string): string[] {
  return line
    .replace(/^\s*\|/, '')
    .replace(/\|\s*$/, '')
    .split('|')
    .map((c) => c.trim());
}

/** Is this the `| --- | --- |` separator under a table header? */
function isSeparator(line: string): boolean {
  return cellsOf(line).every((c) => /^:?-{2,}:?$/.test(c));
}

/**
 * The rows of the first markdown table whose header carries every column in
 * `required`, plus that header's own cells (for column lookup).
 */
function findTable(
  lines: string[],
  required: string[],
): { header: string[]; rows: TableRow[] } | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trimStart().startsWith('|')) continue;
    const header = cellsOf(line).map((c) => plain(c).toLowerCase());
    if (!required.every((r) => header.includes(r))) continue;
    if (i + 1 >= lines.length || !isSeparator(lines[i + 1])) continue;
    const rows: TableRow[] = [];
    for (let j = i + 2; j < lines.length; j++) {
      const row = lines[j];
      if (!row.trimStart().startsWith('|')) break;
      const cells = cellsOf(row);
      const id = plain(cells[0] ?? '');
      if (id) rows.push({ id, cells });
    }
    return { header, rows };
  }
  return null;
}

/** The body of the `## Run summary` section, heading excluded. */
function runSummarySection(lines: string[]): string[] | null {
  const start = lines.findIndex((l) => /^##\s+Run summary/i.test(l));
  if (start === -1) return null;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((l) => /^##\s/.test(l));
  return end === -1 ? rest : rest.slice(0, end);
}

/** A `<n>` / `<list>` slot still carrying the template's placeholder text. */
const PLACEHOLDER = /<[^>]+>/;

/**
 * A summary is FILLED once it has content and no `<placeholder>` slot is left.
 * An unfilled summary is a run still in flight: it claims nothing, so it is not
 * asked for the coverage line yet. The rule errs toward silence on a half-copied
 * template deliberately - the failure this guards is an over-claiming FINISHED
 * summary, and that one never still holds template slots.
 */
function isFilled(section: string[]): boolean {
  const content = section.filter((l) => l.trim() !== '');
  return content.length > 0 && !content.some((l) => PLACEHOLDER.test(l));
}

/** Ids listed inside a coverage-line parenthesis, in any spacing. */
function idsIn(list: string | undefined): string[] {
  if (!list) return [];
  return list
    .split(/[,;]/)
    .map((s) => plain(s))
    .filter((s) => s && s.toLowerCase() !== 'none');
}

function sameSet(a: string[], b: string[]): boolean {
  const left = [...new Set(a)].sort();
  const right = [...new Set(b)].sort();
  return left.length === right.length && left.every((v, i) => v === right[i]);
}

/**
 * Sentences in the summary prose that assert review coverage - the over-claim
 * the derived line alone does not stop.
 *
 * A sentence counts when it asserts a review HAPPENED (`REVIEW_CLAIM`) over a
 * quantified subject (`CLAIM_SUBJECT`), with no negation from that subject
 * through the end of the verb phrase. Scoping the negation that way is what
 * keeps the honest phrasings writable without excusing the defect: "four slices
 * have NEVER been independently reviewed" carries the same verb as the
 * over-claim and must stay silent, while "all nine slices are built, gate-green
 * and independently reviewed, but the definition of done is NOT satisfied" must
 * fail - a negation later in the sentence is about something else.
 */
export function reviewClaimsIn(prose: string): string[] {
  const claims: string[] = [];
  // Lines are joined before splitting: a claim regularly wraps across two lines
  // of markdown, and splitting on the newline would hide it. The split needs
  // trailing space so `loop-gate.sh` is one token rather than two sentences.
  for (const segment of prose
    .replace(/\s*\n\s*/g, ' ')
    .split(/[.;:!?](?=\s|$)/)) {
    for (const claim of segment.matchAll(REVIEW_CLAIM)) {
      const before = segment.slice(0, claim.index);
      const subject = [...before.matchAll(CLAIM_SUBJECT)].pop();
      if (!subject) continue;
      if (RESTRICTIVE.test(before)) continue;
      // The verb phrase itself carries the negation in "were NEVER independently
      // checked", so it is scanned with the run-up to it, not after it.
      if (NEGATED.test(before.slice(subject.index) + claim[0])) continue;
      claims.push(segment.trim());
      break;
    }
  }
  return claims;
}

/** Read one run-state log's review-coverage record, without judging it. */
export function readRunStateLog(markdown: string): RunStateRecord {
  const lines = markdown.split('\n');
  const record: RunStateRecord = {
    hasMetricsTable: false,
    hasRunSummary: false,
    summaryFilled: false,
    metricsRows: 0,
    reviewed: [],
    notReviewed: [],
    unreadable: [],
    malformedCost: [],
    doneWithoutCheck: [],
    processTier: null,
    coverage: null,
    proseClaims: [],
  };

  const metrics = findTable(lines, ['slice', 'reviewer rejections']);
  if (metrics) {
    record.hasMetricsTable = true;
    record.metricsRows = metrics.rows.length;
    const reviewCol = metrics.header.indexOf('reviewer rejections');
    const idCol = metrics.header.indexOf('slice');
    for (const row of metrics.rows) {
      const id = plain(row.cells[idCol] ?? '') || row.id;
      // A row still carrying the template's `<id>` / `<n>` slots is a state log
      // nobody has filled in yet, not a claim about a review.
      if (PLACEHOLDER.test(id)) continue;
      const cell = plain(row.cells[reviewCol] ?? '');
      if (PLACEHOLDER.test(cell)) continue;
      if (REVIEWED.test(cell)) record.reviewed.push(id);
      else if (NOT_REVIEWED.test(cell)) record.notReviewed.push(id);
      else record.unreadable.push({ id, cell });
    }
    const clockCol = metrics.header.indexOf('wall clock');
    const fullCol = metrics.header.indexOf('full-gate runs');
    const CLOCK_OK =
      /^(?:<[^>]+>|-|\d+\s*min|\d{1,2}:\d{2}.*|\d{4}-\d{2}-\d{2}.*|\d+.*\bmin\b.*)$/i;
    const FULL_OK = /^(?:\d+|<[^>]+>|-)$/;
    for (const row of metrics.rows) {
      const id = plain(row.cells[idCol] ?? '') || row.id;
      if (PLACEHOLDER.test(id)) continue;
      if (clockCol !== -1) {
        const cell = plain(row.cells[clockCol] ?? '');
        if (cell && !PLACEHOLDER.test(cell) && !CLOCK_OK.test(cell))
          record.malformedCost.push({ id, column: 'Wall clock', cell });
      }
      if (fullCol !== -1) {
        const cell = plain(row.cells[fullCol] ?? '');
        if (cell && !PLACEHOLDER.test(cell) && !FULL_OK.test(cell))
          record.malformedCost.push({
            id,
            column: 'Full-gate runs',
            cell,
          });
      }
    }
  }
  const knownIds = new Set([...record.reviewed, ...record.notReviewed]);
  const tier = markdown.match(PROCESS_TIER);
  if (tier) record.processTier = tier[1].toLowerCase();

  const slices = findTable(lines, ['slice', 'status']);
  if (slices) {
    const statusCol = slices.header.indexOf('status');
    for (const row of slices.rows) {
      if (plain(row.cells[statusCol] ?? '').toUpperCase() !== 'DONE') continue;
      // The id may sit in the `#` column or the `Slice` column depending on the
      // run's layout, so match on the value the Metrics table knows rather than
      // on a column position - a mismatch there would silently skip every row.
      const id = row.cells.map(plain).find((c) => knownIds.has(c));
      if (id && record.notReviewed.includes(id))
        record.doneWithoutCheck.push(id);
    }
  }

  const summary = runSummarySection(lines);
  if (!summary) return record;
  record.hasRunSummary = true;
  record.summaryFilled = isFilled(summary);

  const match = summary.join('\n').match(COVERAGE_LINE);
  if (match) {
    record.coverage = {
      text: match[0],
      reviewedCount: Number(match[1]),
      total: Number(match[2]),
      reviewedIds: idsIn(match[3]),
      notReviewedCount: Number(match[4]),
      notReviewedIds: match[5] === undefined ? undefined : idsIn(match[5]),
    };
  }
  record.proseClaims = reviewClaimsIn(
    summary.filter((l) => !COVERAGE_LINE.test(l)).join('\n'),
  );
  return record;
}

/** The line the Metrics table dictates, for quoting in a failure message. */
function derivedLine(record: RunStateRecord): string {
  const { reviewed, notReviewed, metricsRows } = record;
  return (
    `${reviewed.length} of ${metricsRows} slices reviewed ` +
    `(${reviewed.join(', ') || 'none'}); ${notReviewed.length} never reviewed` +
    (notReviewed.length ? ` (${notReviewed.join(', ')})` : '')
  );
}

/**
 * Every contradiction in one run-state log. `fail` entries are the gate's hard
 * legs; `warn` entries are for the checker agent to judge.
 *
 * `strict` is for a file that IS a run-state log (what the CLI and the gate
 * always pass): missing anchors then mean the detector lost its grip on the
 * document, and that is a failure. Without it, unrecognized markdown is left
 * alone so the library can be pointed at any file.
 */
export function checkLoopStateLog(
  markdown: string,
  options: { strict?: boolean } = {},
): Finding[] {
  const findings: Finding[] = [];
  const record = readRunStateLog(markdown);

  if (!record.hasMetricsTable) {
    if (options.strict)
      findings.push({
        level: 'fail',
        message:
          'No Metrics table with "Slice" and "Reviewer rejections" columns. A run-state log records review coverage there and this check reads it there, so a renamed heading or column silently disables the check rather than passing it. Restore the columns (see docs/core-platform/development/loop-state-template.md).',
      });
    return findings;
  }

  for (const { id, cell } of record.unreadable)
    findings.push({
      level: 'fail',
      message: `Metrics row "${id}": "Reviewer rejections" reads "${cell || '(empty)'}". It must start with the NUMBER of rejections when a check ran, or NONE/PENDING when none has - so "was this slice reviewed" is never a guess.`,
    });

  for (const { id, column, cell } of record.malformedCost)
    findings.push({
      level: 'fail',
      message: `Metrics row "${id}": "${column}" reads "${cell}". Wall clock is a duration or start-to-accepted time; full-gate runs is a number. A free-text cell is a cell nobody fills.`,
    });

  // A bare DONE claims checker sign-off the metrics table does not record. Warn
  // rather than fail: the maker writes its row before the checker runs. On the
  // fix tier, DONE and NONE together are the outcome, so do not warn.
  if (record.processTier !== 'fix') {
    for (const id of record.doneWithoutCheck)
      findings.push({
        level: 'warn',
        message: `Slice "${id}" is marked DONE, which this log's legend defines as checker-signed, but its Metrics row records no independent check. Either record the outcome or give it a status that says the check is still owed.`,
      });
  }

  if (!record.hasRunSummary) {
    if (options.strict)
      findings.push({
        level: 'fail',
        message:
          'No "## Run summary" section. That section is where the run states its review coverage and where this check reads it, so a renamed heading disables the check instead of failing it. Restore the heading (see docs/core-platform/development/loop-state-template.md).',
      });
    return findings;
  }
  if (!record.summaryFilled) return findings;

  const expected = derivedLine(record);
  if (!record.coverage) {
    findings.push({
      level: 'fail',
      message: `The Run summary is filled in but carries no "**Independent review coverage:**" line. The summary may not describe review coverage in prose - it must state the line the Metrics table dictates, e.g. "- **Independent review coverage:** ${expected}."`,
    });
  } else {
    const c = record.coverage;
    if (
      c.reviewedCount !== record.reviewed.length ||
      c.total !== record.metricsRows ||
      c.notReviewedCount !== record.notReviewed.length ||
      !sameSet(c.reviewedIds, record.reviewed) ||
      !sameSet(c.notReviewedIds ?? [], record.notReviewed)
    ) {
      findings.push({
        level: 'fail',
        message: `The Run summary's review coverage disagrees with the Metrics table, which is the single authority. Summary says: "${c.text}". Metrics table says: "${expected}".`,
      });
    }
    if (record.notReviewed.length === 0 && c.notReviewedIds !== undefined) {
      findings.push({
        level: 'fail',
        message: `The Run summary lists slices as never reviewed (${c.notReviewedIds.join(', ')}) while the Metrics table records a check for every slice.`,
      });
    }
  }

  // The derived line agreeing is not enough: the sentence BESIDE it is what the
  // owner reads, and twice in one run that sentence claimed the coverage the
  // table denied. With every slice checked the same sentence is true but still
  // a second authority that can drift, so it warns instead.
  for (const claim of record.proseClaims)
    findings.push({
      level: record.notReviewed.length > 0 ? 'fail' : 'warn',
      message:
        record.notReviewed.length > 0
          ? `The Run summary claims review coverage in prose that the Metrics table denies: "${claim}". The table records ${record.notReviewed.length} slice(s) with no independent check (${record.notReviewed.join(', ')}). Delete the claim: the summary carries only the derived line, "${expected}".`
          : `The Run summary restates review coverage in prose: "${claim}". It is true today, but the Metrics table is the single authority and a second copy is what drifted twice; keep only the derived line, "${expected}".`,
    });

  return findings;
}

if (import.meta.main) {
  const files = process.argv.slice(2);
  if (files.length === 0) {
    console.error(
      'usage: bun scripts/dev/check-loop-state-consistency.ts <state-log.md>...',
    );
    process.exit(2);
  }
  let failed = false;
  for (const file of files) {
    // Strict: every file reaching the CLI is a run-state log, so a document
    // this tool cannot parse is a red, never a quiet pass.
    const findings = checkLoopStateLog(readFileSync(file, 'utf8'), {
      strict: true,
    });
    for (const finding of findings) {
      const icon = finding.level === 'fail' ? '❌' : '⚠️ ';
      console.error(`${icon} ${file}: ${finding.message}`);
      if (finding.level === 'fail') failed = true;
    }
  }
  process.exit(failed ? 1 : 0);
}
