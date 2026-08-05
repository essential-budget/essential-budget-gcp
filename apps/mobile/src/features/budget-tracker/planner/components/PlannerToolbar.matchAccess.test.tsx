/**
 * Match Transactions access rules on the Planner toolbar.
 *
 * Matching runs deterministically on the backend and calls no AI provider, so
 * it carries no subscription requirement: edit access is the whole
 * entitlement. A read-only collaborator must not see the button at all,
 * matching every other mutating toolbar action.
 *
 * Regression cover for two defects found during the S3 documentation sweep:
 * a free editor was blocked from a feature that costs nothing to run, and the
 * button was reachable by users who could not use it.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import { FlowEventStatus } from '@my-eb-app/shared/types/budget-tracker';
import type { FlowEvent } from '@my-eb-app/shared/types/budget-tracker';

const { mockService, mockPermission } = vi.hoisted(() => {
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
    mockPermission: {
      current: { permission: 'owner', canEditContent: true },
    },
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    budgetTrackerService: mockService,
    currency: 'USD',
  }),
}));
vi.mock('@/core/contexts/DateFormatContext', () => ({
  useDateFormatContext: () => ({ dateFormat: 'MM/DD/YYYY' }),
}));
vi.mock('@/features/budget-tracker/hooks', () => ({
  useBudgetPermission: () => mockPermission.current,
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
vi.mock('./ExportMenu', () => ({ default: () => null }));
vi.mock('./CalendarDateRangeNavigator', () => ({ default: () => null }));
vi.mock('@/core/components/ForecastPeriodButton', () => ({
  ForecastPeriodButton: () => null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => null }));
vi.mock('@/core/components/IconButton', () => ({ IconButton: () => null }));
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: () => null,
}));
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({ default: () => null }),
);
vi.mock('./FlowEventEditModal', () => ({ default: () => null }));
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

function makeEvent(id: string): FlowEvent {
  return {
    id,
    pos: 1,
    nm: `Event ${id}`,
    amt: 100,
    sts: FlowEventStatus.Scheduled,
    payOn: new Date('2026-01-15T12:00:00.000Z'),
    schId: 'sch-1',
    item: { id: 'flow-1', bgt: 'budget-1' },
  } as unknown as FlowEvent;
}

const matchButton = () =>
  screen.queryByRole('button', { name: 'Match Transactions' });

beforeEach(() => {
  vi.clearAllMocks();
  mockPermission.current = { permission: 'owner', canEditContent: true };
});

describe('Match Transactions access on the Planner toolbar', () => {
  it('renders for an owner when the planner has rows', () => {
    render(
      <PlannerToolbar
        onImportTransactions={vi.fn()}
        flowEvents={[makeEvent('e1')]}
      />,
    );

    const button = matchButton();
    expect(button).toBeTruthy();
    expect(button).not.toBeDisabled();
  });

  it('renders enabled for an editor with no subscription: matching is not a paid feature', () => {
    mockPermission.current = { permission: 'edit', canEditContent: true };

    render(
      <PlannerToolbar
        onImportTransactions={vi.fn()}
        flowEvents={[makeEvent('e1')]}
      />,
    );

    const button = matchButton();
    expect(button).toBeTruthy();
    expect(button).not.toBeDisabled();
  });

  it('never renders the old "Requires premium or owner access" state', () => {
    mockPermission.current = { permission: 'edit', canEditContent: true };

    render(
      <PlannerToolbar
        onImportTransactions={vi.fn()}
        flowEvents={[makeEvent('e1')]}
      />,
    );

    expect(
      screen.queryByRole('button', {
        name: 'Requires premium or owner access',
      }),
    ).toBeNull();
  });

  it('does not render at all for a read-only collaborator', () => {
    mockPermission.current = { permission: 'view', canEditContent: false };

    render(
      <PlannerToolbar
        onImportTransactions={vi.fn()}
        flowEvents={[makeEvent('e1')]}
      />,
    );

    expect(matchButton()).toBeNull();
  });

  it('does not render when the caller withholds the handler', () => {
    render(<PlannerToolbar flowEvents={[makeEvent('e1')]} />);

    expect(matchButton()).toBeNull();
  });

  it('is disabled when the planner is showing no rows', () => {
    render(<PlannerToolbar onImportTransactions={vi.fn()} flowEvents={[]} />);

    expect(matchButton()).toBeDisabled();
  });
});
