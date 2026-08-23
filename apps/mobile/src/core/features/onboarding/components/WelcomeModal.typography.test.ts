/**
 * The Welcome sheet's typography (presentation pass, slice 4.1).
 *
 * WHY A STYLESHEET TEST. jsdom applies no CSS, and both defects were pure
 * CSS, measured on the shipped pixels (audit P0-10, P0-11):
 *
 * 1. The plan caption under each choice card set a reduced `font-size` with
 *    no `line-height`, so it inherited a line box sized for the 15px body and
 *    its two lines rendered ONE PIXEL apart. The fix is a unitless
 *    `line-height`, which is what `follows the size` pins: a fixed px value
 *    (the tempting "16px to match the body") passes a naive "has a
 *    line-height" check and re-collapses the moment the size changes.
 * 2. The choice card centred everything, so at desktop width the sentence
 *    under each heading stranded a two-word last line (11% and 7% of the
 *    card). Wrapping body copy is left-aligned (house rule); `stretch` lets
 *    the text boxes span the card instead of shrinking to their content and
 *    sitting, still ragged, in the middle.
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, ruleBody } from '@/test/stylesheet';

const scss = readStylesheet(__dirname, 'WelcomeModal.scss');

/** The declarations of a rule body, without its nested rules. */
function ownDeclarations(body: string): string {
  let depth = 0;
  let out = '';
  for (const ch of body.slice(1, -1)) {
    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    else if (depth === 0) out += ch;
  }
  return out;
}

describe('WelcomeModal typography', () => {
  it('the plan caption sets a line-height that follows the size (unitless)', () => {
    const caption = ownDeclarations(ruleBody(scss, '&__choice-plan {'));
    const m = caption.match(/line-height:\s*([0-9.]+)\s*([a-z%]*)\s*;/);
    expect(m, 'a line-height declaration').toBeTruthy();
    expect(m![2], 'unitless, not px/em/rem').toBe('');
    // Readable leading for a 0.78rem note; anything under 1.3 re-collapses.
    expect(parseFloat(m![1])).toBeGreaterThanOrEqual(1.3);
  });

  it('the choice card left-aligns its wrapping copy', () => {
    const card = ownDeclarations(ruleBody(scss, '&__choice-card {'));
    expect(card).toContain('text-align: left');
    expect(card).not.toContain('text-align: center');
    // Left text inside content-sized, centred boxes is still ragged down the
    // middle of the card; the boxes must span it.
    expect(card).toContain('align-items: stretch');
  });
});
