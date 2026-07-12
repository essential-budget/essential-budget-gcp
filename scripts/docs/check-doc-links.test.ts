/**
 * Self-test for check-doc-links.ts. Run with: bun test scripts/docs/check-doc-links.test.ts
 *
 * Includes the safety case that a genuinely broken link IS flagged (the checker
 * must be able to fail, or a green result proves nothing).
 */

import { describe, expect, it } from 'bun:test';
import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  checkDocLinks,
  extractAnchors,
  extractLinks,
  slugify,
  stripCodeFences,
} from './check-doc-links';

describe('slugify (GitHub heading anchors)', () => {
  it('lowercases, strips punctuation, hyphenates spaces', () => {
    expect(slugify("What's on a flow")).toBe('whats-on-a-flow');
    expect(slugify('Transfer flows: two accounts, one record')).toBe(
      'transfer-flows-two-accounts-one-record',
    );
    expect(slugify('Transaction Tracking: one transaction or many?')).toBe(
      'transaction-tracking-one-transaction-or-many',
    );
  });

  it('keeps existing hyphens and strips markdown markers', () => {
    expect(slugify('Auto Pay is a label, not an automation')).toBe(
      'auto-pay-is-a-label-not-an-automation',
    );
    expect(slugify('The `sch` field and **bold** text')).toBe(
      'the-sch-field-and-bold-text',
    );
  });
});

describe('extractAnchors', () => {
  it('collects heading slugs and suffixes duplicates like GitHub', () => {
    const anchors = extractAnchors('# Alpha\n\n## Beta\n\n## Beta\n');
    expect(anchors.has('alpha')).toBe(true);
    expect(anchors.has('beta')).toBe(true);
    expect(anchors.has('beta-1')).toBe(true);
  });

  it('ignores # lines inside code fences and picks up explicit HTML ids', () => {
    const anchors = extractAnchors(
      '```sh\n# not a heading\n```\n\n<a id="pin"></a>\n## Real\n',
    );
    expect(anchors.has('not-a-heading')).toBe(false);
    expect(anchors.has('pin')).toBe(true);
    expect(anchors.has('real')).toBe(true);
  });
});

describe('extractLinks', () => {
  it('captures relative links with and without fragments, and image links', () => {
    const links = extractLinks(
      'See [Flows](./flows.md#numbered-events) and [Planner](./planner.md).\n\n![shot](./screenshots/a.png)\n',
    );
    expect(links).toEqual([
      { target: './flows.md', fragment: 'numbered-events', line: 1 },
      { target: './planner.md', fragment: null, line: 1 },
      { target: './screenshots/a.png', fragment: null, line: 3 },
    ]);
  });

  it('captures same-file fragments and skips external/site-absolute targets', () => {
    const links = extractLinks(
      '[up](#top) [ext](https://eb.app/learn/) [mail](mailto:x@y.z) [abs](/learn/flows/)\n',
    );
    expect(links).toEqual([{ target: '', fragment: 'top', line: 1 }]);
  });

  it('ignores link-looking text inside code fences and inline code spans', () => {
    expect(extractLinks('```md\n[x](./gone.md)\n```\n')).toEqual([]);
    expect(
      extractLinks('Use the form `[example](./made-up.md#frag)` in prose.\n'),
    ).toEqual([]);
  });
});

describe('checkDocLinks (end to end over a temp docs tree)', () => {
  it('flags a missing target file and a missing anchor, and passes valid links', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-links-'));
    mkdirSync(join(dir, 'screenshots'));
    writeFileSync(join(dir, 'screenshots', 'ok.png'), 'png');
    writeFileSync(
      join(dir, 'flows.md'),
      "# Flows\n\n## What's on a flow\n\nBody. [self](#whats-on-a-flow)\n",
    );
    writeFileSync(
      join(dir, 'index.md'),
      [
        '[good](./flows.md#whats-on-a-flow)',
        '[bad-anchor](./flows.md#whats-on-an-item)',
        '[gone](./items.md)',
        '![img](./screenshots/ok.png)',
      ].join('\n') + '\n',
    );

    const violations = checkDocLinks([dir]);
    const links = violations.map((v) => v.link).sort();
    expect(links).toEqual(['./flows.md#whats-on-an-item', './items.md']);
    expect(violations.every((v) => v.file.endsWith('index.md'))).toBe(true);
  });

  it('returns no violations for a fully consistent tree', () => {
    const dir = mkdtempSync(join(tmpdir(), 'doc-links-ok-'));
    writeFileSync(join(dir, 'a.md'), '# A\n\n[b](./b.md#b-heading)\n');
    writeFileSync(join(dir, 'b.md'), '# B heading\n\n[a](./a.md)\n');
    expect(checkDocLinks([dir])).toEqual([]);
  });
});
