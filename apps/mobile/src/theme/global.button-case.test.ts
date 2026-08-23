/**
 * Buttons are sentence case (presentation pass, slice 5.1; audit P2-7).
 *
 * WHY A STYLESHEET TEST. Ionic's md mode uppercases the labels of
 * ion-button, alert buttons and toast buttons by default, so "Create your
 * first recipe" shipped as "CREATE YOUR FIRST RECIPE" in an app that is
 * otherwise sentence case. The override lives in global.scss and jsdom
 * applies no CSS, so the rule text is the artefact. The three surfaces are
 * pinned separately because each is a different Ionic default: a missing
 * one leaves that surface shouting while the others whisper.
 */
import { describe, it, expect } from 'vitest';
import { readStylesheet, ruleBody } from '@/test/stylesheet';

const scss = readStylesheet(__dirname, 'global.scss');

/** Body of the first TOP-LEVEL rule whose selector line is exactly `selector {`. */
const topLevelRule = (selector: string): string =>
  ruleBody(scss, `\n${selector} {`);

describe('button case (global.scss)', () => {
  it('undoes the md uppercase on ion-button, with the tracking that went with caps', () => {
    const rule = topLevelRule('ion-button');
    expect(rule).toContain('text-transform: none');
    expect(rule).toContain('letter-spacing: normal');
  });

  it('undoes it on alert buttons', () => {
    // Ionic's scoped rule outranks a plain selector; only the winning form counts.
    expect(topLevelRule('ion-alert .alert-button')).toContain(
      'text-transform: none !important',
    );
  });

  it('undoes it on toast buttons', () => {
    expect(topLevelRule('ion-toast::part(button)')).toContain(
      'text-transform: none',
    );
  });
});
