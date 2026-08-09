#!/usr/bin/env bun
/**
 * check-terminology-artifacts.ts - flag retired-terminology artifacts in the
 * docs trees: mechanical Item -> Flow sweep leftovers everywhere, plus
 * retired user-facing vocabulary in the published user documentation.
 *
 * The 2026-07 rename swept "item" prose to "flow" and twice left wrong-article
 * grammar behind ("An Flow is NOT a transaction", review rounds 1-2 of the docs
 * slice). Wrong articles are unambiguous errors in English prose, so they are
 * safe to hard-fail on:
 *   - "an flow(s)"  -> should be "a flow(s)"
 *   - "a item(s)"   -> should be "an item(s)"
 *
 * Code fences and inline code spans are skipped (identifiers are not prose),
 * with ONE exception: ```mermaid fences. Diagram content is prose-bearing
 * (sequence-diagram messages, flowchart node labels), and review round 3
 * caught 'Click "Resolve" on item event' and 'Update[Update Budget Items]'
 * surviving inside mermaid fences precisely because the prose sweep skips all
 * fences. Mermaid content is therefore scanned too, for the wrong-article
 * patterns plus two phrases that are unambiguously the budget parent
 * ("item event(s)", "budget item(s)" - never receipt/shopping/Plaid
 * vocabulary). Those phrase patterns stay mermaid-only on purpose: regular
 * prose in archived, legal, and not-yet-swept docs legitimately keeps them
 * (~220 hits when this was written), and both require a space-separated
 * phrase, so identifiers and wire keys inside diagrams (resolveItemEventAtomic,
 * item.txHsh, /items/:id routes, entityType: 'item') remain untouched.
 * `docs/plans/` is ALWAYS excluded: the rename plan and the loop run logs
 * legitimately quote the artifacts they document.
 *
 * Published copy (any file under a `user-documentation/` directory, except its
 * CLAUDE.md style guide, which quotes error examples on purpose, PLUS launch
 * email drafts named `*-launch-email.md` wherever they live)
 * additionally fail on retired user-facing vocabulary. The v2 pricing rename
 * (2026-08-08, decision D7) retired "AI budget" as the name of the monthly AI
 * allowance: published pages say "AI credits" / "monthly allowance". The
 * feature names "AI budget creation" / "AI budget generation" (a budget built
 * BY AI) and the plural "AI budgets" (those budgets themselves) remain
 * legitimate, so only the bare singular is flagged. The P6 review caught
 * exactly this class surviving a manual sweep ("never touch the AI budget",
 * public-budgets.md). Engineering docs are untouched: "the monthly AI budget"
 * is still the correct internal name for `MONTHLY_AI_BUDGET_CENTS`.
 *
 * Published copy also fails on retired CLAIMS: sentences the shipped code
 * contradicts. The S9 review caught one that had reached three surfaces at
 * once ("removing a line deletes only the planned amount; the category,
 * transactions, and history stay"), including a mass-email draft in
 * `docs/plans`, which the plans exclusion below would have kept unscanned.
 * Two consequences, both deliberate: a `*-launch-email.md` draft is scanned
 * even inside an excluded root, because it is copy for every user rather than
 * planning prose; and a doc that must QUOTE a retired claim (an avoid list, an
 * inaccuracies table) wraps the quote in backticks, which the inline-code strip
 * already removes from the scan.
 *
 * Usage:
 *   bun scripts/docs/check-terminology-artifacts.ts                     # all of docs/
 *   bun scripts/docs/check-terminology-artifacts.ts docs/core-platform  # any docs dir(s)
 *
 * Exit codes: 0 = no artifacts, 1 = at least one artifact found.
 */

import { existsSync, readFileSync } from 'node:fs';
import { basename, resolve, sep } from 'node:path';
import {
  markdownFilesUnder,
  stripCodeFences,
  stripInlineCode,
} from './check-doc-links';

export interface TerminologyArtifact {
  file: string;
  line: number;
  match: string;
  reason: string;
}

const ARTIFACT_PATTERNS: ReadonlyArray<{ pattern: RegExp; reason: string }> = [
  {
    pattern: /\ban flows?\b/gi,
    reason: 'wrong article: "an flow" should be "a flow"',
  },
  {
    // Lowercase article only: a capital "A" before "item(s)" is usually a
    // label, not the article ("Budget A items page"), so /i would false-flag.
    pattern: /\ba items?\b/g,
    reason: 'wrong article: "a item" should be "an item"',
  },
];

