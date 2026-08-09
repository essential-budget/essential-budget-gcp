/**
 * HelpAccordion: the shared collapsed explainer.
 *
 * Pins the outer-spacing contract. The margin used to be an INLINE style, which
 * no caller could override (inline styles beat any stylesheet), so every
 * surface got the same 16px whether it suited the layout or not. It now ships
 * as a class, and callers whose next element brings its own separation pass
 * `help-accordion--flush`. Both halves are pinned here: the base class must
 * stay (it carries the default margin) and a caller class must reach the
 * accordion group.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@ionic/react', () => ({
  IonAccordionGroup: ({
    children,
    className,
  }: {
    children: React.ReactNode;
    className?: string;
  }) => (
    <div data-testid="accordion-group" className={className}>
      {children}
    </div>
  ),
  IonAccordion: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  IonItem: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  IonLabel: ({ children }: { children: React.ReactNode }) => (
    <span>{children}</span>
  ),
  IonCard: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
  IonCardContent: ({ children }: { children: React.ReactNode }) => (
    <div>{children}</div>
  ),
}));

import { HelpAccordion } from './HelpAccordion';

describe('HelpAccordion', () => {
  it('carries the base class that owns its default spacing', () => {
    render(<HelpAccordion title="Why?">body</HelpAccordion>);
    const group = screen.getByTestId('accordion-group');
    expect(group.className).toContain('help-accordion');
    // The margin must NOT come back as an inline style: that is what made it
    // impossible for a caller to override.
    expect(group.getAttribute('style')).toBeNull();
  });

  it('appends a caller class so outer spacing can be overridden', () => {
    render(
      <HelpAccordion title="Why?" className="help-accordion--flush">
        body
      </HelpAccordion>,
    );
    const group = screen.getByTestId('accordion-group');
    expect(group.className).toContain('help-accordion');
    expect(group.className).toContain('help-accordion--flush');
  });

  it('renders the question and its body', () => {
    render(<HelpAccordion title="What do I get?">the answer</HelpAccordion>);
    expect(screen.getByText('What do I get?')).toBeTruthy();
    expect(screen.getByText('the answer')).toBeTruthy();
  });
});
