/**
 * ChartLayout empty-state contract: the shared empty state renders top-aligned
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
  IonIcon: () => <span data-testid="icon" />,
  // The shared empty state renders inside the overlay; keep its Ionic
  // primitives as plain elements so the text is observable.
  IonText: ({
    children,
    ...rest
  }: React.PropsWithChildren<Record<string, unknown>>) => (
    <div {...rest}>{children}</div>
  ),
  IonButton: ({
    children,
    ...rest
  }: React.PropsWithChildren<Record<string, unknown>>) => (
    <button {...rest}>{children}</button>
  ),
  IonContent: ({ children }: React.PropsWithChildren) => <div>{children}</div>,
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
    // The note is the shared empty state, under the default heading.
    const message = screen.getByTestId('chart-empty-message');
    expect(message).toHaveTextContent('Nothing to show yet');
    expect(message).toHaveTextContent('Nothing here yet.');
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
