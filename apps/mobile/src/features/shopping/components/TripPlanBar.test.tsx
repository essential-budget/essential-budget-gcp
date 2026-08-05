/**
 * TripPlanBar: the one-stop vs split decision. It states both real totals, it
 * never renders a locked teaser, and tapping the active plan clears it.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { ListStoreComparison } from '@my-eb-app/shared/schemas/budget-tracker';

import TripPlanBar, { splitStoreCount } from './TripPlanBar';

function comparison(
  over: Partial<ListStoreComparison> = {},
): ListStoreComparison {
  return {
    state: 'ready',
    cur: 'USD',
    basketCount: 3,
    pricedCount: 3,
    cheapestStore: 'Kroger',
    cheapestStoreTotal: 5840,
    cheapestStoreCoverage: 3,
    splitTotal: 5410,
    savedBySplitting: 430,
    perItem: [
      {
        prod: 'milk',
        name: 'milk',
        unit: null,
        store: 'Aldi',
        qty: 1,
        price: 280,
        lineTotal: 280,
        onestopPrice: null,
      },
      {
        prod: 'eggs',
        name: 'eggs',
        unit: null,
        store: 'Kroger',
        qty: 1,
        price: 250,
        lineTotal: 250,
        onestopPrice: null,
      },
      {
        prod: 'beef',
        name: 'beef',
        unit: null,
        store: 'Kroger',
        qty: 1,
        price: 600,
        lineTotal: 600,
        onestopPrice: null,
      },
    ],
    stores: [],
    ...over,
  };
}

describe('TripPlanBar', () => {
  it('states both plans with their own totals and the saving', () => {
    render(
      <TripPlanBar comparison={comparison()} plan={null} onChange={vi.fn()} />,
    );

    expect(screen.getByText('One stop')).toBeInTheDocument();
    expect(screen.getByText('Kroger')).toBeInTheDocument();
    expect(screen.getByText('$58.40')).toBeInTheDocument();

    expect(screen.getByText('2 stops')).toBeInTheDocument();
    expect(screen.getByText('$54.10')).toBeInTheDocument();
    expect(screen.getByText('save $4.30')).toBeInTheDocument();
  });

  it('renders nothing until two stores can be compared', () => {
    const { container } = render(
      <TripPlanBar
        comparison={comparison({ state: 'sparse' })}
        plan={null}
        onChange={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when one store carries the whole basket', () => {
    const single = comparison({
      perItem: comparison().perItem.map((p) => ({ ...p, store: 'Kroger' })),
    });
    const { container } = render(
      <TripPlanBar comparison={single} plan={null} onChange={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
    expect(splitStoreCount(single)).toBe(1);
  });

  it('shows no lock, no teaser and no scan prompt', () => {
    render(
      <TripPlanBar comparison={comparison()} plan={null} onChange={vi.fn()} />,
    );
    expect(screen.queryByText(/unlock/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/scan a receipt/i)).not.toBeInTheDocument();
  });

  it('marks the chosen plan pressed and clears it when tapped again', () => {
    const onChange = vi.fn();
    render(
      <TripPlanBar
        comparison={comparison()}
        plan="split"
        onChange={onChange}
      />,
    );

    const split = screen.getByRole('button', { name: /2 stops/i });
    expect(split).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('button', { name: /one stop/i })).toHaveAttribute(
      'aria-pressed',
      'false',
    );

    fireEvent.click(split);
    expect(onChange).toHaveBeenCalledWith(null);
  });

  it('selects a plan that is not currently active', () => {
    const onChange = vi.fn();
    render(
      <TripPlanBar comparison={comparison()} plan={null} onChange={onChange} />,
    );
    fireEvent.click(screen.getByRole('button', { name: /one stop/i }));
    expect(onChange).toHaveBeenCalledWith('onestop');
  });

  it('says how much of the priced basket the one-stop store carries', () => {
    render(
      <TripPlanBar
        comparison={comparison({ cheapestStoreCoverage: 2 })}
        plan={null}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText('carries 2 of 3')).toBeInTheDocument();
  });

  it('omits the coverage note when one stop covers everything priced', () => {
    render(
      <TripPlanBar comparison={comparison()} plan={null} onChange={vi.fn()} />,
    );
    expect(screen.queryByText(/^carries /i)).not.toBeInTheDocument();
  });

  it('says how much of the whole list the plan could price', () => {
    render(
      <TripPlanBar
        comparison={comparison({ basketCount: 6, pricedCount: 3 })}
        plan={null}
        onChange={vi.fn()}
      />,
    );
    expect(
      screen.getByText('Priced for 3 of 6 items on this list.'),
    ).toBeInTheDocument();
  });

  it('omits the coverage line when every item on the list is priced', () => {
    render(
      <TripPlanBar comparison={comparison()} plan={null} onChange={vi.fn()} />,
    );
    expect(screen.queryByText(/on this list/i)).not.toBeInTheDocument();
  });

  it('omits the saving when splitting saves nothing', () => {
    render(
      <TripPlanBar
        comparison={comparison({ savedBySplitting: 0 })}
        plan={null}
        onChange={vi.fn()}
      />,
    );
    expect(screen.queryByText(/^save /i)).not.toBeInTheDocument();
  });
});
