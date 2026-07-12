import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';

const { mockUseFlowForm, mockScheduleFormProps } = vi.hoisted(() => ({
  mockUseFlowForm: vi.fn(),
  mockScheduleFormProps: vi.fn(),
}));

vi.mock('../hooks/useFlowForm', () => ({
  useFlowForm: mockUseFlowForm,
}));

vi.mock('@/features/budget-tracker/items-mgmt/components/ScheduleForm', () => ({
  default: (props: any) => {
    mockScheduleFormProps(props);
    return <div data-testid="schedule-form-stub" />;
  },
}));

vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ request: vi.fn(), requestOrThrow: vi.fn() }),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({
    currency: 'USD',
    budgetTrackerService: {
      categories$: { subscribe: () => ({ unsubscribe: vi.fn() }) },
      accounts$: { subscribe: () => ({ unsubscribe: vi.fn() }) },
      flows$: { subscribe: () => ({ unsubscribe: vi.fn() }) },
      getChangesForSchedule: () => [],
    },
  }),
}));

vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#000000'] },
    backgroundColor: '#ffffff',
  }),
}));

vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));

vi.mock('@my-eb-app/shared', () => ({
  getCategoryColor: () => '#000000',
  getAccountColor: () => '#000000',
}));

vi.mock('@/features/budget-tracker/utils/ScheduleUtils', () => ({
  formatScheduleSummary: () => 'mocked schedule summary',
}));

vi.mock('@/core/components/Icon', () => ({
  Icon: ({ ionIcon }: any) => (
    <span data-testid="icon" data-ionicon={String(ionIcon)} />
  ),
}));

vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel }: any) => (
    <button aria-label={ariaLabel} onClick={onClick} />
  ),
}));

vi.mock('@/core/components/BudgetIcon', () => ({
  BudgetIcon: () => <span data-testid="budget-icon" />,
}));

vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <span>{label}</span>,
}));

vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked }: any) => (
    <input type="checkbox" defaultChecked={checked} />
  ),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({ children, isOpen }: any) =>
    isOpen ? <div>{children}</div> : null,
}));

vi.mock('@/core/components/SelectionModal', () => ({
  SelectionModal: () => null,
}));

vi.mock('@/core/components/FormError', () => ({ default: () => null }));

vi.mock('./ItemDeleteConfirmDialog', () => ({ default: () => null }));

vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal',
  () => ({ default: () => null }),
);

vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({ default: () => null }),
);

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    IonContent: Pass,
    IonList: Pass,
    IonItem: Pass,
    IonLabel: Pass,
    IonInput: ({ value }: any) => <input defaultValue={value} />,
    IonTextarea: ({ value }: any) => <textarea defaultValue={value} />,
    IonAccordionGroup: Pass,
    IonAccordion: Pass,
    IonButtons: Pass,
    useIonAlert: () => [vi.fn(), vi.fn()],
  };
});

vi.mock('ionicons/icons', () => ({
  addOutline: 'add-outline',
  alertCircleOutline: 'alert-circle-outline',
  chevronDownOutline: 'chevron-down-outline',
  chevronExpandOutline: 'chevron-expand-outline',
}));

import FlowEditModal from './FlowEditModal';

const baseFormReturn = (overrides: Record<string, unknown> = {}) => ({
  formData: {
    id: '',
    bgt: 'b1',
    nm: 'Test',
    des: '',
    act: 'a1',
    cat: 'c1',
    auto: false,
    sort: 0,
    sch: [{ amt: 1000, rep: true }],
  },
  touched: { nm: false, cat: false, act: false, xfr: false },
  hasAttemptedSave: false,
  isClosingRef: { current: false },
  isEditing: false,
  isFormInitialized: true,
  isDuplicateName: false,
  isFormValid: false,
  isTransferType: false,
  isXfrAccountValid: true,
  scheduleValidationErrors: {},
  setFormData: vi.fn(),
  setField: vi.fn(),
  markTouched: vi.fn(),
  markAllTouched: vi.fn(),
  setHasAttemptedSave: vi.fn(),
  markAsClosing: vi.fn(),
  resetTouched: vi.fn(),
  handleScheduleChange: vi.fn(),
  handleScheduleValidationChange: vi.fn(),
  handleAddSchedule: vi.fn(() => 'schedule-new'),
  handleDeleteSchedule: vi.fn(),
  scheduleHasErrors: () => false,
  isDirty: false,
  scheduleKeys: [{ key: 'k1', originalIndex: null }],
  ...overrides,
});

const renderModal = (formReturn: ReturnType<typeof baseFormReturn>) => {
  mockUseFlowForm.mockReturnValue(formReturn);
  return render(
    <FlowEditModal
      isOpen={true}
      onClose={vi.fn()}
      accounts={[]}
      categories={[]}
      flows={[] as Flow[]}
    />,
  );
};

