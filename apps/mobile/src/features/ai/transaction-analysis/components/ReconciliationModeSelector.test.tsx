import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { ReconciliationModeSelector } from './ReconciliationModeSelector';
import type { ReconciliationMode } from '../hooks/useReconciliation';

describe('ReconciliationModeSelector', () => {
  it('should render both mode buttons when both available', () => {
    render(
      <ReconciliationModeSelector
        mode="auto-resolve"
        onModeChange={vi.fn()}
        availableModes={['auto-resolve', 'compare-budget']}
      />,
    );

    expect(screen.getByText('Auto-Resolve Events')).toBeTruthy();
    expect(screen.getByText('Compare Budget')).toBeTruthy();
  });

  it('should render nothing when only one mode available', () => {
    const { container } = render(
      <ReconciliationModeSelector
        mode="compare-budget"
        onModeChange={vi.fn()}
        availableModes={['compare-budget']}
      />,
    );

    // Component returns null
    expect(container.innerHTML).toBe('');
  });

  it('should render nothing for empty modes array', () => {
    const { container } = render(
      <ReconciliationModeSelector
        mode="auto-resolve"
        onModeChange={vi.fn()}
        availableModes={[] as ReconciliationMode[]}
      />,
    );

    expect(container.innerHTML).toBe('');
  });

  it('should only show compare-budget when auto-resolve not in availableModes', () => {
    render(
      <ReconciliationModeSelector
        mode="compare-budget"
        onModeChange={vi.fn()}
        availableModes={['compare-budget', 'compare-budget']} // degenerate but tests the filter
      />,
    );

    // Should still render since length > 1
    expect(screen.getByText('Compare Budget')).toBeTruthy();
  });
});
