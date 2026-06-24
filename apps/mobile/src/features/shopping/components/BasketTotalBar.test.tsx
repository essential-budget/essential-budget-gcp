/**
 * BasketTotalBar cold-start states (cold-start doc sections 2, 5): never a
 * fabricated $0.00; a nudge when nothing is priced; the running total + honest
 * unpriced count otherwise.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { BasketSummary } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonButton: ({ children, onClick }: any) => (
    <button onClick={onClick}>{children}</button>
  ),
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

  it('nudges a scan instead of showing $0.00 when nothing is priced', () => {
    render(<BasketTotalBar basket={basket({ unpricedCount: 3 })} hasItems />);
    expect(
      screen.getByText(/Scan a receipt to start seeing/i),
    ).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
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
