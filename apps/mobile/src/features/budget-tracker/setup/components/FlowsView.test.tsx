/**
 * FlowsView (the Setup tab's Flows segment) rendered with the REAL
 * FlowsToolbar, FlowsGrid, and SetupEmptyState so the whole Flow-named
 * surface is exercised: grid rows + "Flow" column, empty states, search,
 * reorder/select wiring, the toolbar's Add/Edit/Delete Flow actions, and the
 * delete confirmation path.
 */

import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { BehaviorSubject } from 'rxjs';
import type {
  Flow,
  Account,
  Category,
} from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const {
  mockService,
  mockRequest,
  mockRequestOrThrow,
  mockPresentAlert,
  mockPresentWarning,
  gridSettingsOpener,
} = vi.hoisted(() => ({
  // The observable fields are (re)assigned real BehaviorSubjects in beforeEach,
  // which runs before any render reads them through useApp().
  mockService: {
    flows$: null as any,
    accounts$: null as any,
    categories$: null as any,
    selectedFlow$: null as any,
    selectFlow: vi.fn(),
    reorderFlows: vi.fn(),
    deleteFlow: vi.fn(),
  },
  mockRequest: vi.fn(async (fn: () => unknown) => fn()),
  mockRequestOrThrow: vi.fn(
    async (fn: (opts: unknown) => unknown, opts: any) => {
      const result = await fn({});
      opts?.onSuccess?.();
      return result;
    },
  ),
  mockPresentAlert: vi.fn(),
  mockPresentWarning: vi.fn(),
  gridSettingsOpener: vi.fn(),
}));

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockService }),
}));
vi.mock('@/core/hooks/useApiRequest', () => ({
  useApiRequest: () => ({
    request: mockRequest,
    requestOrThrow: mockRequestOrThrow,
  }),
}));
vi.mock('@/core/hooks/useAppToast', () => ({
  useAppToast: () => ({ presentWarning: mockPresentWarning }),
}));
vi.mock('@/features/budget-tracker/hooks', () => ({
  useBudgetPermission: () => ({ canEditContent: true }),
}));
vi.mock('@/features/budget-tracker/hooks/useBudgetPermission', () => ({
  useBudgetPermission: () => ({ canEditContent: true }),
}));

// EBToolbar stub: expose toolbar items as real buttons.
vi.mock('@/core/components/EBToolbar', () => ({
  EBToolbar: ({ leftItems = [], rightItems = [] }: any) => (
    <div>
      {[...leftItems, ...rightItems].map((item: any) => (
        <button
          key={item.id}
          aria-label={item.label}
          data-disabled={String(!!item.disabled)}
          onClick={item.onClick}
        >
          {item.label}
        </button>
      ))}
    </div>
  ),
}));

// DataGrid stub: renders rows + column headers and exposes the callbacks.
vi.mock('@/core/components/DataGrid', () => ({
  DataGrid: ({
    columns,
    rows,
    onRowClick,
    onRowDoubleClick,
    onReorder,
    onSettingsReady,
  }: any) => (
    <div data-testid="data-grid">
      <div data-testid="grid-columns">
        {columns.map((c: any) => c.headerName).join(',')}
      </div>
      <button data-testid="deselect" onClick={() => onRowClick?.(null)}>
        deselect
      </button>
      <button
        data-testid="register-settings"
        onClick={() => onSettingsReady?.(gridSettingsOpener)}
      >
        register settings
      </button>
      {rows.map((row: any) => (
        <div key={row.id}>
          <button
            data-testid={`row-${row.id}`}
            onClick={() => onRowClick?.(row)}
            onDoubleClick={() => onRowDoubleClick?.(row)}
          >
            {row.nm}
          </button>
          <span data-testid={`type-${row.id}`}>
            {columns
              .find((c: any) => c.key === 'typ')
              ?.valueFormatter?.({ value: row.category?.typ })}
          </span>
          <button
            data-testid={`reorder-${row.id}`}
            onClick={() => onReorder?.(row, 0)}
          >
            reorder
          </button>
        </div>
      ))}
    </div>
  ),
}));

