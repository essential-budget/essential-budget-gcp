/**
 * ItemEditModal budget-item dropdown (the mapping moved off the row into the
 * edit dialog). The dropdown shows only for a product that carries a canonical
 * key; choosing an Item reports it via onSetBudgetItem, and "None" clears it.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ isOpen, children }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));
vi.mock('@ionic/react', () => ({
  IonList: ({ children }: any) => <div>{children}</div>,
  IonItem: ({ children }: any) => <div>{children}</div>,
  IonInput: ({ value, onIonInput, ...rest }: any) => (
    <input
      aria-label={rest['aria-label']}
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonTextarea: ({ value, onIonInput, ...rest }: any) => (
    <textarea
      aria-label={rest['aria-label']}
      value={value}
      onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
    />
  ),
  IonSelect: ({ children, value, onIonChange, ...rest }: any) => (
    <select
      aria-label={rest['aria-label']}
      value={value}
      onChange={(e) => onIonChange?.({ detail: { value: e.target.value } })}
    >
      {children}
    </select>
  ),
  IonSelectOption: ({ children, value }: any) => (
    <option value={value}>{children}</option>
  ),
}));

import ItemEditModal from './ItemEditModal';

function item(
  over: Partial<EnrichedShoppingListItem> = {},
): EnrichedShoppingListItem {
  return {
    id: 'i1',
    listId: 'l1',
    bgt: 'b1',
    nm: 'Milk',
    qty: 1,
    taxonomyVer: 1,
    chk: false,
    sort: 0,
    cre: new Date(),
    upd: new Date(),
    ver: 1,
    estSource: 'none',
    ...over,
  };
}

const budgetItems = [
  { id: 'it1', nm: 'Groceries' },
  { id: 'it2', nm: 'Household' },
];

const baseProps = {
  isOpen: true,
  onClose: vi.fn(),
  onSave: vi.fn(async () => {}),
};

beforeEach(() => vi.clearAllMocks());

describe('ItemEditModal budget-item dropdown', () => {
  it('shows the dropdown for a product with a canonical key, defaulting to the current mapping', () => {
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetItems={budgetItems}
        mappedItemId="it1"
        onSetBudgetItem={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Budget item') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('it1');
    expect(screen.getByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('Household')).toBeInTheDocument();
  });

  it('maps the product when an Item is picked', () => {
    const onSetBudgetItem = vi.fn();
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetItems={budgetItems}
        mappedItemId={null}
        onSetBudgetItem={onSetBudgetItem}
      />,
    );
    fireEvent.change(screen.getByLabelText('Budget item'), {
      target: { value: 'it2' },
    });
    expect(onSetBudgetItem).toHaveBeenCalledWith('it2');
  });

  it('clears the mapping when "None" is picked', () => {
    const onSetBudgetItem = vi.fn();
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetItems={budgetItems}
        mappedItemId="it1"
        onSetBudgetItem={onSetBudgetItem}
      />,
    );
    fireEvent.change(screen.getByLabelText('Budget item'), {
      target: { value: '' },
    });
    expect(onSetBudgetItem).toHaveBeenCalledWith(null);
  });

  it('hides the dropdown for a free-text product with no canonical key', () => {
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: undefined })}
        budgetItems={budgetItems}
        onSetBudgetItem={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Budget item')).not.toBeInTheDocument();
  });

  it('hides the dropdown when no budget items are provided', () => {
    render(<ItemEditModal {...baseProps} item={item({ prod: 'milk' })} />);
    expect(screen.queryByLabelText('Budget item')).not.toBeInTheDocument();
  });
});
