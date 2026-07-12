/**
 * ItemEditModal budget-flow dropdown (the mapping moved off the row into the
 * edit dialog). The dropdown shows only for a product that carries a canonical
 * key; choosing a Flow reports it via onSetBudgetFlow, and "None" clears it.
 * (The component name stays: it edits a shopping PRODUCT, not the budget
 * parent.)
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

const budgetFlows = [
  { id: 'it1', nm: 'Groceries' },
  { id: 'it2', nm: 'Household' },
];

const baseProps = {
  isOpen: true,
  onClose: vi.fn(),
  onSave: vi.fn(async () => {}),
};

beforeEach(() => vi.clearAllMocks());

describe('ItemEditModal budget-flow dropdown', () => {
  it('shows the dropdown for a product with a canonical key, defaulting to the current mapping', () => {
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetFlows={budgetFlows}
        mappedFlowId="it1"
        onSetBudgetFlow={vi.fn()}
      />,
    );
    const select = screen.getByLabelText('Budget flow') as HTMLSelectElement;
    expect(select).toBeInTheDocument();
    expect(select.value).toBe('it1');
    expect(screen.getByText('Groceries')).toBeInTheDocument();
    expect(screen.getByText('Household')).toBeInTheDocument();
  });

  it('maps the product when a Flow is picked', () => {
    const onSetBudgetFlow = vi.fn();
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetFlows={budgetFlows}
        mappedFlowId={null}
        onSetBudgetFlow={onSetBudgetFlow}
      />,
    );
    fireEvent.change(screen.getByLabelText('Budget flow'), {
      target: { value: 'it2' },
    });
    expect(onSetBudgetFlow).toHaveBeenCalledWith('it2');
  });

  it('clears the mapping when "None" is picked', () => {
    const onSetBudgetFlow = vi.fn();
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: 'milk' })}
        budgetFlows={budgetFlows}
        mappedFlowId="it1"
        onSetBudgetFlow={onSetBudgetFlow}
      />,
    );
    fireEvent.change(screen.getByLabelText('Budget flow'), {
      target: { value: '' },
    });
    expect(onSetBudgetFlow).toHaveBeenCalledWith(null);
  });

  it('hides the dropdown for a free-text product with no canonical key', () => {
    render(
      <ItemEditModal
        {...baseProps}
        item={item({ prod: undefined })}
        budgetFlows={budgetFlows}
        onSetBudgetFlow={vi.fn()}
      />,
    );
    expect(screen.queryByLabelText('Budget flow')).not.toBeInTheDocument();
  });

  it('hides the dropdown when no budget flows are provided', () => {
    render(<ItemEditModal {...baseProps} item={item({ prod: 'milk' })} />);
    expect(screen.queryByLabelText('Budget flow')).not.toBeInTheDocument();
  });
});
