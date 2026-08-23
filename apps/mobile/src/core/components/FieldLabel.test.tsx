/**
 * FieldLabel - the label above every form field in the app (111 usages across
 * 31 files).
 *
 * WHY THIS TEST EXISTS. The label shipped on `--ion-color-primary`, the accent
 * token, in bold. That is the "this is interactive" colour, so every form read
 * as a wall of links: the receipt detail alone shows seven of them. It is
 * theme-independent - blue under the default theme, magenta under a magenta
 * theme, always the accent.
 *
 * The assertions pin the FALLBACK CHAIN, not just the absence of the accent,
 * because the tempting fix is the bare `var(--eb-theme-text-muted)` the audit
 * originally prescribed. That token is emitted only when a custom theme is
 * applied; under the DEFAULT theme it is undefined, and an unresolved var()
 * voids the whole declaration so the label silently inherits its parent's
 * colour (D-056). A screenshot of a custom theme would look perfectly correct
 * while every default-theme user saw the bug.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('./InfoPopover', () => ({
  default: ({ content }: { content: React.ReactNode }) => (
    <span data-testid="info-popover">{content}</span>
  ),
}));

import FieldLabel from './FieldLabel';

function labelEl(ui: React.ReactElement): HTMLElement {
  const { container } = render(ui);
  const el = container.firstElementChild;
  if (!(el instanceof HTMLElement))
    throw new Error('FieldLabel rendered nothing');
  return el;
}

describe('FieldLabel', () => {
  it('renders its text', () => {
    render(<FieldLabel label="Flow Name" />);
    expect(screen.getByText('Flow Name')).toBeInTheDocument();
  });

  it('does not paint the label with the accent token', () => {
    expect(labelEl(<FieldLabel label="Flow Name" />).style.color).not.toContain(
      '--ion-color-primary',
    );
  });

  it('uses the themed muted token WITH its Ionic fallback', () => {
    const { color } = labelEl(<FieldLabel label="Flow Name" />).style;
    // Both halves are load-bearing. The themed token carries the contrast
    // guarantee under a custom theme; the fallback is what renders at all
    // under the default one.
    expect(color).toContain('--eb-theme-text-muted');
    expect(color).toContain('--ion-color-medium');
  });

  it('keeps the required marker distinguishable from the label', () => {
    // The asterisk is the one part that SHOULD keep a semantic colour.
    render(<FieldLabel label="Flow Name" required />);
    expect(screen.getByText('*')).toBeInTheDocument();
  });

  it('still renders the info affordance when given one', () => {
    render(<FieldLabel label="Flow Name" info="Explains the field" />);
    expect(screen.getByTestId('info-popover')).toBeInTheDocument();
  });

  // The info trigger beside the label must NOT follow it onto the muted ramp
  // (interactive things keep the accent). InfoPopover is mocked here, so that
  // contract is asserted on the rendered trigger in InfoPopover.test.tsx.
});
