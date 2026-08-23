/**
 * The dashboard card's bottom fade.
 *
 * WHY. The cards are a fixed height (400px desktop, 320/300 phone, set in
 * HomePage.scss) and their content wrapper scrolls, so nothing is LOST at the
 * bottom edge. The defect was that the cut LOOKED like breakage: the last
 * visible row was sliced through the middle of its letterforms, which reads as
 * a rendering fault rather than as "there is more below". It reproduces on
 * desktop on both dashboard cards, so it belongs to the shared card, not a page.
 *
 * Asserted at the stylesheet because jsdom applies none, and because the two
 * things that make the fade correct rather than decorative are both structural:
 * it must sit on the non-scrolling clipping boundary (or it slides away with
 * the content), and it must not eat taps (or it kills the last row's controls).
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, ruleBody } from '@/test/stylesheet';

const scss = readStylesheet(__dirname, 'HomeCard.scss');

/** The `ion-card-content::after` rule body. */
const fadeRule = (): string => ruleBody(scss, 'ion-card-content::after');

describe('HomeCard bottom fade', () => {
  it('is drawn on the non-scrolling clipping boundary', () => {
    // On `.card-content-wrapper` (which scrolls) the fade would travel with
    // the content and stop marking the boundary. `ion-card-content` is the
    // element with `overflow: hidden`, so it is the one that must carry it.
    expect(scss).toContain('ion-card-content::after');
    const content = scss.slice(
      scss.indexOf('ion-card-content {'),
      scss.indexOf('ion-card-content::after'),
    );
    expect(content).toContain('position: relative');
  });

  it('pins to the bottom edge', () => {
    const rule = fadeRule();
    expect(rule).toContain('position: absolute');
    expect(rule).toContain('bottom: 0');
  });

  it('does not eat taps on the row underneath', () => {
    // Without this the fade is an invisible 1.5rem strip swallowing clicks on
    // whatever row it covers - a worse bug than the one being fixed.
    expect(fadeRule()).toContain('pointer-events: none');
  });

  it('fades to the card surface, not a hardcoded colour', () => {
    // A literal white would be a light bar across the bottom of every card in
    // dark mode.
    const rule = fadeRule();
    expect(rule).toContain('linear-gradient');
    expect(rule).toMatch(
      /var\(--ion-(card-background|item-background|background-color)/,
    );
    expect(rule).not.toMatch(/#[0-9a-fA-F]{3,6}\b/);
  });
});
