/**
 * RecipeCostBar cold-start + estimate honesty (plan section 7.3; D13): never a
 * fabricated $0.00 - it renders nothing until something is priced, then shows
 * the cost-to-make total + per-serving + the honest "not yet priced" /
 * "approximate" notes.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { RecipeCost } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonText: ({ children }: any) => <span>{children}</span>,
}));

import RecipeCostBar from './RecipeCostBar';

const cost = (over: Partial<RecipeCost> = {}): RecipeCost => ({
  total: 0,
  pricedCount: 0,
  unpricedCount: 0,
  approxCount: 0,
  cur: 'USD',
  ...over,
});

describe('RecipeCostBar', () => {
  it('renders nothing for a recipe with no ingredients', () => {
    const { container } = render(
      <RecipeCostBar cost={cost()} hasIngredients={false} />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('renders nothing when nothing is priced (no fabricated $0.00)', () => {
    const { container } = render(
      <RecipeCostBar cost={cost({ unpricedCount: 4 })} hasIngredients />,
    );
    expect(container).toBeEmptyDOMElement();
  });

  it('shows the cost-to-make total when priced', () => {
    render(
      <RecipeCostBar
        cost={cost({ total: 1234, pricedCount: 3 })}
        hasIngredients
      />,
    );
    expect(screen.getByText('Cost to make')).toBeInTheDocument();
    expect(screen.getByText('$12.34')).toBeInTheDocument();
  });

  it('shows the per-serving cost when servings are known', () => {
    render(
      <RecipeCostBar
        cost={cost({ total: 1200, pricedCount: 3, perServing: 300 })}
        hasIngredients
      />,
    );
    expect(screen.getByText(/\$3\.00 per serving/i)).toBeInTheDocument();
  });

  it('reports both unpriced and approximate counts honestly', () => {
    render(
      <RecipeCostBar
        cost={cost({
          total: 800,
          pricedCount: 2,
          unpricedCount: 1,
          approxCount: 1,
        })}
        hasIngredients
      />,
    );
    expect(
      screen.getByText(/1 not yet priced, 1 approximate/i),
    ).toBeInTheDocument();
  });

  it('omits the count note when everything is priced exactly', () => {
    render(
      <RecipeCostBar
        cost={cost({ total: 500, pricedCount: 2 })}
        hasIngredients
      />,
    );
    expect(screen.queryByText(/not yet priced/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/approximate/i)).not.toBeInTheDocument();
  });
});
