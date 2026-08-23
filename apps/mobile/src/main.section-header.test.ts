/**
 * The `.section-header` rule in main.scss.
 *
 * WHY A STYLESHEET TEST. This rule has no component of its own: it is applied
 * by class name from 15 sites across 4 pages, so there is nothing to render
 * and assert against. The rule text is the artefact, and two things about it
 * regressed before and would regress silently again.
 *
 * 1. The heading span was painted with the accent token, so Settings read as a
 *    list of links (P1-9). The icon SHOULD keep the accent; only the words
 *    move to the text ramp, which is what `keeps the accent on the icon`
 *    guards - a blanket find-and-replace of the accent in this block would
 *    strip the icon too and pass a naive "no accent on the span" check.
 *
 * 2. The declarations existed TWICE, in two blocks with identical bodies, the
 *    second a higher-specificity copy. A colour fix applied to the first was
 *    silently overridden by the second. `declares its body exactly once` is
 *    the assertion that stops that returning.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const css = readFileSync(join(__dirname, 'main.scss'), 'utf8');

/** The `.section-header` rule bodies, by their opening selector list. */
function sectionHeaderBlocks(): string[] {
  const blocks: string[] = [];
  const re = /^([^\n{]*\.section-header[^\n{]*(?:,\n[^\n{]*)*)\{/gm;
  let m: RegExpExecArray | null;
  while ((m = re.exec(css))) {
    const start = css.indexOf('{', m.index);
    let depth = 0;
    for (let i = start; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}' && --depth === 0) {
        blocks.push(css.slice(start, i + 1));
        break;
      }
    }
  }
  return blocks;
}

describe('.section-header in main.scss', () => {
  it('declares its body exactly once', () => {
    // Two blocks with the same declarations is how the accent survived an
    // earlier fix: one copy changed, the more specific copy won.
    const withColour = sectionHeaderBlocks().filter((b) =>
      b.includes('font-weight: 600'),
    );
    expect(withColour.length).toBe(1);
  });

  it('paints the heading text with the contrast-enforced ramp', () => {
    const [block] = sectionHeaderBlocks().filter((b) =>
      b.includes('font-weight: 600'),
    );
    const span = block.slice(block.indexOf('span {'));
    expect(span).toContain('--ion-text-color');
    expect(span).not.toContain('--ion-color-primary');
  });

  it('keeps the accent on the icon', () => {
    // The section still needs a colour anchor; only the words changed.
    const [block] = sectionHeaderBlocks().filter((b) =>
      b.includes('font-weight: 600'),
    );
    const icon = block.slice(
      block.indexOf('ion-icon {'),
      block.indexOf('span {'),
    );
    expect(icon).toContain('--ion-color-primary');
  });

  it('keeps the accent on an interactive control elsewhere in the sheet', () => {
    // The triage rule of the pass: static words move to the ramp, tappable
    // things keep the accent. The open/navigate chevron on list rows is an
    // IconButton; a blanket sweep of the sheet would have stripped it too.
    const at = css.indexOf('.eb-list-row-chevron {');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf('}', at))).toContain(
      '--ion-color-primary',
    );
  });

  it('keeps the specificity-boosting selectors', () => {
    // They exist because something else overrides the bare class. Dropping
    // them to "simplify" would silently un-fix the pages that needed them.
    const selectors = css.slice(
      0,
      css.indexOf('span {\n    color: var(--ion-text-color)'),
    );
    expect(selectors).toContain('.subscription-management .section-header');
    expect(selectors).toContain('ion-card .section-header');
  });
});
