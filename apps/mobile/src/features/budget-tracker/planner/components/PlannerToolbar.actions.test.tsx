/**
 * PlannerToolbar action wiring: Add Flow, pay/resolve/delete on the selected
 * flow event, the no-transactions resolve confirmation, and the export error
 * guard. Renders the real toolbar with an EBToolbar stub that exposes every
 * toolbar item as a clickable button, so each onClick handler genuinely runs.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockService, mockRequest, mockPresentApiError } = vi.hoisted(() => {
  const subject = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    mockService: {
      selectFlowEvent: vi.fn(),
      selectFlow: vi.fn(),
      payFlowEvent: vi.fn(),
      resolveFlowEvent: vi.fn(),
      deleteFlowEvent: vi.fn(),
      needsBalanceConfirmation: vi.fn().mockReturnValue(false),
      accounts$: subject(),
      categories$: subject(),
      selectedBudget$: subject(),
    },
    mockRequest: vi.fn(async (fn: (opts: unknown) => unknown) => fn({})),
    mockPresentApiError: vi.fn(),
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    currency: 'USD',
    canAccessPremiumFeatures: true,
  }),
}));
vi.mock('@/core/contexts/DateFormatContext', () => ({
  useDateFormatContext: () => ({ dateFormat: 'MM/DD/YYYY' }),
}));
vi.mock('@/features/budget-tracker/hooks', () => ({
  useBudgetPermission: () => ({ permission: 'owner', canEditContent: true }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({
    present: vi.fn(),
    presentApiError: mockPresentApiError,
  }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: mockRequest }),
}));
vi.mock('@/core/services/ColumnStateService', () => ({
  columnStateService: { getVisibleColumnIds: vi.fn(async () => []) },
}));
vi.mock('@/utils/fileSaver', () => ({ setToastHandler: vi.fn() }));

// EBToolbar stub: expose every toolbar item as a real button so the
// per-item onClick handlers under test genuinely execute.
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftItems = [], rightItems = [] }: any) => (
    <div>
      {[...leftItems, ...rightItems].map((item: any) => (
        <button
          key={item.id}
          aria-label={item.label}
          disabled={item.disabled}
          onClick={item.onClick}
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));
vi.mock('./ExportMenu', () => ({
  default: ({ isOpen, onExcelExport, onCSVExport }: any) =>
    isOpen ? (
      <div>
        <button aria-label="Export Excel now" onClick={onExcelExport}>
          Export Excel now
        </button>
        <button aria-label="Export CSV now" onClick={onCSVExport}>
          Export CSV now
        </button>
      </div>
    ) : null,
}));
vi.mock('./CalendarDateRangeNavigator', () => ({ default: () => null }));
vi.mock('@/core/components/ForecastPeriodButton', () => ({
  ForecastPeriodButton: () => null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/IconButton', () => ({ IconButton: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="resolve-confirm">
        <h1>{title}</h1>
        {children}
      </div>
    ) : null,
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({ isOpen, flow, onClose }: any) =>
      isOpen ? (
        <div data-testid="add-flow-modal">
          {flow?.nm ?? 'new'}
          <button data-testid="close-add-flow" onClick={onClose} />
        </div>
      ) : null,
  }),
);
vi.mock('./FlowEventEditModal', () => ({
  default: ({ isOpen, flowEvent }: any) =>
    isOpen ? (
      <div data-testid="event-modal">{flowEvent?.id ?? 'none'}</div>
    ) : null,
}));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonPopover: ({ isOpen, children }: any) =>
      isOpen ? <div>{children}</div> : null,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
  };
});

import PlannerToolbar from './PlannerToolbar';

function makeEvent(id: string, sts = FlowEventStatus.Scheduled): FlowEvent {
  return {
    id,
    pos: 1,
    nm: `Event ${id}`,
    amt: 100,
    sts,
    payOn: new Date('2026-01-15T12:00:00.000Z'),
    schId: 'sch-1',
    item: { id: 'flow-1', bgt: 'budget-1' },
  } as unknown as FlowEvent;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockService.needsBalanceConfirmation.mockReturnValue(false);
  mockRequest.mockImplementation(async (fn: (opts: unknown) => unknown) =>
    fn({}),
  );
});

describe('PlannerToolbar actions', () => {
  it('"Add Flow" clears the selected flow, opens the add editor, and closes it', async () => {
    render(<PlannerToolbar />);

    fireEvent.click(screen.getByRole('button', { name: 'Add Flow' }));

    expect(mockService.selectFlow).toHaveBeenCalledWith(null);
    expect(await screen.findByTestId('add-flow-modal')).toBeTruthy();

    fireEvent.click(screen.getByTestId('close-add-flow'));
    await waitFor(() =>
      expect(screen.queryByTestId('add-flow-modal')).toBeNull(),
    );
  });

  it('pay re-selects the event and pays it through the facade', async () => {
    const selected = makeEvent('e1');
    render(<PlannerToolbar selectedFlowEvent={selected} />);

    fireEvent.click(screen.getByRole('button', { name: 'Mark Event as Paid' }));

    await waitFor(() =>
      expect(mockService.payFlowEvent).toHaveBeenCalledTimes(1),
    );
    expect(mockService.selectFlowEvent).toHaveBeenCalledWith(selected);
  });

  it('resolve without pending balance confirmation resolves directly', async () => {
    const selected = makeEvent('e1');
    render(<PlannerToolbar selectedFlowEvent={selected} />);

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Event' }));

    await waitFor(() =>
      expect(mockService.resolveFlowEvent).toHaveBeenCalledTimes(1),
    );
    expect(screen.queryByTestId('resolve-confirm')).toBeNull();
  });

  it('resolve on a tracking flow with no transactions asks first, then "Resolve Anyway" resolves', async () => {
    mockService.needsBalanceConfirmation.mockReturnValue(true);
    const selected = makeEvent('e1');
    render(<PlannerToolbar selectedFlowEvent={selected} />);

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Event' }));

    const confirm = await screen.findByTestId('resolve-confirm');
    expect(confirm.textContent).toContain(
      'This flow has transaction tracking enabled',
    );
    expect(mockService.resolveFlowEvent).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Anyway' }));
    await waitFor(() =>
      expect(mockService.resolveFlowEvent).toHaveBeenCalledTimes(1),
    );
  });

  it('"Add Transaction" in the confirmation opens the event editor instead of resolving', async () => {
    mockService.needsBalanceConfirmation.mockReturnValue(true);
    const selected = makeEvent('e1');
    render(<PlannerToolbar selectedFlowEvent={selected} />);

    fireEvent.click(screen.getByRole('button', { name: 'Resolve Event' }));
    await screen.findByTestId('resolve-confirm');

    fireEvent.click(screen.getByRole('button', { name: 'Add Transaction' }));

    expect(await screen.findByTestId('event-modal')).toBeTruthy();
    expect(mockService.resolveFlowEvent).not.toHaveBeenCalled();
  });

  it('delete removes the selected event through the facade', async () => {
    const selected = makeEvent('e1');
    render(<PlannerToolbar selectedFlowEvent={selected} />);

    fireEvent.click(screen.getByRole('button', { name: 'Delete Event' }));

    await waitFor(() =>
      expect(mockService.deleteFlowEvent).toHaveBeenCalledWith(selected, {}),
    );
  });

  it('CSV export without the required data surfaces an export error', async () => {
    const events = [makeEvent('e1')];
    render(<PlannerToolbar flowEvents={events} />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Export to Excel or CSV' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Export CSV now' }),
    );

    await waitFor(() =>
      expect(mockPresentApiError).toHaveBeenCalledWith(
        expect.any(Error),
        'export to CSV',
      ),
    );
  });

  it('Excel export without the required data surfaces an export error', async () => {
    const events = [makeEvent('e1')];
    // flowEvents present but allColumns/budget missing -> the guard throws.
    render(<PlannerToolbar flowEvents={events} />);

    fireEvent.click(
      screen.getByRole('button', { name: 'Export to Excel or CSV' }),
    );
    fireEvent.click(
      await screen.findByRole('button', { name: 'Export Excel now' }),
    );

    await waitFor(() =>
      expect(mockPresentApiError).toHaveBeenCalledWith(
        expect.any(Error),
        'export to Excel',
      ),
    );
  });
});
