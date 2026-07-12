#!/usr/bin/env bun
/**
 * check-doc-links.ts - verify internal markdown links in the docs tree.
 *
 * Checks every `[text](./relative.md#fragment)` style link (and `![img](./path)`
 * image reference) in the given directories:
 *   - the target file exists (resolved relative to the linking file), and
 *   - when a `#fragment` is present and the target is a markdown file, the
 *     fragment matches a real heading anchor (GitHub slugification rules,
 *     including `-1`/`-2` suffixes for duplicate headings).
 *
 * External links (http:, https:, mailto:) are ignored; this is an internal
 * link-integrity check, introduced with the Item -> Flow docs rename so a
 * renamed page or heading cannot silently orphan its inbound links.
 *
 * Usage:
 *   bun scripts/docs/check-doc-links.ts                     # docs/user-documentation
 *   bun scripts/docs/check-doc-links.ts docs/core-platform  # any docs dir(s)
 *
 * Exit codes: 0 = all links resolve, 1 = at least one broken link.
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

/** GitHub-style heading slugification (lowercase, punctuation stripped, spaces to hyphens). */
export function slugify(heading: string): string {
  return (
    heading
      .trim()
      .toLowerCase()
      // strip markdown emphasis/code markers so `**Bold**` slugs like plain text
      .replace(/[*_`]/g, '')
      // drop everything that is not a word character, space, or hyphen
      .replace(/[^\p{L}\p{N} -]/gu, '')
      .replace(/ /g, '-')
  );
}

/** Remove inline code spans (`like this`) from a single line; identifiers are not prose. */
export function stripInlineCode(line: string): string {
  return line.replace(/`[^`]*`/g, '');
}

/** Remove fenced code blocks so `# comments` inside ``` fences are not read as headings/links. */
export function stripCodeFences(markdown: string): string {
  const lines = markdown.split('\n');
  let inFence = false;
  return lines
    .map((line) => {
      if (/^\s*(```|~~~)/.test(line)) {
        inFence = !inFence;
        return '';
      }
      return inFence ? '' : line;
    })
    .join('\n');
}

/** All anchors a markdown file exposes: heading slugs (with GitHub duplicate suffixes) + explicit HTML ids. */
export function extractAnchors(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const seen = new Map<string, number>();
  const text = stripCodeFences(markdown);
  for (const line of text.split('\n')) {
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (heading) {
      const base = slugify(heading[1]);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      anchors.add(count === 0 ? base : `${base}-${count}`);
    }
    for (const idMatch of line.matchAll(/<a\s+(?:name|id)="([^"]+)"/g)) {
      anchors.add(idMatch[1]);
    }
  }
  return anchors;
}

export interface DocLink {
  /** Raw link target as written, without any #fragment. Empty string for same-file `#anchor` links. */
  target: string;
  fragment: string | null;
  line: number;
}

/** Internal (relative or same-file) markdown link targets, with their 1-based line numbers. */
export function extractLinks(markdown: string): DocLink[] {
  const links: DocLink[] = [];
  const text = stripCodeFences(markdown);
  text.split('\n').forEach((rawLine, index) => {
    // Inline code spans hold example links (style-guide conventions), not real links.
    const lineText = stripInlineCode(rawLine);
    for (const match of lineText.matchAll(/\]\(([^()\s]+)\)/g)) {
      const raw = match[1];
      if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) continue; // external scheme (http:, mailto:, ...)
      if (raw.startsWith('/')) continue; // site-absolute paths are the build's concern
      const hashIndex = raw.indexOf('#');
      const target = hashIndex === -1 ? raw : raw.slice(0, hashIndex);
      const fragment = hashIndex === -1 ? null : raw.slice(hashIndex + 1);
      links.push({ target, fragment, line: index + 1 });
    }
  });
  return links;
}

export interface LinkViolation {
  file: string;
  line: number;
  link: string;
  reason: string;
}

/** All .md files under a directory, recursively (absolute when `dir` is absolute). */
export function markdownFilesUnder(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...markdownFilesUnder(full));
    else if (entry.endsWith('.md')) files.push(full);
  }
  return files;
}

/** Check every markdown file under the given directories; returns all broken links. */
export function checkDocLinks(dirs: string[]): LinkViolation[] {
  const violations: LinkViolation[] = [];
  const anchorCache = new Map<string, Set<string>>();
  const anchorsOf = (file: string): Set<string> => {
    let anchors = anchorCache.get(file);
    if (!anchors) {
      anchors = extractAnchors(readFileSync(file, 'utf8'));
      anchorCache.set(file, anchors);
    }
    return anchors;
  };

  for (const dir of dirs) {
    for (const file of markdownFilesUnder(dir)) {
      const markdown = readFileSync(file, 'utf8');
      for (const { target, fragment, line } of extractLinks(markdown)) {
        const written = fragment === null ? target : `${target}#${fragment}`;
        const resolved = target === '' ? file : resolve(dirname(file), target);
        if (!existsSync(resolved)) {
          violations.push({
            file,
            line,
            link: written,
            reason: 'target file does not exist',
          });
          continue;
        }
        if (
          fragment !== null &&
          resolved.endsWith('.md') &&
          !anchorsOf(resolved).has(fragment)
        ) {
          violations.push({
            file,
            line,
            link: written,
            reason: 'no heading with this anchor in target',
          });
        }
      }
    }
  }
  return violations;
}

if (import.meta.main) {
  const dirs = process.argv.slice(2);
  const roots = (dirs.length > 0 ? dirs : ['docs/user-documentation']).map(
    (d) => resolve(d),
  );
  const missing = roots.filter((d) => !existsSync(d));
  if (missing.length > 0) {
    console.error(
      `check-doc-links: directory not found: ${missing.join(', ')}`,
    );
    process.exit(1);
  }
  const violations = checkDocLinks(roots);
  if (violations.length > 0) {
    console.error(
      `check-doc-links: ${violations.length} broken internal link(s):`,
    );
    for (const v of violations) {
      console.error(`  ${v.file}:${v.line}  (${v.link})  ${v.reason}`);
    }
    process.exit(1);
  }
  console.log(
    `check-doc-links: all internal links resolve (${roots.join(', ')})`,
  );
}
