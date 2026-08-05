/**
 * ItemRow price-cell states (plan section 7.1): your price, a community estimate
 * with its geo level, and the unpriced state (renders nothing, never $0.00).
 * Plus check-off, delete, and assignee wiring. The budget-item mapping lives in
 * the edit dialog now, not on the row.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@ionic/react', () => ({
  IonItemSliding: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children, onClick }: any) => (
    <div onClick={onClick}>{children}</div>
  ),
  IonItemOptions: ({ children }: any) => <div>{children}</div>,
  IonItemOption: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
  IonCheckbox: ({ checked, onIonChange, onClick, ...rest }: any) => (
    <input
      type="checkbox"
      aria-label={rest['aria-label']}
      checked={checked}
      onClick={onClick}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
  IonLabel: ({ children }: any) => <div>{children}</div>,
  IonNote: ({ children }: any) => <span>{children}</span>,
  IonButton: ({ children, onClick, ...rest }: any) => (
    <button aria-label={rest['aria-label']} onClick={onClick}>
      {children}
    </button>
  ),
}));

import ItemRow from './ItemRow';

function item(
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem {
  return {
    id: 'i1',
    listId: 'l',
    bgt: 'b',
    taxonomyVer: 1,
    nm: 'milk',
    qty: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
    ...over,
  };
}

const noop = () => {};

describe('ItemRow price cell', () => {
  it('shows the personal price labelled "your price"', () => {
    render(
      <ItemRow
        item={item({
          estSource: 'personal',
          estUnitPrice: 350,
          lineTotal: 700,
        })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('$7.00')).toBeInTheDocument();
    expect(screen.getByText('your price')).toBeInTheDocument();
    expect(
      screen.queryByText(/Scan to see your price/i),
    ).not.toBeInTheDocument();
  });

  it('flags an above-your-norm item instead of the source label', () => {
    render(
      <ItemRow
        item={item({
          estSource: 'personal',
          estUnitPrice: 500,
          lineTotal: 500,
          aboveNorm: true,
        })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('$5.00')).toBeInTheDocument();
    expect(screen.getByText('above usual')).toBeInTheDocument();
    expect(screen.queryByText('your price')).not.toBeInTheDocument();
  });

  it('shows a community estimate with the geo level and a ~ prefix', () => {
    render(
      <ItemRow
        item={item({
          estSource: 'community',
          communityLevel: 'S',
          estUnitPrice: 600,
          lineTotal: 600,
        })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('~$6.00')).toBeInTheDocument();
    expect(screen.getByText('in your state')).toBeInTheDocument();
  });

  it('renders no price (and no $0.00) when unpriced', () => {
    render(
      <ItemRow
        item={item({ estSource: 'none' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    // A plain row: no fabricated zero and no tap-out-to-scan affordance.
    expect(
      screen.queryByText(/Scan to see your price/i),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
    expect(screen.getByText('milk')).toBeInTheDocument();
  });

  it('toggles check-off and deletes via the options', () => {
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    render(
      <ItemRow
        item={item({ nm: 'eggs' })}
        cur="USD"
        onToggle={onToggle}
        onEdit={noop}
        onDelete={onDelete}
      />,
    );
    fireEvent.click(screen.getByLabelText('Check off eggs'));
    expect(onToggle).toHaveBeenCalledWith(true);

    fireEvent.click(screen.getByLabelText('Delete eggs'));
    expect(onDelete).toHaveBeenCalled();
  });
});

describe('ItemRow on a chosen trip plan', () => {
  it('shows the store price for the row, at its quantity', () => {
    render(
      <ItemRow
        item={item({ estSource: 'manual', estUnitPrice: 599, lineTotal: 599 })}
        cur="USD"
        planPrice={430}
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('$4.30')).toBeInTheDocument();
    // The plan price replaces the shopper's own estimate rather than sitting
    // beside it, so the row and its section subtotal are the same arithmetic.
    expect(screen.queryByText('$5.99')).not.toBeInTheDocument();
    expect(screen.queryByText('set price')).not.toBeInTheDocument();
  });

  it('multiplies the store price by the row quantity', () => {
    render(
      <ItemRow
        item={item({ qty: 3, estSource: 'none' })}
        cur="USD"
        planPrice={430}
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('$12.90')).toBeInTheDocument();
  });

  it('prices an item the plan cannot cover the usual way', () => {
    render(
      <ItemRow
        item={item({
          estSource: 'personal',
          estUnitPrice: 350,
          lineTotal: 350,
        })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.getByText('$3.50')).toBeInTheDocument();
    expect(screen.getByText('your price')).toBeInTheDocument();
  });
});

describe('ItemRow assignee affordance (7.1b)', () => {
  it('prompts to assign when the item is unassigned', () => {
    render(
      <ItemRow
        item={item({ nm: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        onAssign={noop}
      />,
    );
    expect(screen.getByText('Assign')).toBeInTheDocument();
  });

  it('shows the assignee label when assigned and resolved', () => {
    render(
      <ItemRow
        item={item({ nm: 'milk', asgn: 'u-sam' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        assigneeLabel="Sam"
        onAssign={noop}
      />,
    );
    expect(screen.getByText('For Sam')).toBeInTheDocument();
  });

  it('reads "For you" on the viewer\'s own item, never "For Mine"', () => {
    render(
      <ItemRow
        item={item({ nm: 'milk', asgn: 'me' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        assigneeLabel="you"
        onAssign={noop}
      />,
    );
    expect(screen.getByText('For you')).toBeInTheDocument();
    expect(screen.queryByText('For Mine')).not.toBeInTheDocument();
  });

  it('shows a neutral "Assigned" when the label is not yet resolved', () => {
    render(
      <ItemRow
        item={item({ nm: 'milk', asgn: 'u-sam' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        assigneeLabel={null}
        onAssign={noop}
      />,
    );
    expect(screen.getByText('Assigned')).toBeInTheDocument();
  });

  it('hides the affordance when assignment is unavailable (no onAssign)', () => {
    render(
      <ItemRow
        item={item({ nm: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
      />,
    );
    expect(screen.queryByText('Assign')).not.toBeInTheDocument();
  });

  it('opens the assignee picker without triggering edit (stops propagation)', () => {
    const onAssign = vi.fn();
    const onEdit = vi.fn();
    render(
      <ItemRow
        item={item({ nm: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={onEdit}
        onDelete={noop}
        onAssign={onAssign}
      />,
    );
    fireEvent.click(screen.getByText('Assign'));
    expect(onAssign).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
  });
});
