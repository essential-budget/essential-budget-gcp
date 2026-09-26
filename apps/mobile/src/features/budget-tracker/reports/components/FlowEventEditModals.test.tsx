import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import type { Flow, FlowEvent } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEventEditingController } from '../hooks/useFlowEventEditing';
import FlowEventEditModals from './FlowEventEditModals';

// Stub the two inner modals so we can observe exactly what props the unit wires
// to each of them (isOpen, onEditFlow bridge, onSaved fan-out).
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: (props: {
      isOpen: boolean;
      flow?: Flow;
      onClose: () => void;
      onSaved?: () => void;
    }) => (
      <div data-testid="flow-edit-modal" data-open={String(props.isOpen)}>
        <span data-testid="flow-edit-name">{props.flow?.nm ?? 'none'}</span>
        <button onClick={props.onClose}>close-flow</button>
        <button onClick={() => props.onSaved?.()}>save-flow</button>
      </div>
    ),
  }),
);

vi.mock(
  '@/features/budget-tracker/planner/components/FlowEventEditModal',
  () => ({
    default: (props: {
      isOpen: boolean;
      flowEvent?: FlowEvent;
      onClose: () => void;
      onEditFlow?: (flow: Flow) => void;
      onSaved?: () => void;
      initialAction?: string;
    }) => (
      <div
        data-testid="flow-event-edit-modal"
        data-open={String(props.isOpen)}
        data-intent={props.initialAction ?? 'none'}
      >
        <button
          onClick={() =>
            props.onEditFlow?.({ id: 'parent1', nm: 'Parent' } as Flow)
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
  overrides: Partial<FlowEventEditingController> = {},
): FlowEventEditingController {
  return {
    editingFlowEvent: null,
    editingFlowEventIntent: undefined,
    editingFlow: null,
    editFlowEvent: vi.fn(),
    editFlow: vi.fn(),
    closeFlowEvent: vi.fn(),
    closeFlow: vi.fn(),
    ...overrides,
  };
}

describe('FlowEventEditModals', () => {
  beforeEach(() => vi.clearAllMocks());

  it('renders both inner modals', () => {
    render(
      <FlowEventEditModals
        controller={makeController()}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('flow-edit-modal')).toBeInTheDocument();
    expect(screen.getByTestId('flow-event-edit-modal')).toBeInTheDocument();
  });

  it('reflects controller open state on each modal', () => {
    render(
      <FlowEventEditModals
        controller={makeController({
          editingFlowEvent: { id: 'e1' } as FlowEvent,
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('flow-event-edit-modal')).toHaveAttribute(
      'data-open',
      'true',
    );
    expect(screen.getByTestId('flow-edit-modal')).toHaveAttribute(
      'data-open',
      'false',
    );
  });

  it('passes the controller intent to the event modal as its initialAction', () => {
    const { rerender } = render(
      <FlowEventEditModals
        controller={makeController({
          editingFlowEvent: { id: 'e1' } as FlowEvent,
          editingFlowEventIntent: 'addTransaction',
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('flow-event-edit-modal')).toHaveAttribute(
      'data-intent',
      'addTransaction',
    );

    rerender(
      <FlowEventEditModals
        controller={makeController({
          editingFlowEvent: { id: 'e1' } as FlowEvent,
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('flow-event-edit-modal')).toHaveAttribute(
      'data-intent',
      'none',
    );
  });

  it('passes the editing flow into the flow modal', () => {
    render(
      <FlowEventEditModals
        controller={makeController({
          editingFlow: { id: 'flow1', nm: 'Rent' } as Flow,
        })}
        accounts={[]}
        categories={[]}
      />,
    );
    expect(screen.getByTestId('flow-edit-modal')).toHaveAttribute(
      'data-open',
      'true',
    );
    expect(screen.getByTestId('flow-edit-name')).toHaveTextContent('Rent');
  });

  it('bridge closes the event modal and opens the parent flow via the controller', () => {
    const controller = makeController();
    render(
      <FlowEventEditModals
        controller={controller}
        accounts={[]}
        categories={[]}
      />,
    );

    fireEvent.click(screen.getByText('go-to-parent'));

    expect(controller.closeFlowEvent).toHaveBeenCalledTimes(1);
    expect(controller.editFlow).toHaveBeenCalledWith({
      id: 'parent1',
      nm: 'Parent',
    });
  });

  it('forwards onSaved to BOTH inner modals', () => {
    const onSaved = vi.fn();
    render(
      <FlowEventEditModals
        controller={makeController()}
        accounts={[]}
        categories={[]}
        onSaved={onSaved}
      />,
    );

    fireEvent.click(screen.getByText('save-event'));
    expect(onSaved).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('save-flow'));
    expect(onSaved).toHaveBeenCalledTimes(2);
  });

  it('wires onClose of each modal to the matching controller close', () => {
    const controller = makeController();
    render(
      <FlowEventEditModals
        controller={controller}
        accounts={[]}
        categories={[]}
      />,
    );

    fireEvent.click(screen.getByText('close-event'));
    expect(controller.closeFlowEvent).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('close-flow'));
    expect(controller.closeFlow).toHaveBeenCalledTimes(1);
  });
});
