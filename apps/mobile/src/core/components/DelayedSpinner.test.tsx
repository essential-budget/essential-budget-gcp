/**
 * DelayedSpinner is the whole-page loading state on many pages. It used to be
 * a bare grey spinner: un-themed and unlabelled, which read as a stalled page
 * (audit P3). It now takes the accent, names itself to assistive tech, and in
 * full-page mode says "Loading..." in words; inline spinners (inside cards)
 * keep only the label, since their context already says what is loading.
 */
import React from 'react';
import { describe, it, expect } from 'vitest';
import { render, screen } from '@testing-library/react';
import DelayedSpinner from './DelayedSpinner';

describe('DelayedSpinner', () => {
  it('is themed and labelled, and says what it is doing on a full page', () => {
    const { container } = render(<DelayedSpinner delay={0} />);
    const status = screen.getByRole('status');
    // The caption is the words; no duplicate aria-label on top of it.
    expect(status).toHaveTextContent('Loading...');
    expect(status).not.toHaveAttribute('aria-label');
    const spinner = container.querySelector('ion-spinner');
    expect(spinner).not.toBeNull();
    expect(spinner!.getAttribute('color')).toBe('primary');
    expect(status).toHaveTextContent('Loading...');
  });

  it('keeps the label but drops the caption when inline', () => {
    render(<DelayedSpinner delay={0} inline />);
    const status = screen.getByRole('status', { name: 'Loading' });
    expect(status).not.toHaveTextContent('Loading...');
  });
});
