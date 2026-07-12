/**
 * PlannerToolbar -> FlowEventEditModal wiring.
 *
 * The toolbar owns the planner's edit entry point: `ref.handleEdit(event?)`
 * snapshots the event for the modal (the live selectedFlowEvent prop can be
 * dropped by grid re-emits while the modal is open) and re-selects a
 * double-tapped event in the service before opening. This wiring previously
 * had no test; it broke silently once during the iOS double-tap work.
 */

import React, { createRef } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, act } from '@testing-library/react';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockService } = vi.hoisted(() => {
  const subject = () => ({ subscribe: () => ({ unsubscribe: () => {} }) });
  return {
    mockService: {
      selectFlowEvent: vi.fn(),
      accounts$: subject(),
      categories$: subject(),
      selectedBudget$: subject(),
    },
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
  useAppToast: () => ({ present: vi.fn(), presentApiError: vi.fn() }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn() }),
}));
vi.mock('@/core/services/ColumnStateService', () => ({
  columnStateService: { getVisibleColumnIds: vi.fn(async () => []) },
}));
vi.mock('@/utils/fileSaver', () => ({ setToastHandler: vi.fn() }));

// Chrome around the wiring under test - render nothing.
vi.mock('@/core/components/EBToolbar', () => ({ EBToolbar: () => null }));
vi.mock('./ExportMenu', () => ({ default: () => null }));
vi.mock('./CalendarDateRangeNavigator', () => ({ default: () => null }));
vi.mock('@/core/components/ForecastPeriodButton', () => ({
  ForecastPeriodButton: () => null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/IconButton', () => ({ IconButton: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: () => null,
  }),
);
// The modal under the wiring: surface which event it was opened with.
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

import PlannerToolbar, { type PlannerToolbarRef } from './PlannerToolbar';

function makeEvent(id: string): FlowEvent {
  return {
    id,
    pos: 1,
    nm: `Event ${id}`,
    amt: 100,
    payOn: new Date('2026-01-15T12:00:00.000Z'),
    sts: FlowEventStatus.Scheduled,
    schId: 'sch-1',
    item: { id: 'item-1', bgt: 'budget-1' },
  } as unknown as FlowEvent;
}

beforeEach(() => {
  mockService.selectFlowEvent.mockReset();
});

describe('PlannerToolbar edit wiring', () => {
  it('handleEdit() with no argument opens the modal on the selected event', async () => {
    const ref = createRef<PlannerToolbarRef>();
    const selected = makeEvent('sel-1');
    const { findByTestId } = render(
      <PlannerToolbar ref={ref} selectedFlowEvent={selected} />,
    );

    act(() => ref.current!.handleEdit());

    expect((await findByTestId('event-modal')).textContent).toBe('sel-1');
    // Already the selected event: no redundant re-select.
    expect(mockService.selectFlowEvent).not.toHaveBeenCalled();
  });

  it('handleEdit(other) re-selects the passed event, then opens the modal on it', async () => {
    const ref = createRef<PlannerToolbarRef>();
    const selected = makeEvent('sel-1');
    const doubleTapped = makeEvent('tap-2');
    const { findByTestId } = render(
      <PlannerToolbar ref={ref} selectedFlowEvent={selected} />,
    );

    act(() => ref.current!.handleEdit(doubleTapped));

    expect((await findByTestId('event-modal')).textContent).toBe('tap-2');
    expect(mockService.selectFlowEvent).toHaveBeenCalledWith(doubleTapped);
  });

  it('handleEdit() with nothing selected does not open the modal', () => {
    const ref = createRef<PlannerToolbarRef>();
    const { queryByTestId } = render(<PlannerToolbar ref={ref} />);

    act(() => ref.current!.handleEdit());

    expect(queryByTestId('event-modal')).toBeNull();
  });
});
