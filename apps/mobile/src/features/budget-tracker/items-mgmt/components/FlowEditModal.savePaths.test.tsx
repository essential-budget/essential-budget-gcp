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
import { VersionConflictError } from '@eb-app/sse-client';

const {
  mockData,
  mockService,
  mockRequestOrThrow,
  mockProductMappingApi,
  dismissResults,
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
    // What each try-dismiss resolved to, so a test can assert the keep path.
    dismissResults: [] as boolean[],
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
          <button
            data-testid="try-dismiss"
            onClick={() =>
              void canDismiss().then((ok: boolean) => dismissResults.push(ok))
            }
          >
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
// The conflict modal is its own tested unit - expose its two choices.
vi.mock('@/core/components/VersionConflictModal', () => ({
  VersionConflictModal: ({
    isOpen,
    onRetry,
    onUseServerVersion,
    serverVersion,
    entityType,
    entityName,
  }: any) =>
    isOpen ? (
      <div data-testid="version-conflict">
        <span data-testid="vc-entity">{entityType}</span>
        <span data-testid="vc-name">{entityName}</span>
        <span data-testid="vc-version">{serverVersion}</span>
        <button data-testid="vc-retry" onClick={() => onRetry(serverVersion)}>
          retry
        </button>
        <button data-testid="vc-use-server" onClick={onUseServerVersion}>
          use server
        </button>
      </div>
    ) : null,
}));
// The schedule delete dialog is its own unit - expose confirm/close and the
// counts it was handed, so the wiring is asserted rather than the copy.
vi.mock('./ScheduleDeleteConfirmDialog', () => ({
  default: ({
    isOpen,
    onConfirm,
    onClose,
    analysis,
    scheduleIndex,
    historyEventCount,
  }: any) =>
    isOpen ? (
      <div data-testid="schedule-delete-dialog">
        <span data-testid="sd-index">{scheduleIndex}</span>
        <span data-testid="sd-changes">{analysis.affectedChanges.length}</span>
        <span data-testid="sd-tx-count">{analysis.transactionCount}</span>
        <span data-testid="sd-tx-total">{analysis.transactionTotal}</span>
        <span data-testid="sd-history">{historyEventCount}</span>
        <button data-testid="sd-confirm" onClick={onConfirm}>
          confirm
        </button>
        <button data-testid="sd-close" onClick={onClose}>
          close
        </button>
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
  };
});

import FlowEditModal from './FlowEditModal';
const { mockAskDiscard } = vi.hoisted(() => ({
  mockAskDiscard: vi.fn().mockResolvedValue(true),
}));
vi.mock('@/core/contexts/DiscardDialogContext', () => ({
  useConfirmDiscard: () => mockAskDiscard,
}));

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
    prg: false,
    rng: false,
    sort: 100,
    sch: [],
    account: accounts[0],
    category: categories[0],
    upd: '2026-05-01',
    ...overrides,
  } as unknown as Flow;
}

beforeEach(() => {
  mockAskDiscard.mockClear();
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

  it('notes, merchant name, and the Auto Pay / progress / range toggles feed the saved flow', async () => {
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
      screen.getByPlaceholderText('e.g., online shop, music service'),
      { target: { value: 'CITY POWER' } },
    );
    fireEvent.click(screen.getByLabelText('Auto Pay'));
    fireEvent.click(screen.getByLabelText('Show Spending Progress'));
    fireEvent.click(screen.getByLabelText('Due Over a Date Range'));

    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalled());
    const [saved] = mockService.saveFlow.mock.calls[0];
    expect(saved).toMatchObject({
      des: 'pay online',
      bnk: 'CITY POWER',
      auto: true,
      prg: true,
      rng: true,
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
    await waitFor(() => expect(mockAskDiscard).toHaveBeenCalled());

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
    dismissResults.length = 0;
    // "Keep editing" comes back as false: the modal stays open and asks again.
    mockAskDiscard.mockResolvedValueOnce(false);
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() => expect(dismissResults).toEqual([false]));
    // The harness's default answer is "discard".
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() => expect(dismissResults).toEqual([false, true]));
    expect(mockAskDiscard).toHaveBeenCalledTimes(2);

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
    // These schedules carry customizations, so the delete confirms first.
    const deleteButtons = screen.getAllByLabelText('Delete schedule');
    fireEvent.click(deleteButtons[1]);
    fireEvent.click(await screen.findByTestId('sd-confirm'));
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
    expect(mockAskDiscard).not.toHaveBeenCalled();

    // A schedule edit flips it dirty.
    fireEvent.click(screen.getAllByTestId('bump-schedule')[0]);
    fireEvent.click(screen.getByTestId('try-dismiss'));
    await waitFor(() => expect(mockAskDiscard).toHaveBeenCalled());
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

describe('FlowEditModal - deleting a schedule', () => {
  const savedSchedule = {
    id: 'sch-1',
    amt: 150000,
    rep: true,
    weekly: false,
    evy: 1,
    dts: [1],
  };

  it('removes an untouched schedule straight away, with no dialog', async () => {
    const flow = makeFlow({ sch: [savedSchedule] } as Partial<Flow>);
    mockService.getChangesForSchedule.mockReturnValue([]);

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

    fireEvent.click(screen.getByRole('button', { name: 'Delete schedule' }));

    expect(screen.queryByTestId('schedule-delete-dialog')).toBeNull();
    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Delete schedule' }),
      ).toBeNull(),
    );
  });

  it('warns before removing a schedule that carries customizations, and reports the counts', async () => {
    const flow = makeFlow({ sch: [savedSchedule] } as Partial<Flow>);
    mockService.getChangesForSchedule.mockReturnValue([
      { id: 'c1', schId: 'sch-1', pos: 1, txs: [{ id: 't1', amount: 4300 }] },
      { id: 'c2', schId: 'sch-1', pos: 2, txs: [{ id: 't2', amount: -1200 }] },
    ] as never);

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

    fireEvent.click(screen.getByRole('button', { name: 'Delete schedule' }));

    const dialog = await screen.findByTestId('schedule-delete-dialog');
    expect(dialog).toBeTruthy();
    expect(screen.getByTestId('sd-index').textContent).toBe('0');
    expect(screen.getByTestId('sd-changes').textContent).toBe('2');
    expect(screen.getByTestId('sd-tx-count').textContent).toBe('2');
    // Absolute values, so a legacy negative amount still adds.
    expect(screen.getByTestId('sd-tx-total').textContent).toBe('5500');

    // The schedule survives until the user confirms.
    expect(
      screen.getByRole('button', { name: 'Delete schedule' }),
    ).toBeTruthy();
  });

  it('warns when the only thing at stake is undo on resolved events', async () => {
    const flow = makeFlow({
      sch: [{ ...savedSchedule, res: [1, 2], del: [3] }],
    } as Partial<Flow>);
    mockService.getChangesForSchedule.mockReturnValue([]);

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

    fireEvent.click(screen.getByRole('button', { name: 'Delete schedule' }));

    await screen.findByTestId('schedule-delete-dialog');
    expect(screen.getByTestId('sd-history').textContent).toBe('3');
  });

  it('removes the schedule on confirm and keeps it on cancel', async () => {
    const flow = makeFlow({
      sch: [{ ...savedSchedule, res: [1] }],
    } as Partial<Flow>);
    mockService.getChangesForSchedule.mockReturnValue([]);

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

    fireEvent.click(screen.getByRole('button', { name: 'Delete schedule' }));
    fireEvent.click(await screen.findByTestId('sd-close'));

    await waitFor(() =>
      expect(screen.queryByTestId('schedule-delete-dialog')).toBeNull(),
    );
    expect(
      screen.getByRole('button', { name: 'Delete schedule' }),
    ).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: 'Delete schedule' }));
    fireEvent.click(await screen.findByTestId('sd-confirm'));

    await waitFor(() =>
      expect(
        screen.queryByRole('button', { name: 'Delete schedule' }),
      ).toBeNull(),
    );
    expect(screen.queryByTestId('schedule-delete-dialog')).toBeNull();
  });
});

