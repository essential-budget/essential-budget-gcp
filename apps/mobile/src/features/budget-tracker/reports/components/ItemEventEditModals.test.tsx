import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Item, ItemEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { ItemEventEditingController } from '../hooks/useItemEventEditing';
import ItemEventEditModals from './ItemEventEditModals';

// Stub the two inner modals so we can observe exactly what props the unit wires
// to each of them (isOpen, onEditItem bridge, onSaved fan-out).
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/ItemEditModal',
  () => ({
    default: (props: {
      isOpen: boolean;
      item?: Item;
      onClose: () => void;
      onSaved?: () => void;
    }) => (
      <div data-testid="item-edit-modal" data-open={String(props.isOpen)}>
        <span data-testid="item-edit-name">{props.item?.nm ?? 'none'}</span>
        <button onClick={props.onClose}>close-item</button>
        <button onClick={() => props.onSaved?.()}>save-item</button>
      </div>
    ),
  }),
);

vi.mock(
  '@/features/budget-tracker/planner/components/ItemEventEditModal',
  () => ({
    default: (props: {
      isOpen: boolean;
      itemEvent?: ItemEvent;
      onClose: () => void;
      onEditItem?: (item: Item) => void;
      onSaved?: () => void;
    }) => (
      <div data-testid="item-event-edit-modal" data-open={String(props.isOpen)}>
        <button
          onClick={() =>
            props.onEditItem?.({ id: 'parent1', nm: 'Parent' } as Item)
          }
        >
          go-to-parent
        </button>
        <button onClick={props.onClose}>close-event</button>
        <button onClick={() => props.onSaved?.()}>save-event</button>
      </div>
    ),
  }),
);

function makeController(
  overrides: Partial<ItemEventEditingController> = {},
): ItemEventEditingController {
  return {
    editingItemEvent: null,
    editingItem: null,
    editItemEvent: vi.fn(),
    editItem: vi.fn(),
    closeItemEvent: vi.fn(),
    closeItem: vi.fn(),
    ...overrides,
  };
}

describe('ItemEventEditModals', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders both inner modals', () => {
    render(
      <ItemEventEditModals
        controller={makeController()}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('item-edit-modal')).toBeInTheDocument();
    expect(screen.getByTestId('item-event-edit-modal')).toBeInTheDocument();
  });

  it('reflects controller open state on each modal', () => {
    render(
      <ItemEventEditModals
        controller={makeController({
          editingItemEvent: { id: 'e1' } as ItemEvent,
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('item-event-edit-modal')).toHaveAttribute(
      'data-open',
      'true',
    );
    expect(screen.getByTestId('item-edit-modal')).toHaveAttribute(
      'data-open',
      'false',
    );
  });

  it('passes the editing item into the item modal', () => {
    render(
      <ItemEventEditModals
        controller={makeController({
          editingItem: { id: 'item1', nm: 'Rent' } as Item,
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('item-edit-modal')).toHaveAttribute(
      'data-open',
      'true',
    );
    expect(screen.getByTestId('item-edit-name')).toHaveTextContent('Rent');
  });

  it('bridge closes the event modal and opens the parent item via the controller', () => {
    const controller = makeController();
    render(
      <ItemEventEditModals
        controller={controller}
        accounts={[]}
        categories={[]}
      />,
    );

    fireEvent.click(screen.getByText('go-to-parent'));

    expect(controller.closeItemEvent).toHaveBeenCalledTimes(1);
    expect(controller.editItem).toHaveBeenCalledWith({
      id: 'parent1',
      nm: 'Parent',
    });
  });

  it('forwards onSaved to BOTH inner modals', () => {
    const onSaved = vi.fn();
    render(
      <ItemEventEditModals
        controller={makeController()}
        accounts={[]}
        categories={[]}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByText('save-event'));
    expect(onSaved).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('save-item'));
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('wires onClose of each modal to the matching controller close', () => {
    const controller = makeController();
    render(
      <ItemEventEditModals
        controller={controller}
        accounts={[]}
        categories={[]}
      />,
    );

    fireEvent.click(screen.getByText('close-event'));
    expect(controller.closeItemEvent).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('close-item'));
    expect(controller.closeItem).toHaveBeenCalledTimes(1);
  });
});