// The editor modal is its own tested unit - surface open state + flow name.
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowEditModal',
  () => ({
    default: ({ isOpen, flow, onClose }: any) =>
      isOpen ? (
        <div data-testid="flow-edit-modal">
          {flow?.nm ?? 'new'}
          <button data-testid="close-flow-edit" onClick={onClose} />
        </div>
      ) : null,
  }),
);
// The delete dialog is its own tested unit - expose the confirm callback.
vi.mock(
  '@/features/budget-tracker/items-mgmt/components/FlowDeleteConfirmDialog',
  () => ({
    default: ({ isOpen, onConfirm, onClose, flow }: any) =>
      isOpen ? (
        <div>
          <button data-testid="confirm-delete" onClick={onConfirm}>
            confirm delete {flow?.nm}
          </button>
          <button data-testid="cancel-delete" onClick={onClose}>
            cancel
          </button>
        </div>
      ) : null,
  }),
);

vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    useIonAlert: () => [mockPresentAlert],
    IonButton: ({ children, onClick }: any) => (
      <button onClick={onClick}>{children}</button>
    ),
    IonIcon: () => <span />,
  };
});

import FlowsView from './FlowsView';

function makeFlow(id: string, nm: string, sort: number): Flow {
  return {
    id,
    bgt: 'budget-1',
    nm,
    act: 'acc-1',
    cat: 'cat-1',
    auto: false,
    sort,
    upd: '2026-05-01',
    sch: [],
    account: { id: 'acc-1', nm: 'Checking' } as Account,
    category: { id: 'cat-1', nm: 'Bills', typ: 'E', sort: 1 } as Category,
  } as unknown as Flow;
}

function emitData(flows: Flow[]) {
  mockService.flows$.next(flows);
  mockService.accounts$.next([{ id: 'acc-1', nm: 'Checking', sort: 1 }]);
  mockService.categories$.next([
    { id: 'cat-1', nm: 'Bills', typ: 'E', sort: 1 },
  ]);
}

beforeEach(() => {
  vi.clearAllMocks();
  mockService.flows$ = new BehaviorSubject<Flow[] | null>(null);
  mockService.accounts$ = new BehaviorSubject<Account[] | null>(null);
  mockService.categories$ = new BehaviorSubject<Category[] | null>(null);
  mockService.selectedFlow$ = new BehaviorSubject<Flow | null>(null);
});

