import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import type { Item } from '@my-eb-app/shared/types/budget-tracker';

const { mockUseItemForm, mockScheduleFormProps } = vi.hoisted(() => ({
  mockUseItemForm: vi.fn(),
  mockScheduleFormProps: vi.fn(),
}));

vi.mock('../hooks/useItemForm', () => ({
  useItemForm: mockUseItemForm,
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
      items$: { subscribe: () => ({ unsubscribe: vi.fn() }) },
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

vi.mock('@/services/onboarding-analytics.service', () => ({
  OnboardingAnalytics: { trackItemCreated: vi.fn() },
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

import ItemEditModal from './ItemEditModal';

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
  mockUseItemForm.mockReturnValue(formReturn);
  return render(
    <ItemEditModal
      isOpen={true}
      onClose={vi.fn()}
      accounts={[]}
      categories={[]}
      items={[] as Item[]}
    />,
  );
};

const findScheduleErrorIcon = () =>
  screen
    .queryAllByTestId('icon')
    .find((el) => el.getAttribute('data-ionicon') === 'alert-circle-outline');

describe('ItemEditModal — schedule error visibility', () => {
  beforeEach(() => {
    mockUseItemForm.mockReset();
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

describe('ItemEditModal — Delete button visibility (P2.1)', () => {
  beforeEach(() => {
    mockUseItemForm.mockReset();
    mockScheduleFormProps.mockReset();
  });

  const renderWithItem = (
    item: Item | undefined,
    formOverrides: Record<string, unknown> = {},
  ) => {
    mockUseItemForm.mockReturnValue(
      baseFormReturn({ isEditing: !!item, ...formOverrides }),
    );
    return render(
      <ItemEditModal
        isOpen={true}
        onClose={vi.fn()}
        item={item}
        accounts={[]}
        categories={[]}
        items={[] as Item[]}
      />,
    );
  };

  it('hides the Delete button when the prefilled item has no id (Compare Budget Add flow)', () => {
    const prefilledItem: Item = {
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
    } as Item;
    renderWithItem(prefilledItem);
    expect(screen.queryByText('Delete Item')).toBeNull();
  });

  it('shows the Delete button when the item has a real id (true edit mode)', () => {
    const savedItem: Item = {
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
    } as Item;
    renderWithItem(savedItem);
    expect(screen.getByText('Delete Item')).toBeTruthy();
  });

  it('hides the Delete button entirely when there is no item (true create mode)', () => {
    renderWithItem(undefined);
    expect(screen.queryByText('Delete Item')).toBeNull();
  });
});
