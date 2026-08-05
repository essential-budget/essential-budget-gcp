/**
 * AisleSection: a divider header plus its item rows (plan section 7.2). It is a
 * pure pass-through that forwards each row's check/edit/delete/scan plus the
 * budget-mapping and assignee (7.1b) resolvers/handlers down to ItemRow, binding
 * the per-item callbacks. ItemRow is mocked so this asserts the wiring, not the
 * row internals.
 */
import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { EnrichedShoppingListItem } from '@my-eb-app/shared/schemas/budget-tracker';
import type { ItemGroup } from './groupItems';

vi.mock('@ionic/react', () => ({
  IonItemGroup: ({ children }: any) => <div>{children}</div>,
  IonItemDivider: ({ children }: any) => <div>{children}</div>,
  IonLabel: ({ children }: any) => <span>{children}</span>,
  IonNote: ({ children }: any) => <span>{children}</span>,
}));

// ItemRow reduced to a marker that surfaces the props AisleSection binds.
vi.mock('./ItemRow', () => ({
  default: ({ item, assigneeLabel, onAssign, onToggle, onDelete }: any) => (
    <div>
      <span>row-{item.nm}</span>
      <span>
        asg-{item.nm}-{String(assigneeLabel)}
      </span>
      <button onClick={() => onAssign?.()}>assign-{item.nm}</button>
      <button onClick={() => onToggle(true)}>toggle-{item.nm}</button>
      <button onClick={onDelete}>del-{item.nm}</button>
    </div>
  ),
}));

import AisleSection from './AisleSection';

const item = (nm: string, asgn?: string): EnrichedShoppingListItem => ({
  id: nm,
  listId: 'l',
  bgt: 'b',
  taxonomyVer: 1,
  nm,
  qty: 1,
  chk: false,
  sort: 0,
  cre: new Date(),
  upd: new Date(),
  ver: 1,
  estSource: 'none',
  ...(asgn ? { asgn } : {}),
});

const group: ItemGroup = {
  key: 'g',
  title: 'Dairy',
  items: [item('milk', 'u-sam'), item('eggs')],
};

function renderSection(
  over: Partial<React.ComponentProps<typeof AisleSection>> = {},
) {
  const props: React.ComponentProps<typeof AisleSection> = {
    group,
    cur: 'USD',
    onToggle: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    ...over,
  };
  render(<AisleSection {...props} />);
  return props;
}

describe('AisleSection', () => {
  it('renders the aisle title and a row per item', () => {
    renderSection();
    expect(screen.getByText('Dairy')).toBeInTheDocument();
    expect(screen.getByText('row-milk')).toBeInTheDocument();
    expect(screen.getByText('row-eggs')).toBeInTheDocument();
  });

  it('shows a store section subtotal when the trip plan supplies one', () => {
    renderSection({
      group: { ...group, key: 'Kroger', title: 'Kroger', subtotal: 5840 },
    });
    expect(screen.getByText('Kroger')).toBeInTheDocument();
    expect(screen.getByText('$58.40')).toBeInTheDocument();
  });

  it('shows no subtotal on an aisle section', () => {
    renderSection();
    expect(screen.queryByText(/^\$/)).not.toBeInTheDocument();
  });

  it("resolves each row's assignee label via resolveAssignee", () => {
    renderSection({
      resolveAssignee: (it) => (it.asgn === 'u-sam' ? 'Sam' : null),
    });
    expect(screen.getByText('asg-milk-Sam')).toBeInTheDocument();
    expect(screen.getByText('asg-eggs-null')).toBeInTheDocument();
  });

  it("binds onAssign to the specific row's item", () => {
    const onAssign = vi.fn();
    renderSection({ onAssign });
    fireEvent.click(screen.getByText('assign-eggs'));
    expect(onAssign).toHaveBeenCalledWith(
      expect.objectContaining({ nm: 'eggs' }),
    );
  });

  it('passes no assignee label/handler when assignment is unavailable', () => {
    renderSection();
    // resolveAssignee absent -> label null; onAssign absent -> ItemRow gets undefined.
    expect(screen.getByText('asg-milk-null')).toBeInTheDocument();
  });

  it('binds toggle and delete to the right item', () => {
    const onToggle = vi.fn();
    const onDelete = vi.fn();
    renderSection({ onToggle, onDelete });
    fireEvent.click(screen.getByText('toggle-milk'));
    expect(onToggle).toHaveBeenCalledWith(
      expect.objectContaining({ nm: 'milk' }),
      true,
    );
    fireEvent.click(screen.getByText('del-eggs'));
    expect(onDelete).toHaveBeenCalledWith(
      expect.objectContaining({ nm: 'eggs' }),
    );
  });
});