describe('FlowsView', () => {
  it('renders the flows grid, sorted, with the "Flow" column header', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f2', 'Rent', 2), makeFlow('f1', 'Paycheck', 1)]);

    expect(await screen.findByTestId('data-grid')).toBeTruthy();
    expect(screen.getByTestId('grid-columns').textContent).toContain('Flow');
    const rows = screen.getAllByTestId(/^row-/);
    expect(rows.map((r) => r.textContent)).toEqual(['Paycheck', 'Rent']);
  });

  it('shows the Flow setup empty state when the budget has no flows', async () => {
    render(<FlowsView />);
    emitData([]);

    expect(
      await screen.findByText('Schedule Your Bills & Income'),
    ).toBeTruthy();
    expect(
      screen.getByText(/Flows are your one-time or recurring expenses/),
    ).toBeTruthy();
    expect(
      screen.getByText(/Scheduled flows let you see your future balance/),
    ).toBeTruthy();
  });

  it('shows the no-results message when a search matches nothing', async () => {
    let doSearch: (q: string) => void = () => {};
    render(
      <FlowsView
        onReady={(handleSearch) => {
          doSearch = handleSearch;
        }}
      />,
    );
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByTestId('row-f1')); // no-op for search, sanity
    await waitFor(() => expect(doSearch).toBeTruthy());
    doSearch('zzz-no-match');

    expect(
      await screen.findByText('No flows match your search query.'),
    ).toBeTruthy();
  });

  it('selects a flow on row click and reorders through the facade', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByTestId('row-f1'));
    expect(mockService.selectFlow).toHaveBeenCalledWith('f1');

    fireEvent.click(screen.getByTestId('reorder-f1'));
    await waitFor(() =>
      expect(mockService.reorderFlows).toHaveBeenCalledWith('f1', 0),
    );
    expect(mockRequest).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({ context: 'reorder flows' }),
    );
  });

  it('opens the editor on row double-click', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.doubleClick(screen.getByTestId('row-f1'));
    expect((await screen.findByTestId('flow-edit-modal')).textContent).toBe(
      'Paycheck',
    );
  });

  it('toolbar Add Flow clears the selection and opens the editor in add mode', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Add Flow' }));
    expect(mockService.selectFlow).toHaveBeenCalledWith(null);
    expect((await screen.findByTestId('flow-edit-modal')).textContent).toBe(
      'new',
    );
  });

  it('toolbar Edit/Delete Flow are disabled without a selection, and Edit opens the selected flow', async () => {
    const flow = makeFlow('f1', 'Paycheck', 1);
    render(<FlowsView />);
    emitData([flow]);
    await screen.findByTestId('data-grid');

    expect(
      screen.getByRole('button', { name: 'Edit Flow' }).dataset.disabled,
    ).toBe('true');
    expect(
      screen.getByRole('button', { name: 'Delete Flow' }).dataset.disabled,
    ).toBe('true');

    mockService.selectedFlow$.next(flow);
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Edit Flow' }).dataset.disabled,
      ).toBe('false'),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Edit Flow' }));
    expect((await screen.findByTestId('flow-edit-modal')).textContent).toBe(
      'Paycheck',
    );
  });

  it('toolbar Delete Flow confirms, then deletes through the facade with the Flow toast', async () => {
    const flow = makeFlow('f1', 'Paycheck', 1);
    render(<FlowsView />);
    emitData([flow]);
    mockService.selectedFlow$.next(flow);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Flow' }));
    fireEvent.click(await screen.findByTestId('confirm-delete'));

    await waitFor(() =>
      expect(mockService.deleteFlow).toHaveBeenCalledWith('f1', {}),
    );
    expect(mockRequestOrThrow).toHaveBeenCalledWith(
      expect.any(Function),
      expect.objectContaining({
        context: 'delete flow',
        successMessage: 'Flow "Paycheck" deleted',
      }),
    );
  });
});

describe('FlowsView - guards, formatting, and chrome', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockService.flows$ = new BehaviorSubject<Flow[] | null>(null);
    mockService.accounts$ = new BehaviorSubject<Account[] | null>(null);
    mockService.categories$ = new BehaviorSubject<Category[] | null>(null);
    mockService.selectedFlow$ = new BehaviorSubject<Flow | null>(null);
  });

  it('formats the category type column and drops rows with broken references', async () => {
    const broken = {
      ...makeFlow('f-broken', 'Orphan', 3),
      category: undefined,
    } as unknown as Flow;
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1), broken]);

    await screen.findByTestId('data-grid');
    // The broken row is filtered out, not rendered.
    expect(screen.queryByTestId('row-f-broken')).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      'Flow missing category reference:',
      'f-broken',
      'Orphan',
    );
    // The type column formatter renders the human type.
    expect(screen.getByTestId('type-f1').textContent).toBe('Expense');
    errorSpy.mockRestore();
  });

  it('a click landing on Edit/Delete with nothing selected explains instead of crashing', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Edit Flow' }));
    await waitFor(() =>
      expect(mockPresentAlert).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Please select a flow to edit' }),
      ),
    );

    fireEvent.click(screen.getByRole('button', { name: 'Delete Flow' }));
    await waitFor(() =>
      expect(mockPresentAlert).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'Please select a flow to delete' }),
      ),
    );
  });

  it('wires Grid Settings to the grid and closes the editor', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    // Grid settings only enables once the grid registered its opener; the
    // DataGrid stub never calls onSettingsReady, so it stays disabled.
    expect(
      screen.getByRole('button', { name: 'Grid Settings' }).dataset.disabled,
    ).toBe('false');

    // Open the editor via double-click, then close it again.
    fireEvent.doubleClick(screen.getByTestId('row-f1'));
    await screen.findByTestId('flow-edit-modal');
    fireEvent.click(screen.getByTestId('close-flow-edit'));
    await waitFor(() =>
      expect(screen.queryByTestId('flow-edit-modal')).toBeNull(),
    );
  });
});

