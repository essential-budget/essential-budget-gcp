/**
 * InfoPopover's trigger: the small (i) circle beside a field label.
 *
 * WHY THIS TEST EXISTS. The trigger used to inherit its colour from the text
 * around it. When FieldLabel moved off the accent (presentation pass, slice
 * 1.3) every info circle beside a label silently went the same muted grey,
 * which takes the "tappable" signal off a control while fixing the colour of
 * the static text next to it. The trigger now pins the accent inline; this
 * renders it and reads that back, so a future "tidy up the inline styles"
 * edit cannot quietly reintroduce the inheritance.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import InfoPopover from './InfoPopover';

/** The first element inside `root` that sets an inline colour. */
function colouredDescendant(root: HTMLElement): HTMLElement {
  const el = Array.from(root.querySelectorAll<HTMLElement>('[style]')).find(
    (e) => e.getAttribute('style')?.includes('color'),
  );
  if (!el) throw new Error('the trigger sets no inline colour');
  return el;
}

describe('InfoPopover trigger', () => {
  it('carries the accent itself rather than inheriting the surrounding text colour', () => {
    render(<InfoPopover content="Explains the field" />);
    const button = screen.getByRole('button', { name: 'More information' });
    const icon = colouredDescendant(button);
    expect(icon.getAttribute('style')).toContain('--ion-color-primary');
  });

  it('no longer asks the stylesheet to inherit the surrounding colour', () => {
    // jsdom applies no CSS, so the old `.info-popover-button { color: inherit }`
    // is asserted on the stylesheet text: were it back, a parent on the muted
    // ramp would win wherever the inline pin is absent.
    const css = readFileSync(join(__dirname, 'InfoPopover.css'), 'utf8');
    const at = css.indexOf('.info-popover-button {');
    expect(at).toBeGreaterThan(-1);
    expect(css.slice(at, css.indexOf('}', at))).not.toContain('inherit');
  });
});