const findScheduleErrorIcon = () =>
  screen
    .queryAllByTestId('icon')
    .find((el) => el.getAttribute('data-ionicon') === 'alert-circle-outline');

describe('FlowEditModal — schedule error visibility', () => {
  beforeEach(() => {
    mockUseFlowForm.mockReset();
    mockScheduleFormProps.mockReset();
  });

  it('shows the schedule-error icon when the schedule has errors, even before save is attempted', () => {
    renderModal(
      baseFormReturn({
        hasAttemptedSave: false,
        scheduleHasErrors: () => true,
      }),
    );
    expect(findScheduleErrorIcon()).toBeTruthy();
  });

  it('hides the schedule-error icon when there are no schedule errors and save was not attempted', () => {
    renderModal(
      baseFormReturn({
        hasAttemptedSave: false,
        scheduleHasErrors: () => false,
      }),
    );
    expect(findScheduleErrorIcon()).toBeFalsy();
  });

  it('passes validateOnMount=true to ScheduleForm when the schedule has errors and save was not attempted', () => {
    renderModal(
      baseFormReturn({
        hasAttemptedSave: false,
        scheduleHasErrors: () => true,
      }),
    );
    expect(mockScheduleFormProps).toHaveBeenCalled();
    const lastProps =
      mockScheduleFormProps.mock.calls[
        mockScheduleFormProps.mock.calls.length - 1
      ][0];
    expect(lastProps.validateOnMount).toBe(true);
  });

  it('passes validateOnMount=true to ScheduleForm when save was attempted, regardless of errors', () => {
    renderModal(
      baseFormReturn({
        hasAttemptedSave: true,
        scheduleHasErrors: () => false,
      }),
    );
    const lastProps =
      mockScheduleFormProps.mock.calls[
        mockScheduleFormProps.mock.calls.length - 1
      ][0];
    expect(lastProps.validateOnMount).toBe(true);
  });

  it('passes validateOnMount=false to ScheduleForm when save was not attempted and there are no errors', () => {
    renderModal(
      baseFormReturn({
        hasAttemptedSave: false,
        scheduleHasErrors: () => false,
      }),
    );
    const lastProps =
      mockScheduleFormProps.mock.calls[
        mockScheduleFormProps.mock.calls.length - 1
      ][0];
    expect(lastProps.validateOnMount).toBe(false);
  });
});

describe('FlowEditModal — Delete button visibility (P2.1)', () => {
  beforeEach(() => {
    mockUseFlowForm.mockReset();
    mockScheduleFormProps.mockReset();
  });

  const renderWithFlow = (
    flow: Flow | undefined,
    formOverrides: Record<string, unknown> = {},
  ) => {
    mockUseFlowForm.mockReturnValue(
      baseFormReturn({ isEditing: !!flow, ...formOverrides }),
    );
    return render(
      <FlowEditModal
        isOpen={true}
        onClose={vi.fn()}
        flow={flow}
        accounts={[]}
        categories={[]}
        flows={[] as Flow[]}
      />,
    );
  };

  it('hides the Delete button when the prefilled flow has no id (Compare Budget Add flow)', () => {
    const prefilledFlow: Flow = {
      id: '', // Never-saved suggestion from Compare Budget
      bgt: 'b1',
      nm: 'Banner Life Insurance',
      des: '',
      act: 'a1',
      cat: 'c1',
      auto: false,
      sort: 0,
      upd: '2026-05-01',
      sch: [{ id: '', amt: 9791, rep: true, weekly: false, evy: 1, dts: [1] }],
    } as Flow;
    renderWithFlow(prefilledFlow);
    expect(screen.queryByText('Delete Flow')).toBeNull();
  });

  it('shows the Delete button when the flow has a real id (true edit mode)', () => {
    const savedFlow: Flow = {
      id: '019d84df-aefd-748d-89ea-294552649365',
      bgt: 'b1',
      nm: 'Banner Life Insurance',
      des: '',
      act: 'a1',
      cat: 'c1',
      auto: false,
      sort: 1,
      upd: '2026-05-01',
      sch: [
        { id: 'sch-1', amt: 9791, rep: true, weekly: false, evy: 1, dts: [1] },
      ],
    } as Flow;
    renderWithFlow(savedFlow);
    expect(screen.getByText('Delete Flow')).toBeTruthy();
  });

  it('hides the Delete button entirely when there is no flow (true create mode)', () => {
    renderWithFlow(undefined);
    expect(screen.queryByText('Delete Flow')).toBeNull();
  });
});
