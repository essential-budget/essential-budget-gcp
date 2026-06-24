/**
 * ItemRow price-cell states (plan section 7.1; cold-start doc section 5): your
 * price, a community estimate with its geo level, and the unpriced "Scan to see
 * your price" affordance - never $0.00. Plus check-off + delete wiring.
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

  it('shows the scan affordance and no zero when unpriced', () => {
    const onScan = vi.fn();
    render(
      <ItemRow
        item={item({ estSource: 'none' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        onScan={onScan}
      />,
    );
    const scan = screen.getByText(/Scan to see your price/i);
    expect(scan).toBeInTheDocument();
    expect(screen.queryByText(/\$0\.00/)).not.toBeInTheDocument();
    fireEvent.click(scan);
    expect(onScan).toHaveBeenCalled();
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

describe('ItemRow budget-mapping affordance', () => {
  it('shows the mapped budget item name when mapped', () => {
    render(
      <ItemRow
        item={item({ prod: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        mapping={{ name: 'Groceries', viaOverride: false }}
        onMap={noop}
      />,
    );
    expect(screen.getByText('Budget: Groceries')).toBeInTheDocument();
  });

  it('marks a one-off override with "(once)"', () => {
    render(
      <ItemRow
        item={item({ prod: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        mapping={{ name: 'Household', viaOverride: true }}
        onMap={noop}
      />,
    );
    expect(screen.getByText('Budget: Household (once)')).toBeInTheDocument();
  });

  it('prompts to set a budget item when the product is unmapped', () => {
    render(
      <ItemRow
        item={item({ prod: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        mapping={null}
        onMap={noop}
      />,
    );
    expect(screen.getByText('Set budget item')).toBeInTheDocument();
  });

  it('hides the affordance for an item with no canonical key', () => {
    render(
      <ItemRow
        item={item({ prod: undefined })}
        cur="USD"
        onToggle={noop}
        onEdit={noop}
        onDelete={noop}
        onMap={noop}
      />,
    );
    expect(screen.queryByText('Set budget item')).not.toBeInTheDocument();
  });

  it('opens the picker without triggering edit (stops propagation)', () => {
    const onMap = vi.fn();
    const onEdit = vi.fn();
    render(
      <ItemRow
        item={item({ prod: 'milk' })}
        cur="USD"
        onToggle={noop}
        onEdit={onEdit}
        onDelete={noop}
        mapping={null}
        onMap={onMap}
      />,
    );
    fireEvent.click(screen.getByText('Set budget item'));
    expect(onMap).toHaveBeenCalledTimes(1);
    expect(onEdit).not.toHaveBeenCalled();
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
