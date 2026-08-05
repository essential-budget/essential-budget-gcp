/**
 * BasketTotalBar states: never a fabricated $0.00 - it renders nothing until
 * something is priced, then shows the running total + the honest unpriced count.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { BasketSummary } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonText: ({ children }: any) => <span>{children}</span>,
}));

import BasketTotalBar from './BasketTotalBar';

const basket = (over: Partial<BasketSummary> = {}): BasketSummary => ({
  total: 0,
  pricedCount: 0,
  unpricedCount: 0,
  cur: 'USD',
  ...over,
});

describe('BasketTotalBar', () => {
  it('renders nothing for an empty list', () => {
    const { container } = render(
      <BasketTotalBar basket={basket()} hasItems={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when nothing is priced (no fabricated $0.00)', () => {
    const { container } = render(
      <BasketTotalBar basket={basket({ unpricedCount: 3 })} hasItems />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the running total and the unpriced count when partially priced', () => {
    render(
      <BasketTotalBar
        basket={basket({ total: 950, pricedCount: 2, unpricedCount: 1 })}
        hasItems
      />,
    );
    expect(screen.getByText('$9.50')).toBeInTheDocument();
    expect(screen.getByText(/1 item not yet priced/i)).toBeInTheDocument();
  });

  it('shows the chosen trip total instead of the plain estimate', () => {
    render(
      <BasketTotalBar
        basket={basket({ total: 950, pricedCount: 2, unpricedCount: 1 })}
        hasItems
        plan={{ label: 'At Kroger', total: 5840, note: '9 of 11 items' }}
      />,
    );
    expect(screen.getByText('At Kroger')).toBeInTheDocument();
    expect(screen.getByText('$58.40')).toBeInTheDocument();
    expect(screen.getByText('9 of 11 items')).toBeInTheDocument();
    // The plain estimate and its unpriced count are replaced, not stacked.
    expect(screen.queryByText('$9.50')).not.toBeInTheDocument();
    expect(screen.queryByText(/not yet priced/i)).not.toBeInTheDocument();
  });

  it('keeps a plan total with no note clean', () => {
    render(
      <BasketTotalBar
        basket={basket({ total: 950, pricedCount: 2, unpricedCount: 3 })}
        hasItems
        plan={{ label: 'Buying at 2 stores', total: 5410 }}
      />,
    );
    expect(screen.getByText('Buying at 2 stores')).toBeInTheDocument();
    expect(screen.getByText('$54.10')).toBeInTheDocument();
    // The plan owns the caveat: the shopper's own unpriced count answers a
    // different question and would contradict the trip's coverage line.
    expect(screen.queryByText(/not yet priced/i)).not.toBeInTheDocument();
  });

  it('pluralizes the unpriced count and omits it when all priced', () => {
    const { rerender } = render(
      <BasketTotalBar
        basket={basket({ total: 500, pricedCount: 1, unpricedCount: 2 })}
        hasItems
      />,
    );
    expect(screen.getByText(/2 items not yet priced/i)).toBeInTheDocument();

    rerender(
      <BasketTotalBar
        basket={basket({ total: 500, pricedCount: 1, unpricedCount: 0 })}
        hasItems
      />,
    );
    expect(screen.queryByText(/not yet priced/i)).not.toBeInTheDocument();
  });
});
