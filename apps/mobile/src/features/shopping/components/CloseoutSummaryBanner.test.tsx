/**
 * CloseoutSummaryBanner (plan 7.2): estimate-vs-actual after a receipt
 * auto-checks items; dismissible per (list, receipt).
 */
import React from 'react';
import { describe, it, expect, beforeEach, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { CloseoutSummary } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

import CloseoutSummaryBanner from './CloseoutSummaryBanner';

const summary = (over: Partial<CloseoutSummary> = {}): CloseoutSummary => ({
  receiptId: 'r1',
  matchedCount: 2,
  plannedTotal: 600,
  actualTotal: 590,
  cur: 'USD',
  at: new Date(),
  ...over,
});

describe('CloseoutSummaryBanner', () => {
  beforeEach(() => localStorage.clear());

  it('shows the matched count and planned vs actual', () => {
    render(<CloseoutSummaryBanner listId="l1" closeout={summary()} />);
    expect(
      screen.getByText('Your receipt checked off 2 items'),
    ).toBeInTheDocument();
    expect(screen.getByText(/planned about \$6\.00/)).toBeInTheDocument();
    expect(screen.getByText(/\$5\.90/)).toBeInTheDocument();
  });

  it('omits the planned figure when nothing was estimated', () => {
    render(
      <CloseoutSummaryBanner
        listId="l1"
        closeout={summary({ plannedTotal: 0 })}
      />,
    );
    expect(
      screen.getByText(/comes to \$5\.90 for these items/),
    ).toBeInTheDocument();
  });

  it('renders nothing when no items matched', () => {
    const { container } = render(
      <CloseoutSummaryBanner
        listId="l1"
        closeout={summary({ matchedCount: 0 })}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('dismisses and persists the dismissal per (list, receipt)', () => {
    const { unmount } = render(
      <CloseoutSummaryBanner listId="l1" closeout={summary()} />,
    );
    fireEvent.click(screen.getByLabelText('Dismiss'));
    expect(
      screen.queryByText('Your receipt checked off 2 items'),
    ).not.toBeInTheDocument();
    unmount();

    // A fresh mount stays dismissed (persisted).
    render(<CloseoutSummaryBanner listId="l1" closeout={summary()} />);
    expect(
      screen.queryByText('Your receipt checked off 2 items'),
    ).not.toBeInTheDocument();
  });
});
