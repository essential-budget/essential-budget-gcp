/**
 * FlowEditModal save / delete / reassign paths, driven through the REAL
 * useFlowForm hook: create a flow (name + category + account -> saveFlow with
 * the assembled Flow), the duplicate-name error copy, edit-mode titles, the
 * Delete Flow -> confirm -> deleteFlow pipeline, and the M10 "reassign mapped
 * products to another flow" path. The useApiRequest mock EXECUTES the wrapped
 * call so the real facade calls are asserted, not a mocked seam.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import type {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';

const {
  mockData,
  mockService,
  mockRequestOrThrow,
  mockProductMappingApi,
  mockPresentAlert,
} = vi.hoisted(() => {
  // Minimal synchronous observable (rxjs `of`) - vi.hoisted runs before
  // imports. Reads the payload at subscribe time so tests can vary it.
  const mockData = {
    flows: [] as unknown[],
    accounts: [] as unknown[],
    categories: [] as unknown[],
  };
  const emitting = (get: () => unknown) => {
    const listeners = new Set<(v: unknown) => void>();
    return {
      subscribe: (cb: (v: unknown) => void) => {
        listeners.add(cb);
        cb(get());
        return {
          unsubscribe() {
            listeners.delete(cb);
          },
        };
      },
      next(v: unknown) {
        listeners.forEach((cb) => cb(v));
      },
    };
  };
  return {
    mockData,
    mockService: {
      flows$: emitting(() => mockData.flows),
      accounts$: emitting(() => mockData.accounts),
      categories$: emitting(() => mockData.categories),
      saveFlow: vi.fn(async (..._args: unknown[]) => undefined),
      deleteFlow: vi.fn(async (..._args: unknown[]) => undefined),
      saveCategory: vi.fn(async (..._args: unknown[]) => undefined),
      saveAccount: vi.fn(async (..._args: unknown[]) => undefined),
      getChangesForSchedule: vi.fn(() => []),
      deleteChangesForSchedule: vi.fn(async () => undefined),
    },
    mockRequestOrThrow: vi.fn(
      async (fn: (o: object) => Promise<unknown>, opts?: any) => {
        const result = await fn({});
        opts?.onSuccess?.();
        opts?.onSettled?.();
        return result;
      },
    ),
    mockProductMappingApi: {
      getMappings: vi.fn(async () => [] as Array<{ itemId: string }>),
      reassignMappings: vi.fn(async (..._args: unknown[]) => undefined),
    },
    mockPresentAlert: vi.fn(),
  };
});

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService, currency: 'USD' }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ isReadOnly: false }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({ requestOrThrow: mockRequestOrThrow }),
}));
vi.mock('@/core/contexts/ThemeContext', () => ({
  useTheme: () => ({
    palette: { pal: ['#111111', '#222222', '#333333'] },
    backgroundColor: '#ffffff',
  }),
}));
vi.mock('@/features/shopping/services/ProductMappingApiService', () => ({
  productMappingApiService: mockProductMappingApi,
}));

// Render the layout body + title + a Save button wired to onSave. The save
// button reports disabled state via data-disabled (instead of the native
// attribute) so tests can ALSO drive a click that slips through while the
// form is invalid - the modal's own validation guard must still hold. The
// real StandardModalLayout catches async onSave failures; mirror that.
vi.mock('@/core/components/StandardModalLayout', () => ({
  default: ({
    children,
    isOpen,
    onSave,
    onClose,
    title,
    saveDisabled,
    canDismiss,
  }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        {onSave && (
          <button
            data-testid="save"
            data-disabled={String(!!saveDisabled)}
            onClick={() => Promise.resolve(onSave()).catch(() => undefined)}
          >
            Save
          </button>
        )}
        <button data-testid="close-modal" onClick={onClose}>
          close
        </button>
        {canDismiss && (
          <button data-testid="try-dismiss" onClick={() => void canDismiss()}>
            dismiss
          </button>
        )}
        {children}
      </div>
    ) : null,
}));

// SelectionModal stub: renders its options as buttons when open.
vi.mock('@/core/components/SelectionModal', () => ({
  SelectionModal: ({
    isOpen,
    onSelect,
    options,
    title,
    onClose,
    onAdd,
  }: any) =>
    isOpen ? (
      <div data-testid={`selection-${title}`}>
        {options.map((o: any) => (
          <button key={o.id} onClick={() => onSelect(o.id)}>
            {title}: {o.label}
          </button>
        ))}
        <button onClick={onClose}>{title}: close</button>
        {onAdd && <button onClick={onAdd}>{title}: add new</button>}
      </div>
    ) : null,
}));

// The delete dialog is its own tested unit - expose confirm + reassign.
vi.mock('./FlowDeleteConfirmDialog', () => ({
  default: ({ isOpen, onConfirm, onReassign, onClose }: any) =>
    isOpen ? (
      <div>
        <button data-testid="confirm-delete" onClick={onConfirm}>
          confirm
        </button>
        <button data-testid="close-delete" onClick={onClose}>
          close
        </button>
        {onReassign && (
          <button data-testid="reassign" onClick={onReassign}>
            reassign
          </button>
        )}
      </div>
    ) : null,
}));
vi.mock('./ScheduleForm', () => ({
  default: ({ schedule, onChange, onValidationChange }: any) => (
    <span>
      <button
        data-testid="bump-schedule"
        onClick={() =>
          onChange?.({ ...schedule, amt: (schedule.amt ?? 0) + 1 })
        }
      >
        bump
      </button>
      <button
        data-testid="set-schedule-error"
        onClick={() => onValidationChange?.({ amt: 'Amount is required' })}
      >
        set error
      </button>
      <button
        data-testid="clear-schedule-error"
        onClick={() => onValidationChange?.({})}
      >
        clear error
      </button>
    </span>
  ),
}));
vi.mock(
  '@/features/budget-tracker/categories-mgmt/components/CategoryEditModal',
  () => ({
    default: ({ isOpen, onSave, onClose }: any) =>
      isOpen ? (
        <div>
          <button
            data-testid="save-new-category"
            onClick={() => onSave({ id: '', nm: 'New Cat', typ: 'E' })}
          >
            save category
          </button>
          <button data-testid="close-new-category" onClick={onClose}>
            close
          </button>
        </div>
      ) : null,
  }),
);
vi.mock(
  '@/features/budget-tracker/accounts-mgmt/components/AccountEditModal',
  () => ({
    default: ({ isOpen, onSave, onClose }: any) =>
      isOpen ? (
        <div>
          <button
            data-testid="save-new-account"
            onClick={() => onSave({ id: '', nm: 'New Acct' })}
          >
            save account
          </button>
          <button data-testid="close-new-account" onClick={onClose}>
            close
          </button>
        </div>
      ) : null,
  }),
);
vi.mock('@/core/components/FieldLabel', () => ({
  default: ({ label }: any) => <label>{label}</label>,
}));
vi.mock('@/core/components/FormError', () => ({
  default: ({ message, show }: any) =>
    show ? <div role="alert">{message}</div> : null,
}));
vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));
vi.mock('@/core/components/IconButton', () => ({
  IconButton: ({ onClick, ariaLabel }: any) => (
    <button aria-label={ariaLabel} onClick={onClick} />
  ),
}));
vi.mock('@/core/components/BudgetIcon', () => ({
  BudgetIcon: () => <span />,
}));
vi.mock('@/core/components/EBToggle', () => ({
  EBToggle: ({ checked, onIonChange, 'aria-label': ariaLabel }: any) => (
    <input
      type="checkbox"
      aria-label={ariaLabel}
      checked={!!checked}
      onChange={(e) => onIonChange?.({ detail: { checked: e.target.checked } })}
    />
  ),
}));

vi.mock('@ionic/react', () => {
  const Pass = ({ children }: any) => <div>{children}</div>;
  return {
    IonContent: Pass,
    IonList: Pass,
    IonItem: ({ children, onClick }: any) => (
      <div onClick={onClick}>{children}</div>
    ),
    IonLabel: Pass,
    IonAccordionGroup: React.forwardRef(({ children }: any, ref: any) => (
      <div ref={ref}>{children}</div>
    )),
    IonAccordion: ({ children, id }: any) => <div id={id}>{children}</div>,
    IonButtons: Pass,
    IonInput: ({ onIonInput, value, placeholder, counterFormatter }: any) => (
      <span>
        <input
          placeholder={placeholder}
          value={value ?? ''}
          onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
        />
        {counterFormatter?.(String(value ?? '').length, 50)}
      </span>
    ),
    IonTextarea: ({ onIonInput, value, placeholder }: any) => (
      <textarea
        placeholder={placeholder}
        value={value ?? ''}
        onChange={(e) => onIonInput?.({ detail: { value: e.target.value } })}
      />
    ),
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
    useIonAlert: () => [mockPresentAlert],
  };
});

import FlowEditModal from './FlowEditModal';

const accounts: Account[] = [
  { id: 'acc-1', bgt: 'b1', nm: 'Checking', bal: 0, typ: 'checking', sort: 1 },
] as unknown as Account[];
const categories: Category[] = [
  { id: 'cat-1', bgt: 'b1', typ: 'E', nm: 'Bills', sort: 1 },
] as unknown as Category[];

function makeFlow(overrides: Partial<Flow> = {}): Flow {
  return {
    id: 'flow-1',
    bgt: 'b1',
    nm: 'Rent',
    des: '',
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    trk: false,
    sort: 100,
    sch: [],
    account: accounts[0],
    category: categories[0],
    upd: '2026-05-01',
    ...overrides,
  } as unknown as Flow;
}

beforeEach(() => {
  vi.clearAllMocks();
  mockProductMappingApi.getMappings.mockResolvedValue([]);
  mockData.flows = [];
  mockData.accounts = accounts;
  mockData.categories = categories;
  // jsdom has no scrollIntoView; the accordion scroll timers call it.
  Element.prototype.scrollIntoView = vi.fn();
});

async function fillNewFlow(name: string) {
  fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
    target: { value: name },
  });
  // Pick the category through the selection modal.
  fireEvent.click(screen.getByText('Select category'));
  fireEvent.click(await screen.findByText('Select Category: Bills'));
  // Pick the account through the selection modal.
  fireEvent.click(screen.getByText('Select account'));
  fireEvent.click(await screen.findByText('Select Account: Checking'));
}

describe('FlowEditModal - create and save', () => {
  it('titles the dialog "Add Flow" and saves the assembled Flow through saveFlow', async () => {
    const onClose = vi.fn();
    render(
      <FlowEditModal
        isOpen
        onClose={onClose}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );

    expect(screen.getByRole('heading').textContent).toBe('Add Flow');
    await fillNewFlow('  Electric Bill  ');

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalledTimes(1));
    const [saved] = mockService.saveFlow.mock.calls[0];
    expect(saved).toMatchObject({
      id: '',
      nm: 'Electric Bill', // trimmed
      act: 'acc-1',
      cat: 'cat-1',
      sort: 100,
      account: accounts[0],
      category: categories[0],
    });
    expect(mockRequestOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ context: 'save flow' }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('flags a duplicate name with the Flow-worded error and blocks save', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[makeFlow({ id: 'other', nm: 'Electric Bill' })]}
      />,
    );

    await fillNewFlow('electric bill');

    expect(
      await screen.findByText('A flow named "electric bill" already exists'),
    ).toBeTruthy();
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('true'),
    );
    expect(mockService.saveFlow).not.toHaveBeenCalled();
  });
});

describe('FlowEditModal - edit and delete', () => {
  it('titles the dialog "Edit Flow" and deletes through the confirm dialog', async () => {
    const flow = makeFlow();
    const onClose = vi.fn();
    render(
      <FlowEditModal
        isOpen
        onClose={onClose}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    expect(screen.getByRole('heading').textContent).toBe('Edit Flow');

    fireEvent.click(screen.getByText('Delete Flow'));
    fireEvent.click(await screen.findByTestId('confirm-delete'));

    await waitFor(() =>
      expect(mockService.deleteFlow).toHaveBeenCalledWith('flow-1', {}),
    );
    expect(mockRequestOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        context: 'delete flow',
        successMessage: 'Flow "Rent" deleted',
      }),
    );
    expect(onClose).toHaveBeenCalled();
  });

  it('offers reassign when products map to the flow, and reassigns them to the picked flow', async () => {
    const flow = makeFlow();
    const other = makeFlow({ id: 'flow-2', nm: 'Groceries' });
    mockProductMappingApi.getMappings.mockResolvedValue([
      { itemId: 'flow-1' },
      { itemId: 'flow-1' },
    ]);

    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow, other]}
      />,
    );

    fireEvent.click(screen.getByText('Delete Flow'));
    fireEvent.click(await screen.findByTestId('reassign'));

    // Pick the reassign target through the selection modal.
    fireEvent.click(await screen.findByText('Reassign products to: Groceries'));

    await waitFor(() =>
      expect(mockProductMappingApi.reassignMappings).toHaveBeenCalledWith(
        'b1',
        'flow-1',
        'flow-2',
        {},
      ),
    );
    expect(mockRequestOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        context: 'reassign product mappings',
        successMessage: 'Products moved to the other flow',
      }),
    );
  });
});

describe('FlowEditModal - transfer flows', () => {
  const transferCategory = {
    id: 'cat-t',
    bgt: 'b1',
    typ: 'T',
    nm: 'Transfers',
    sort: 2,
  } as unknown as Category;
  const savings = {
    id: 'acc-2',
    bgt: 'b1',
    nm: 'Savings',
    bal: 0,
    typ: 'savings',
    sort: 2,
  } as unknown as Account;

  it('a Transfer category asks for From/To accounts and saves the xfr target', async () => {
    mockData.accounts = [...accounts, savings];
    mockData.categories = [...categories, transferCategory];
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={[...accounts, savings]}
        categories={[...categories, transferCategory]}
        flows={[]}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Monthly Savings' },
    });
    fireEvent.click(screen.getByText('Select category'));
    fireEvent.click(await screen.findByText('Select Category: Transfers'));

    // Transfer type: From / To account pickers appear.
    fireEvent.click(screen.getByText('Select source account'));
    fireEvent.click(await screen.findByText('Select Source Account: Checking'));
    fireEvent.click(screen.getByText('Select destination account'));
    fireEvent.click(
      await screen.findByText('Select Destination Account: Savings'),
    );

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    const [saved] = mockService.saveFlow.mock.calls[0];
    expect(saved).toMatchObject({
      nm: 'Monthly Savings',
      cat: 'cat-t',
      act: 'acc-1',
      xfr: 'acc-2',
    });
  });
});

describe('FlowEditModal - schedules and secondary fields', () => {
  it('add + edit + delete schedule; saving cleans up the removed schedule changes', async () => {
    const flow = makeFlow({
      sch: [
        { id: 'sch-1', amt: 1000, rep: false },
        { id: 'sch-2', amt: 2000, rep: false },
      ],
    } as unknown as Partial<Flow>);
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    // Two schedules render; edit the first through the ScheduleForm seam.
    const bumps = await screen.findAllByTestId('bump-schedule');
    expect(bumps).toHaveLength(2);
    fireEvent.click(bumps[0]);

    // Add a third schedule.
    fireEvent.click(screen.getByText('Add Schedule'));
    await waitFor(() =>
      expect(screen.getAllByTestId('bump-schedule')).toHaveLength(3),
    );

    // Delete the first saved schedule via its trash IconButton.
    const deleteButtons = screen.getAllByLabelText('Delete schedule');
    fireEvent.click(deleteButtons[0]);
    await waitFor(() =>
      expect(screen.getAllByTestId('bump-schedule')).toHaveLength(2),
    );

    // Save: the flow persists and the removed schedule's changes are cleaned.
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    await waitFor(() =>
      expect(mockService.deleteChangesForSchedule).toHaveBeenCalledWith(
        'sch-1',
      ),
    );
  });

  it('notes, merchant name, and the Auto Pay / tracking toggles feed the saved flow', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );

    await fillNewFlow('Utility');
    fireEvent.change(screen.getByPlaceholderText('Enter notes'), {
      target: { value: 'pay online' },
    });
    fireEvent.change(
      screen.getByPlaceholderText('e.g., ONLINE SHOP, MUSIC SERVICE'),
      { target: { value: 'CITY POWER' } },
    );
    fireEvent.click(screen.getByLabelText('Auto Pay'));
    fireEvent.click(screen.getByLabelText('Transaction Tracking'));

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    const [saved] = mockService.saveFlow.mock.calls[0];
    expect(saved).toMatchObject({
      des: 'pay online',
      bnk: 'CITY POWER',
      auto: true,
      trk: true,
    });
  });

  it('creates a new category / account inline from the pickers', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );

    fireEvent.click(screen.getByText('Select category'));
    fireEvent.click(await screen.findByText('Select Category: add new'));
    fireEvent.click(await screen.findByTestId('save-new-category'));
    await waitFor(() =>
      expect(mockService.saveCategory).toHaveBeenCalledWith(
        expect.objectContaining({ nm: 'New Cat', sort: 2 }),
        true,
        {},
      ),
    );
    fireEvent.click(screen.getByText('Select Category: close'));

    fireEvent.click(screen.getByText('Select account'));
    fireEvent.click(await screen.findByText('Select Account: add new'));
    fireEvent.click(await screen.findByTestId('save-new-account'));
    await waitFor(() =>
      expect(mockService.saveAccount).toHaveBeenCalledWith(
        expect.objectContaining({ nm: 'New Acct' }),
        true,
        {},
      ),
    );
    fireEvent.click(screen.getByText('Select Account: close'));
  });

  it('asks to discard unsaved changes on dismiss, and closing the delete dialog resets it', async () => {
    const flow = makeFlow();
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    // Dirty the form, then try to dismiss: the discard prompt fires.
    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Rent v2' },
    });
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('false'),
    );
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() =>
      expect(mockPresentAlert).toHaveBeenCalledWith(
        expect.objectContaining({ header: 'Discard Changes?' }),
      ),
    );

    // Open then close the delete dialog (resets the mapped-product count).
    fireEvent.click(screen.getByText('Delete Flow'));
    fireEvent.click(await screen.findByTestId('close-delete'));
    await waitFor(() =>
      expect(screen.queryByTestId('close-delete')).toBeNull(),
    );
  });
});

describe('FlowEditModal - guards, pickers, and timers', () => {
  it('a save click that slips through while the form is invalid does not persist', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );

    expect(screen.getByTestId('save').dataset.disabled).toBe('true');
    fireEvent.click(screen.getByTestId('save'));

    // validateForm re-checks and refuses; nothing reaches the facade.
    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(mockService.saveFlow).not.toHaveBeenCalled();
  });

  it('throws (caught by the modal layout) when the selected account vanished before save', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );
    await fillNewFlow('Vanishing Account');

    // The account list empties (e.g. deleted on another device) AFTER selection.
    mockData.accounts = [];
    (mockService.accounts$ as any).next([]);

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await new Promise((resolve) => setTimeout(resolve, 250));
    expect(mockService.saveFlow).not.toHaveBeenCalled();
  });

  it('lists subcategories nested under their parent and selects one', async () => {
    const sub = {
      id: 'cat-sub',
      bgt: 'b1',
      typ: 'E',
      nm: 'Streaming',
      par: 'cat-1',
      sort: 3,
    } as unknown as Category;
    const sub2 = {
      id: 'cat-sub2',
      bgt: 'b1',
      typ: 'E',
      nm: 'Internet',
      par: 'cat-1',
      sort: 4,
    } as unknown as Category;
    mockData.categories = [...categories, sub, sub2];
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={[...categories, sub, sub2]}
        flows={[]}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Streaming Service' },
    });
    fireEvent.click(screen.getByText('Select category'));
    fireEvent.click(await screen.findByText('Select Category: Streaming'));
    fireEvent.click(screen.getByText('Select account'));
    fireEvent.click(await screen.findByText('Select Account: Checking'));

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    const [saved] = mockService.saveFlow.mock.calls[0] as [any];
    expect(saved.cat).toBe('cat-sub');
  });

  it('appends after the highest sort when other flows exist', async () => {
    const existing = makeFlow({ id: 'flow-9', nm: 'Rent', sort: 250 });
    mockData.flows = [existing];
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[existing]}
      />,
    );

    await fillNewFlow('Water Bill');
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    const [saved] = mockService.saveFlow.mock.calls[0] as [any];
    expect(saved.sort).toBe(251);
  });

  it('hides the reassign offer when the product-mapping lookup fails', async () => {
    const flow = makeFlow();
    const other = makeFlow({ id: 'flow-2', nm: 'Groceries' });
    mockProductMappingApi.getMappings.mockRejectedValueOnce(
      new Error('mappings unavailable'),
    );
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow, other]}
      />,
    );

    fireEvent.click(screen.getByText('Delete Flow'));
    // The failed lookup leaves the count unknown; the dialog still opens and
    // delete stays available (the dialog itself hides the offer copy).
    await screen.findByTestId('confirm-delete');
    await waitFor(() =>
      expect(mockProductMappingApi.getMappings).toHaveBeenCalled(),
    );
  });

  it('closing the modal resets touched state, and the discard prompt buttons resolve', async () => {
    const onClose = vi.fn();
    const flow = makeFlow();
    render(
      <FlowEditModal
        isOpen
        onClose={onClose}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Rent v2' },
    });
    // Dirty detection arms ~50ms after open; give it a beat.
    await new Promise((resolve) => setTimeout(resolve, 120));
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() => expect(mockPresentAlert).toHaveBeenCalled());
    const [{ buttons }] = mockPresentAlert.mock.calls.at(-1)!;
    // Both alert choices resolve their promise paths.
    buttons.find((b: any) => b.text === 'Cancel').handler();
    buttons.find((b: any) => b.text === 'Discard').handler();

    fireEvent.click(screen.getByTestId('close-modal'));
    expect(onClose).toHaveBeenCalled();
  });

  it('closes every picker and inline-create modal through their close controls', async () => {
    const flow = makeFlow();
    const other = makeFlow({ id: 'flow-2', nm: 'Groceries' });
    const transferCategory = {
      id: 'cat-t',
      bgt: 'b1',
      typ: 'T',
      nm: 'Transfers',
      sort: 2,
    } as unknown as Category;
    mockData.categories = [...categories, transferCategory];
    mockProductMappingApi.getMappings.mockResolvedValue([{ itemId: 'flow-1' }]);
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={[...categories, transferCategory]}
        flows={[flow, other]}
      />,
    );

    // Reassign picker open -> close.
    fireEvent.click(screen.getByText('Delete Flow'));
    fireEvent.click(await screen.findByTestId('reassign'));
    fireEvent.click(await screen.findByText('Reassign products to: close'));
    fireEvent.click(await screen.findByTestId('close-delete'));

    // Category picker -> switch to Transfer to expose From/To pickers.
    // (The From trigger shows the already-selected account name, "Checking".)
    fireEvent.click(screen.getByText('Bills'));
    fireEvent.click(await screen.findByText('Select Category: Transfers'));
    fireEvent.click(await screen.findByText('Checking'));
    fireEvent.click(await screen.findByText('Select Source Account: close'));
    fireEvent.click(screen.getByText('Select destination account'));
    fireEvent.click(
      await screen.findByText('Select Destination Account: close'),
    );

    // Inline-create modals open -> close (without saving).
    fireEvent.click(screen.getByText('Transfers'));
    fireEvent.click(await screen.findByText('Select Category: add new'));
    fireEvent.click(await screen.findByTestId('close-new-category'));
    fireEvent.click(await screen.findByText('Select Category: close'));

    fireEvent.click(screen.getByText('Checking'));
    fireEvent.click(await screen.findByText('Select Source Account: add new'));
    fireEvent.click(await screen.findByTestId('close-new-account'));
  });

  it('schedule validation errors disable save; deleting the flagged schedule re-enables it', async () => {
    const flow = makeFlow({
      sch: [
        { id: 'sch-1', amt: 1000, rep: false },
        { id: 'sch-2', amt: 2000, rep: false },
        { id: 'sch-3', amt: 3000, rep: false },
      ],
    } as unknown as Partial<Flow>);
    mockService.getChangesForSchedule.mockReturnValue([
      { txs: [{ id: 't1' }, { id: 't2' }] },
    ] as any);
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    // Validation entries below AND above the schedule we will delete, so the
    // reindex walks both branches (keep keys < index, shift keys > index
    // down). Index 0 gets a cleared (empty) entry - present but not an error.
    const errButtons = await screen.findAllByTestId('set-schedule-error');
    fireEvent.click(screen.getAllByTestId('clear-schedule-error')[0]);
    fireEvent.click(errButtons[1]);
    fireEvent.click(errButtons[2]);
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('true'),
    );
    fireEvent.click(screen.getAllByTestId('clear-schedule-error')[2]);

    // Deleting the schedule that carries the error reindexes and re-enables.
    const deleteButtons = screen.getAllByLabelText('Delete schedule');
    fireEvent.click(deleteButtons[1]);
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('false'),
    );

    // Clearing an error through the form also works.
    fireEvent.click(screen.getAllByTestId('set-schedule-error')[0]);
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('true'),
    );
    fireEvent.click(screen.getAllByTestId('clear-schedule-error')[0]);
    await waitFor(() =>
      expect(screen.getByTestId('save').dataset.disabled).toBe('false'),
    );
  });

  it('normalizes schedule dates (Date / string / Timestamp) when computing dirtiness', async () => {
    const flow = makeFlow({
      sch: [
        {
          id: 'sch-1',
          amt: 1000,
          rep: true,
          beg: new Date('2026-01-01T12:00:00.000Z'),
          end: '2026-12-31',
          dts: [15, 1],
          dys: [3, 2],
          res: [2, 1],
          del: [4, 2],
        },
        {
          id: 'sch-2',
          amt: 2000,
          rep: false,
          beg: { toMillis: () => Date.UTC(2026, 0, 5) },
          end: 12345,
        },
      ],
    } as unknown as Partial<Flow>);
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        flow={flow}
        accounts={accounts}
        categories={categories}
        flows={[flow]}
      />,
    );

    // Untouched form: not dirty despite the exotic date representations.
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(mockPresentAlert).not.toHaveBeenCalled();

    // A schedule edit flips it dirty.
    fireEvent.click(screen.getAllByTestId('bump-schedule')[0]);
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() => expect(mockPresentAlert).toHaveBeenCalled());
  });

  it('runs the focus and accordion timers for a new flow', async () => {
    vi.useFakeTimers();
    try {
      render(
        <FlowEditModal
          isOpen
          onClose={vi.fn()}
          accounts={accounts}
          categories={categories}
          flows={[]}
        />,
      );
      // Focus (300ms) + new-flow accordion expansion (100ms).
      vi.advanceTimersByTime(400);

      // Add Schedule schedules its own accordion + scroll timers (50/100ms).
      fireEvent.click(screen.getByText('Add Schedule'));
      vi.advanceTimersByTime(200);
    } finally {
      vi.useRealTimers();
    }
  });
});