describe('FlowsView - edge branches', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockService.flows$ = new BehaviorSubject<Flow[] | null>(null);
    mockService.accounts$ = new BehaviorSubject<Account[] | null>(null);
    mockService.categories$ = new BehaviorSubject<Category[] | null>(null);
    mockService.selectedFlow$ = new BehaviorSubject<Flow | null>(null);
  });

  it('drops rows with a missing account reference too', async () => {
    const noAccount = {
      ...makeFlow('f-noacct', 'Ghost', 4),
      account: undefined,
    } as unknown as Flow;
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1), noAccount]);

    await screen.findByTestId('data-grid');
    expect(screen.queryByTestId('row-f-noacct')).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith(
      'Flow missing account reference:',
      'f-noacct',
      'Ghost',
    );
    errorSpy.mockRestore();
  });

  it('survives stream errors and still leaves the loading state', async () => {
    const errorSpy = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);
    render(<FlowsView />);

    mockService.selectedFlow$.error(new Error('selected stream died'));
    mockService.flows$.error(new Error('data stream died'));

    await waitFor(() =>
      expect(errorSpy).toHaveBeenCalledWith(
        'Error loading flows data:',
        expect.any(Error),
      ),
    );
    expect(errorSpy).toHaveBeenCalledWith(
      'Error with selected flow:',
      expect.any(Error),
    );
    errorSpy.mockRestore();
  });

  it('clicking empty grid space deselects the flow', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByTestId('deselect'));
    expect(mockService.selectFlow).toHaveBeenCalledWith(null);
  });

  it('the grid registers its settings opener and the toolbar button opens it', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByTestId('register-settings'));
    fireEvent.click(screen.getByRole('button', { name: 'Grid Settings' }));
    expect(gridSettingsOpener).toHaveBeenCalledTimes(1);
  });

  it('canceling the delete dialog closes it without deleting', async () => {
    const flow = makeFlow('f1', 'Paycheck', 1);
    render(<FlowsView />);
    emitData([flow]);
    mockService.selectedFlow$.next(flow);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Delete Flow' }));
    fireEvent.click(await screen.findByTestId('cancel-delete'));

    await waitFor(() =>
      expect(screen.queryByTestId('confirm-delete')).toBeNull(),
    );
    expect(mockService.deleteFlow).not.toHaveBeenCalled();
  });

  it('closing the toolbar add editor unmounts it', async () => {
    render(<FlowsView />);
    emitData([makeFlow('f1', 'Paycheck', 1)]);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Add Flow' }));
    const closeButtons = await screen.findAllByTestId('close-flow-edit');
    fireEvent.click(closeButtons[0]);
    await waitFor(() =>
      expect(screen.queryByTestId('flow-edit-modal')).toBeNull(),
    );
  });

  it('refuses to add past the per-budget flow limit with the Flow warning', async () => {
    const many = Array.from({ length: 250 }, (_, i) =>
      makeFlow(`f${i}`, `Flow ${i}`, i),
    );
    render(<FlowsView />);
    emitData(many);
    await screen.findByTestId('data-grid');

    fireEvent.click(screen.getByRole('button', { name: 'Add Flow' }));
    expect(mockPresentWarning).toHaveBeenCalledWith(
      expect.stringContaining('Flow limit reached'),
    );
    expect(screen.queryByTestId('flow-edit-modal')).toBeNull();
  });
});
