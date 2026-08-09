/**
 * FirstRunCallout styles pin.
 *
 * Styles are not rendered in unit tests, so this asserts on the stylesheet
 * source. The load-bearing rule is that this floating panel must NOT source
 * any color from the Ionic step ramp:
 *
 * Ionic 8 defines `--ion-color-step-*` / `--ion-background-color-step-*` only
 * in its dark and high-contrast palette files, and this app's theme generator
 * emits them only for custom themes. In default LIGHT mode none of those names
 * exists, so a `var(--ion-color-step-N)` resolves to nothing, the whole
 * declaration is invalid at computed-value time, and `border` computes to
 * `none` (`box-shadow` likewise). That is exactly how this callout first
 * shipped: a flat panel with no visible edge in either default theme, while a
 * custom theme would have rendered it correctly. Unit tests cannot see it and a
 * single-theme spot-check cannot catch it, so it is pinned here.
 *
 * See D-056 in docs/defects/defects.md for the same bug elsewhere in the app.
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect } from 'vitest';

// Vitest's jsdom transform rewrites import.meta.url to a non-file scheme, so
// resolve from the runner's cwd (apps/mobile, or the repo root in a workspace
// run) instead.
const candidates = [
  resolve(
    process.cwd(),
    'src/core/components/FirstRunCallout/FirstRunCallout.scss',
  ),
  resolve(
    process.cwd(),
    'apps/mobile/src/core/components/FirstRunCallout/FirstRunCallout.scss',
  ),
];
const scss = readFileSync(candidates.find(existsSync) ?? candidates[0], 'utf8');

/** Declarations only: the header comment quotes the broken form on purpose. */
const declarations = scss
  .split('\n')
  .filter((line) => !line.trim().startsWith('//'))
  .join('\n');

describe('FirstRunCallout.scss (theme conformance)', () => {
  it('sources NO color from the Ionic step ramp', () => {
    // Undefined in default light mode, so any step lookup silently voids its
    // whole declaration. Use --ion-color-medium (defined in Ionic's light core,
    // the dark palette, and generated custom themes) instead.
    expect(declarations).not.toMatch(/--ion-color-step-/);
    expect(declarations).not.toMatch(/--ion-background-color-step-/);
    expect(declarations).not.toMatch(/--ion-text-color-step-/);
  });

  it('uses NO hex colors and no hsl literals', () => {
    expect(declarations).not.toMatch(/#[0-9a-fA-F]{3,8}\b/);
    expect(declarations).not.toMatch(/\bhsla?\(/);
  });

  it('allows rgba ONLY for the neutral shadow scrim', () => {
    // A translucent black scrim is not a theme lookup, so it cannot lose to an
    // unset variable; it is the same treatment InfoPopover.css uses. Any other
    // rgba would be a real theme-conformance violation.
    const rgbaLines = declarations
      .split('\n')
      .filter((line) => /\brgba?\(/.test(line));
    expect(rgbaLines).toHaveLength(1);
    expect(rgbaLines[0]).toMatch(/box-shadow:/);
    expect(rgbaLines[0]).toMatch(/rgba\(0,\s*0,\s*0,/);
  });

  it('keeps the visible edge and elevation the callout depends on', () => {
    expect(declarations).toMatch(
      /border:\s*1px solid var\(--ion-color-medium\)/,
    );
    expect(declarations).toMatch(/box-shadow:\s*0 \d+px \d+px/);
    // The arrow must share the panel's edge color or it reads as a separate
    // shape floating off the corner.
    expect(declarations).toMatch(/stroke:\s*var\(--ion-color-medium\)/);
  });
});
