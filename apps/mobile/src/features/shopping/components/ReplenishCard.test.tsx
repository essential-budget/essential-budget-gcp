/**
 * ReplenishCard (plan 7.2): due-to-rebuy chips that tap-to-add; hidden when
 * nothing is due (no nag).
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type {
  ReplenishItem,
  ReplenishResult,
} from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonChip: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonIcon: () => <span />,
  IonLabel: ({ children }: any) => <span>{children}</span>,
}));

import ReplenishCard from './ReplenishCard';

const item = (
  over: Partial<ReplenishItem> & { prod: string },
): ReplenishItem => ({
  nm: over.prod,
  unit: null,
  lastDate: '2026-06-01',
  cadenceDays: 7,
  daysSince: 14,
  overdueDays: 7,
  ...over,
});

describe('ReplenishCard', () => {
  it('renders due items and adds one on tap', () => {
    const onAdd = vi.fn();
    const result: ReplenishResult = {
      state: 'ready',
      items: [item({ prod: 'milk' }), item({ prod: 'eggs' })],
    };
    render(<ReplenishCard result={result} onAdd={onAdd} />);
    expect(screen.getByText('Due to rebuy')).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('Add milk to the list'));
    expect(onAdd).toHaveBeenCalledWith(
      expect.objectContaining({ prod: 'milk' }),
    );
  });

  it('renders nothing when empty (no nag)', () => {
    const { container } = render(
      <ReplenishCard result={{ state: 'empty', items: [] }} onAdd={vi.fn()} />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
