#!/usr/bin/env bun
/**
 * check-terminology-artifacts.ts - flag mechanical Item -> Flow sweep artifacts
 * in the docs trees.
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
 * Usage:
 *   bun scripts/docs/check-terminology-artifacts.ts                     # all of docs/
 *   bun scripts/docs/check-terminology-artifacts.ts docs/core-platform  # any docs dir(s)
 *
 * Exit codes: 0 = no artifacts, 1 = at least one artifact found.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve, sep } from 'node:path';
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
 */
export function findTerminologyArtifacts(
  markdown: string,
): Omit<TerminologyArtifact, 'file'>[] {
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
      scan(stripInlineCode(rawLine), index + 1, ARTIFACT_PATTERNS);
    });
  for (const { line, text } of mermaidFenceLines(markdown)) {
    scan(text, line, MERMAID_ARTIFACT_PATTERNS);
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
      if (isExcluded(file)) continue;
      for (const artifact of findTerminologyArtifacts(
        readFileSync(file, 'utf8'),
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
    `check-terminology-artifacts: no Item -> Flow sweep artifacts (${roots.join(', ')})`,
  );
}