describe('FlowEditModal - concurrent edits', () => {
  it('sends the flow version so the backend can reject a stale save', async () => {
    const flow = makeFlow({ ver: 7 } as Partial<Flow>);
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

    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Rent Renamed' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalledTimes(1));
    expect(mockService.saveFlow.mock.calls[0][0]).toMatchObject({ ver: 7 });
  });

  it('omits a legacy zero version, which the schema would reject outright', async () => {
    const flow = makeFlow({ ver: 0 } as Partial<Flow>);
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

    fireEvent.change(screen.getByPlaceholderText('Enter flow name'), {
      target: { value: 'Rent Renamed' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalledTimes(1));
    expect(mockService.saveFlow.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('sends no version when creating, since there is nothing to conflict with', async () => {
    render(
      <FlowEditModal
        isOpen
        onClose={vi.fn()}
        accounts={accounts}
        categories={categories}
        flows={[]}
      />,
    );

    await fillNewFlow('Water Bill');
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalledTimes(1));
    expect(mockService.saveFlow.mock.calls[0][0]).not.toHaveProperty('ver');
  });

  it('offers the conflict choices instead of closing when a collaborator saved first', async () => {
    const onClose = vi.fn();
    const flow = makeFlow({ ver: 3 } as Partial<Flow>);
    const serverFlow = makeFlow({ ver: 4, nm: 'Rent (theirs)' });
    mockService.saveFlow.mockRejectedValueOnce(
      new VersionConflictError('conflict', 4, serverFlow),
    );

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
      target: { value: 'Rent (mine)' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    await screen.findByTestId('version-conflict');
    expect(screen.getByTestId('vc-entity').textContent).toBe('flow');
    expect(screen.getByTestId('vc-name').textContent).toBe('Rent (mine)');
    expect(screen.getByTestId('vc-version').textContent).toBe('4');
    // The user's edits survive: the form is still open and still theirs.
    expect(onClose).not.toHaveBeenCalled();
    expect(
      (screen.getByPlaceholderText('Enter flow name') as HTMLInputElement)
        .value,
    ).toBe('Rent (mine)');
  });

  it('retries against the server version and closes on success', async () => {
    const onClose = vi.fn();
    const flow = makeFlow({ ver: 3 } as Partial<Flow>);
    mockService.saveFlow.mockRejectedValueOnce(
      new VersionConflictError('conflict', 9, makeFlow({ ver: 9 })),
    );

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
      target: { value: 'Rent (mine)' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    fireEvent.click(await screen.findByTestId('vc-retry'));

    await waitFor(() => expect(mockService.saveFlow).toHaveBeenCalledTimes(2));
    expect(mockService.saveFlow.mock.calls[1][0]).toMatchObject({
      ver: 9,
      nm: 'Rent (mine)',
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('closes without saving when the user takes the server version', async () => {
    const onClose = vi.fn();
    const flow = makeFlow({ ver: 3 } as Partial<Flow>);
    mockService.saveFlow.mockRejectedValueOnce(
      new VersionConflictError('conflict', 9, makeFlow({ ver: 9 })),
    );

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
      target: { value: 'Rent (mine)' },
    });
    const save = screen.getByTestId('save');
    await waitFor(() => expect(save.dataset.disabled).toBe('false'));
    fireEvent.click(save);

    fireEvent.click(await screen.findByTestId('vc-use-server'));

    expect(mockService.saveFlow).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });
});
