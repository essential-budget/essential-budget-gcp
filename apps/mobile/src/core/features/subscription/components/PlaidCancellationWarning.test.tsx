/**
 * PlaidCancellationWarning - the alert on the Billing page telling a subscriber
 * that cancelling disconnects their linked bank accounts.
 *
 * This test pins the HOUSE RULE for alert areas: a border colour and no
 * background fill. It exists because of a specific, measured defect. The banner
 * shipped painting `--ion-color-warning-tint` under `--ion-color-warning-shade`
 * text: both are drawn from the same token family, so a palette change moves
 * them together and the pair measured 1.36:1 in light AND dark. The highest
 * consequence sentence on the page was effectively invisible in every theme.
 *
 * The assertions are written to fail the TEMPTING wrong fix, not just the
 * original bug. Darkening the text against the amber fill "fixes" the ratio
 * while keeping a second foreground colour that has to be re-solved for every
 * custom theme the generator has never seen - so `keeps no background fill`
 * fails that implementation, and `text is not drawn from the warning family`
 * fails any variant that keeps a semantic token as the body colour.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { PlaidCancellationWarning } from './PlaidCancellationWarning';

/** The alert container: the element carrying the inline layout styles. */
function renderAlert(): HTMLElement {
  const { container } = render(<PlaidCancellationWarning />);
  const alert = container.firstElementChild;
  if (!(alert instanceof HTMLElement)) {
    throw new Error('PlaidCancellationWarning rendered no element');
  }
  return alert;
}

describe('PlaidCancellationWarning', () => {
  it('still tells the user what cancelling does', () => {
    render(<PlaidCancellationWarning />);
    expect(
      screen.getByText(/disconnect all linked bank accounts/i),
    ).toBeInTheDocument();
  });

  it('keeps no background fill', () => {
    const alert = renderAlert();
    // Both spellings: `background` and `background-color` set the same paint,
    // and asserting only one lets the other back in.
    expect(alert.style.background).toBe('');
    expect(alert.style.backgroundColor).toBe('');
  });

  it('carries the semantic colour on the border instead', () => {
    const alert = renderAlert();
    const border = `${alert.style.border} ${alert.style.borderColor}`;
    expect(border).toContain('--ion-color-warning');
  });

  it('draws its text from the contrast-enforced ramp, not the warning family', () => {
    const alert = renderAlert();
    // `ensureContrastOnSurfaces` guarantees the --ion-* text vars and
    // --ion-color-medium against every theme surface (D-037). Semantic fill
    // tokens carry no such guarantee, which is the whole defect.
    expect(alert.style.color).toContain('--ion-text-color');
    expect(alert.style.color).not.toContain('warning');
  });

  it('does not reintroduce the same-family pairing in any inline style', () => {
    // The defect is a PAIRING, so guard it as one: the container must never
    // carry both a warning-family background and a warning-family foreground
    // again, whichever property names a future edit reaches for.
    const alert = renderAlert();
    const paint = [
      alert.style.background,
      alert.style.backgroundColor,
      alert.style.color,
    ]
      .filter(Boolean)
      .join(' ');
    const warningPaints = paint.match(/--ion-color-warning/g) ?? [];
    expect(warningPaints.length).toBeLessThan(2);
  });
});
