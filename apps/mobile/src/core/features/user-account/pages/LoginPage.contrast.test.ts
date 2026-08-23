/**
 * The login screen's branded palette.
 *
 * WHY THIS TEST EXISTS. The login page deliberately suspends the user's custom
 * theme (`suspendCustomTheme`) so signed-out branding is consistent. That is by
 * design, and it has a consequence nobody wired up: these colours never pass
 * through `ensureContrastOnSurfaces`, so nothing enforces them. Measured on the
 * shipped pixels, the LIGHT half was the worst text contrast in the app - the
 * PLAN/ADAPT/RELAX line at 2.04:1 and the italic subhead at 2.11:1 against a
 * near-white card, where AA needs 4.5:1. Dark was always fine, because a
 * mid-tone colour has headroom against near-black that it does not have
 * against white.
 *
 * The test computes real WCAG ratios (the shared `getContrastRatio`, the same
 * maths the theme contract uses) from the values in the stylesheet, so it
 * fails on the VALUE rather than on a name. A future edit that swaps in
 * another pale brand blue passes any "is it still a variable" check and fails
 * this one.
 */
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getContrastRatio } from '@my-eb-app/shared';

const scss = readFileSync(join(__dirname, 'LoginPage.scss'), 'utf8');

/** The light card: white at .98 over the page gradient. */
const LIGHT_CARD = '#fdfdfe';
/** The dark hero, sampled from the shipped dark capture. */
const DARK_HERO = '#1a2f5a';
const AA = 4.5;

const lightScope = (): string =>
  scss.slice(
    scss.indexOf('// Light theme overrides'),
    scss.indexOf('.ion-palette-dark'),
  );
const darkScope = (): string => scss.slice(scss.indexOf('.ion-palette-dark'));

/** The first `{ ... }` body after `selector` inside `scope`. */
function body(scope: string, selector: string): string {
  const at = scope.indexOf(selector);
  expect(at, `${selector} in scope`).toBeGreaterThan(-1);
  const open = scope.indexOf('{', at);
  return scope.slice(open, scope.indexOf('}', open));
}

/** The literal hex a `color:` declaration in `rule` sets. */
function colourHex(rule: string): string {
  const m = rule.match(/color:\s*(#[0-9a-fA-F]{6})/);
  expect(m, 'a literal hex colour').toBeTruthy();
  return m![1];
}

/** The hex a `:root` brand token at the top of the sheet resolves to. */
function rootToken(name: string): string {
  const m = scss.match(new RegExp(`${name}:\\s*(#[0-9a-fA-F]{6})`));
  expect(m, `${name} declared at :root`).toBeTruthy();
  return m![1];
}

describe('login palette contrast', () => {
  it('the light subhead clears AA on the card', () => {
    const hex = colourHex(body(lightScope(), '&__subtitle'));
    expect(getContrastRatio(hex, LIGHT_CARD)).toBeGreaterThanOrEqual(AA);
  });

  it('every literal hex the light scope sets as a text colour clears AA', () => {
    const hexes = [
      ...lightScope().matchAll(/(?:^|\s)color:\s*(#[0-9a-fA-F]{6})/gm),
    ].map((m) => m[1]);
    expect(hexes.length).toBeGreaterThan(0);
    for (const hex of hexes) {
      expect(getContrastRatio(hex, LIGHT_CARD), hex).toBeGreaterThanOrEqual(AA);
    }
  });

  it('the tagline colour is per-palette, not one hardcoded value', () => {
    // One value cannot serve both surfaces: #8AB4F8 is 6.24:1 on the navy hero
    // and 2.07:1 on the light card. A single shared value is the bug.
    expect(scss).toContain('--features-list-color');
    expect(lightScope()).toContain('--features-list-color');
    expect(darkScope()).toContain('--features-list-color');
  });

  it('the light tagline resolves to a brand token that clears AA on the card', () => {
    const m = lightScope().match(/--features-list-color:\s*var\((--[a-z-]+)\)/);
    expect(m, 'light tagline bound to a brand token').toBeTruthy();
    const hex = rootToken(m![1]);
    expect(getContrastRatio(hex, LIGHT_CARD)).toBeGreaterThanOrEqual(AA);
  });

  it('the dark tagline value still clears AA on the navy hero', () => {
    const m = darkScope().match(/--features-list-color:\s*(#[0-9a-fA-F]{6})/);
    expect(m).toBeTruthy();
    expect(getContrastRatio(m![1], DARK_HERO)).toBeGreaterThanOrEqual(AA);
  });
});