/**
 * Patterns for mermaid diagram content only (see the header comment): the
 * wrong-article checks plus the two space-separated budget-parent phrases
 * that are unambiguous sweep leftovers inside a diagram.
 */
const MERMAID_ARTIFACT_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  reason: string;
}> = [
  ...ARTIFACT_PATTERNS,
  {
    pattern: /\bitem events?\b/gi,
    reason: 'mermaid diagram prose: "item event" should be "flow event"',
  },
  {
    pattern: /\bbudget items?\b/gi,
    reason: 'mermaid diagram prose: "budget item(s)" should be "flow(s)"',
  },
];

/**
 * Extra patterns for PUBLISHED copy only (see the header comment): retired
 * user-facing vocabulary that stays valid in engineering docs. The lookahead
 * spares the two feature-name senses; the plural "AI budgets" never matches
 * because `\b` fails between "budget" and "s".
 */
const PUBLISHED_COPY_ARTIFACT_PATTERNS: ReadonlyArray<{
  pattern: RegExp;
  reason: string;
}> = [
  {
    pattern: /\bAI budget\b(?!\s+(?:creation|generation))/gi,
    reason:
      'retired allowance term: published pages say "AI credits" / "monthly allowance", never "the AI budget" (v2 pricing D7)',
  },
  // Retired CLAIM, not vocabulary: removing a budget line runs the canonical
  // `flowRepo.delete`, which preserves the category and the History rows
  // (SET NULL) but CASCADES the transactions filed with those past events
  // (`fk_tx_active_item`, kept deliberately in migration 071) and ends undo on
  // those rows. Pinned by the integration test "a removal deletes the flow and
  // the transactions filed with it; the category and the history rows stay".
  // Both known phrasings of the false reassurance are matched literally: a
  // semantic pattern ("transactions ... stay" near a delete word) would flag
  // the TRUE bank-disconnect and category-reassignment sentences that live in
  // the same pages, and a gate that cries wolf gets bypassed.
  {
    pattern: /\bonly the planned amount\b/gi,
    reason:
      'false removal promise: removing a line deletes the flow, so the transactions filed with its past events go with it and undo ends on their History rows (say what flows.md "Deleting a flow" says)',
  },
  {
    // Anchored on the singular "category," that only the removal claim has:
    // subscription.md's TRUE cancellation sentence ("your accounts,
    // categories, flows, transactions, and History stay exactly as they were")
    // reads the same otherwise, and flagging it would be a false red.
    pattern:
      /\bcategory,\s+(?:its\s+)?transactions,?\s+and\s+(?:its\s+|the\s+|your\s+)?history\s+(?:stay|remain|are kept)\b/gi,
    reason:
      'same false removal promise reworded: the category and the History rows stay, the transactions filed with those past events do not',
  },
  // Retired CLAIM, not vocabulary: free receipt scanning is NOT unconditional.
  // The free plan gets ONE lifetime grant of RECEIPT_QUOTA_FREE_LIFETIME (10)
  // scans at sign-up, behind RECEIPT_SCAN_ATTEMPT_CAP_FREE (20) parse
  // attempts, with no refresh (v2 pricing D1/D3). The REPORTS built from those
  // scans are genuinely free for everyone, and that sentence must keep
  // working, so the pattern anchors on scanning being the free thing rather
  // than on the word "free" near "receipt". Summary sentences are where this
  // drifts: the detail pages (subscription.md, getting-started.md,
  // glossary.md) have always been precise.
  {
    pattern:
      /\bscann?ing\b[^.]{0,60}\b(?:stays?|stay|remains?|keeps?|are|is)\s+free\b|\bfree\s+(?:receipt\s+)?scanning\b|\bscanning\b[^.]{0,40}\bfree\s+on\s+all\s+plans\b/gi,
    reason:
      'false free-tier claim: scanning is NOT unconditionally free (10 lifetime scans at sign-up, RECEIPT_QUOTA_FREE_LIFETIME). Say the count, e.g. "every account includes 10 receipt scans, granted once at sign-up". Receipt REPORTS are free for everyone and may be described that way.',
  },
];

/**
 * Published user-doc page: under a `user-documentation/` directory and not the
 * CLAUDE.md style guide (which quotes error examples deliberately).
 */
export function isUserDocsPage(file: string): boolean {
  return (
    file.split(sep).includes('user-documentation') &&
    basename(file) !== 'CLAUDE.md'
  );
}

