/**
 * FeaturesList - the PLAN / ADAPT / RELAX line on the signed-out screen.
 *
 * Two shipped defects are pinned here.
 *
 * 1. WRAPPING. "Relax" is not one text node: it renders as `Re`, a styled
 *    umbrella span standing in for the L, then `ax`. With nothing stopping a
 *    break at those boundaries, a 393px phone split it as "RE(umbrella)" then
 *    "AX" on the next line - on the first screen a new user ever sees.
 *
 * 2. THE COLOUR CAME FROM THE CALLER. LoginPage passed `color="#8AB4F8"`, a
 *    hardcoded hex, which set an inline style. Inline wins, so the stylesheet
 *    could not vary it per palette - and that one value measures 6.24:1 on the
 *    dark navy hero but 2.07:1 on the light card, which is why the light
 *    signed-out screen had the worst text contrast in the app. With no prop the
 *    component defers to `--features-list-color`, and the palette that knows
 *    which surface it is on sets it.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import FeaturesList from './FeaturesList';

function inlineRoot(ui: React.ReactElement): HTMLElement {
  const { container } = render(ui);
  const el = container.querySelector('.features-list--inline');
  if (!(el instanceof HTMLElement))
    throw new Error('inline variant did not render');
  return el;
}

describe('FeaturesList (inline)', () => {
  it('renders the three words', () => {
    const root = inlineRoot(<FeaturesList variant="inline" />);
    expect(root.textContent).toContain('Plan');
    expect(root.textContent).toContain('Adapt');
    // "Relax" is Re + umbrella + ax, so assert the halves.
    expect(root.textContent).toContain('Re');
    expect(root.textContent).toContain('ax');
  });

  it('sets no inline colour when the caller does not force one', () => {
    // This is what lets LoginPage.scss vary the colour per palette. An inline
    // colour here would beat the stylesheet and re-break the light screen.
    const root = inlineRoot(<FeaturesList variant="inline" />);
    expect(root.style.color).toBe('');
    expect(root.style.getPropertyValue('--features-list-color')).toBe('');
  });

  it('still honours an explicit colour where a caller needs one', () => {
    // The prop is not removed, only unused by LoginPage: other surfaces may
    // legitimately pin a colour.
    const root = inlineRoot(<FeaturesList variant="inline" color="#123456" />);
    expect(root.style.getPropertyValue('--features-list-color')).toBe(
      '#123456',
    );
  });

  it('drives the words from the same variable as the glyphs', () => {
    // One value for the whole line. Previously the words read
    // --ion-color-primary while the bullets read --features-list-color, so a
    // caller setting the variable recoloured half the tagline - and the login
    // page's per-palette fix silently applied to the glyphs only.
    const scss = readFileSync(join(__dirname, 'FeaturesList.scss'), 'utf8');
    const inline = scss.slice(
      scss.indexOf('.features-list--inline {'),
      scss.indexOf('.features-list__bullet'),
    );
    expect(inline).toMatch(
      /color:\s*var\(--features-list-color,\s*var\(--ion-color-primary\)\)/,
    );
  });

  it('keeps each word unbreakable', () => {
    // The wrap fix lives in FeaturesList.scss (`> span { white-space: nowrap }`)
    // because the breakable seam is this component's own markup. Asserted at
    // the stylesheet, since jsdom applies no stylesheet.
    const scss = readFileSync(join(__dirname, 'FeaturesList.scss'), 'utf8');
    const inline = scss.slice(scss.indexOf('.features-list--inline {'));
    expect(inline).toContain('white-space: nowrap');
  });
});
