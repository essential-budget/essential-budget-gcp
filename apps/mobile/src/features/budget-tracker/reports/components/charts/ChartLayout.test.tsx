/**
 * ChartLayout empty-state contract: the built-in message renders top-aligned
 * with the standard 16px padding. It was centered with zero padding, which
 * read as clipped, mid-screen text on phone widths (2026-08-05 screenshots);
 * every chart in the app inherits this container, so the contract is pinned
 * here rather than per chart.
 */

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ isMobile: false }),
}));
vi.mock('@/core/hooks/useFontSize', () => ({
  useFontSize: () => ({ fontSize: 16 }),
}));
vi.mock('@/core/utils/StorageUtils', () => ({
  StorageUtils: {
    get: vi.fn().mockResolvedValue(null),
    set: vi.fn().mockResolvedValue(undefined),
  },
}));
vi.mock('@ionic/react', () => ({
  IonSpinner: () => <div data-testid="spinner" />,
}));

import ChartLayout from './ChartLayout';

describe('ChartLayout empty state', () => {
  it('renders the message top-aligned with standard padding', async () => {
    render(
      <ChartLayout
        chart={() => null}
        legend={<div />}
        isEmpty
        emptyMessage="Nothing here yet."
      />,
    );
    const empty = await screen.findByTestId('chart-empty-state');
    expect(empty).toHaveTextContent('Nothing here yet.');
    expect(empty.style.alignItems).toBe('flex-start');
    expect(empty.style.justifyContent).toBe('flex-start');
    expect(empty.style.padding).toBe('16px');
  });

  it('renders nothing empty-state related when there is data', () => {
    render(
      <ChartLayout chart={() => <svg data-testid="plot" />} legend={<div />} />,
    );
    expect(screen.queryByTestId('chart-empty-state')).toBeNull();
  });
});