/**
 * A launch email draft (`*-launch-email.md`): copy that goes to every user, so
 * it is held to the published-copy patterns even though the drafts live in
 * `docs/plans`, an otherwise excluded root (see the header comment).
 */
export function isLaunchEmailDraft(file: string): boolean {
  return basename(file).endsWith('-launch-email.md');
}

/** Any page whose text reaches users: published docs or a launch email draft. */
export function isPublishedCopy(file: string): boolean {
  return isUserDocsPage(file) || isLaunchEmailDraft(file);
}

/** Lines inside ```mermaid fences, with their 1-based line numbers. */
export function mermaidFenceLines(
  markdown: string,
): Array<{ line: number; text: string }> {
  const result: Array<{ line: number; text: string }> = [];
  let inFence = false;
  let inMermaid = false;
  markdown.split('\n').forEach((line, index) => {
    // Same fence-toggle semantics as stripCodeFences in check-doc-links.ts.
    if (/^\s*(```|~~~)/.test(line)) {
      inMermaid = !inFence && /^\s*(?:```|~~~)\s*mermaid\b/i.test(line);
      inFence = !inFence;
      return;
    }
    if (inFence && inMermaid) result.push({ line: index + 1, text: line });
  });
  return result;
}

/**
 * Sweep artifacts in one markdown document: wrong articles in prose (fences +
 * inline code skipped) plus budget-parent phrases in mermaid diagram content.
 * With `publishedCopy: true`, the retired user-facing vocabulary and retired
 * claim patterns apply to both prose and mermaid content as well.
 */
export function findTerminologyArtifacts(
  markdown: string,
  options: { publishedCopy?: boolean } = {},
): Omit<TerminologyArtifact, 'file'>[] {
  const extra = options.publishedCopy ? PUBLISHED_COPY_ARTIFACT_PATTERNS : [];
  const prosePatterns = [...ARTIFACT_PATTERNS, ...extra];
  const mermaidPatterns = [...MERMAID_ARTIFACT_PATTERNS, ...extra];
  const artifacts: Omit<TerminologyArtifact, 'file'>[] = [];
  const scan = (
    text: string,
    line: number,
    patterns: typeof MERMAID_ARTIFACT_PATTERNS,
  ) => {
    for (const { pattern, reason } of patterns) {
      for (const match of text.matchAll(pattern)) {
        artifacts.push({ line, match: match[0], reason });
      }
    }
  };
  stripCodeFences(markdown)
    .split('\n')
    .forEach((rawLine, index) => {
      scan(stripInlineCode(rawLine), index + 1, prosePatterns);
    });
  for (const { line, text } of mermaidFenceLines(markdown)) {
    scan(text, line, mermaidPatterns);
  }
  // Prose and mermaid lines are disjoint; sort so reports read top to bottom.
  return artifacts.sort((a, b) => a.line - b.line);
}

/** Check every markdown file under the given directories, skipping excluded roots. */
export function checkTerminologyArtifacts(
  dirs: string[],
  excluded: string[] = [],
): TerminologyArtifact[] {
  const excludedRoots = excluded.map((d) => resolve(d));
  const isExcluded = (file: string) =>
    excludedRoots.some((root) => file === root || file.startsWith(root + sep));
  const violations: TerminologyArtifact[] = [];
  for (const dir of dirs) {
    for (const file of markdownFilesUnder(dir)) {
      // An excluded root exempts planning prose, never published copy: a
      // launch email draft inside docs/plans still reaches every user.
      if (isExcluded(file) && !isPublishedCopy(file)) continue;
      for (const artifact of findTerminologyArtifacts(
        readFileSync(file, 'utf8'),
        { publishedCopy: isPublishedCopy(file) },
      )) {
        violations.push({ file, ...artifact });
      }
    }
  }
  return violations;
}

if (import.meta.main) {
  const args = process.argv.slice(2);
  const roots = (args.length > 0 ? args : ['docs']).map((d) => resolve(d));
  const missing = roots.filter((d) => !existsSync(d));
  if (missing.length > 0) {
    console.error(
      `check-terminology-artifacts: directory not found: ${missing.join(', ')}`,
    );
    process.exit(1);
  }
  const violations = checkTerminologyArtifacts(roots, [resolve('docs/plans')]);
  if (violations.length > 0) {
    console.error(
      `check-terminology-artifacts: ${violations.length} sweep artifact(s):`,
    );
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}  ("${v.match}")  ${v.reason}`);
    }
    process.exit(1);
  }
  console.log(
    `check-terminology-artifacts: no terminology artifacts (${roots.join(', ')})`,
  );
}
