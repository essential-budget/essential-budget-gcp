import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { of } from 'rxjs';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockBudgetTrackerService: any = {
  getChangesCountForFlow: vi.fn().mockReturnValue(0),
  // of([]) emits the empty array synchronously, so the dialog's analysis
  // effect resolves on first subscribe and the Delete button renders.
  flowEventChanges$: of([]),
};

vi.mock('@/core/features/app/contexts/AppContext', () => ({
  useApp: () => ({ budgetTrackerService: mockBudgetTrackerService }),
}));

vi.mock('@/core/components/StandardModalLayout', () => ({
  __esModule: true,
  default: ({ children, isOpen, title }: any) =>
    isOpen ? (
      <div data-testid="modal-layout">
        <h1>{title}</h1>
        <div>{children}</div>
      </div>
    ) : null,
}));

vi.mock('@/core/components/Icon', () => ({ Icon: () => <span /> }));

// Render IonButton as a native <button> so getByRole('button') resolves it.
vi.mock('@ionic/react', async () => {
  const actual = await vi.importActual<Record<string, unknown>>('@ionic/react');
  return {
    ...actual,
    IonButton: ({ children, onClick, disabled }: any) => (
      <button onClick={onClick} disabled={disabled}>
        {children}
      </button>
    ),
  };
});

import FlowDeleteConfirmDialog from './FlowDeleteConfirmDialog';
import type { Flow } from '@my-eb-app/shared/types/budget-tracker';

const sampleFlow: Flow = {
  id: 'item-1',
  bgt: 'budget-1',
  nm: 'Banner Life Insurance',
  act: 'acc-1',
  cat: 'cat-1',
  auto: false,
  sort: 1,
  upd: '2026-05-01',
  sch: [{ id: 'sch-1', amt: 9791, rep: true, weekly: false, evy: 1, dts: [1] }],
} as Flow;

describe('FlowDeleteConfirmDialog — loading state on rejection (P2.2)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.getChangesCountForFlow.mockReturnValue(0);
  });

  it('resets the inline "Deleting..." state when onConfirm rejects so the user can retry', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('delete failed'));

    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        flow={sampleFlow}
      />,
    );

    // Title also says "Delete Flow", so query by role to disambiguate.
    const button = await screen.findByRole('button', { name: /Delete Flow/i });
    fireEvent.click(button);

    // While the rejected promise is in flight the button shows the loading copy.
    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    // Once it settles the button must revert. Without P2.2's fix (parents
    // using requestOrThrow so this catch actually runs), the spinner stays
    // forever.
    await waitFor(() => {
      expect(screen.queryByText('Deleting...')).toBeNull();
      expect(screen.getByRole('button', { name: /Delete Flow/i })).toBeTruthy();
    });
  });

  it('keeps the loading state when onConfirm resolves (parent closes the dialog on SSE confirm)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        flow={sampleFlow}
      />,
    );

    // Title also says "Delete Flow", so query by role to disambiguate.
    const button = await screen.findByRole('button', { name: /Delete Flow/i });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();
    // Don't revert on success — the parent will close the dialog when SSE confirms.
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: /Deleting\.\.\./ })).toBeTruthy();
  });
});

describe('FlowDeleteConfirmDialog — mapped products (M10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.getChangesCountForFlow.mockReturnValue(0);
  });

  it('warns about mapped products and offers reassign when count > 0', async () => {
    const onReassign = vi.fn();
    const { container } = render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
        mappedProductCount={3}
        onReassign={onReassign}
      />,
    );
    const reassignBtn = await screen.findByRole('button', {
      name: /Reassign to another flow/i,
    });
    expect(container.textContent).toMatch(
      /mapped to this flow and will be unmapped/i,
    );
    expect(container.textContent).toContain('3'); // the plural count
    fireEvent.click(reassignBtn);
    expect(onReassign).toHaveBeenCalledTimes(1);
  });

  it('uses singular copy for a single mapped product', async () => {
    const { container } = render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
        mappedProductCount={1}
        onReassign={vi.fn()}
      />,
    );
    await screen.findByRole('button', { name: /Reassign to another flow/i });
    expect(container.textContent).toMatch(/shopping product is mapped/i);
  });

  it('shows no reassign offer when nothing is mapped', async () => {
    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
        mappedProductCount={0}
        onReassign={vi.fn()}
      />,
    );
    // Wait for the analysis to resolve (the Delete button appears).
    await screen.findByRole('button', { name: /Delete Flow/i });
    expect(
      screen.queryByRole('button', { name: /Reassign to another flow/i }),
    ).toBeNull();
  });

  it('hides the reassign offer when the count is unknown (null)', async () => {
    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
        mappedProductCount={null}
        onReassign={vi.fn()}
      />,
    );
    await screen.findByRole('button', { name: /Delete Flow/i });
    expect(
      screen.queryByRole('button', { name: /Reassign to another flow/i }),
    ).toBeNull();
  });
});

describe('FlowDeleteConfirmDialog - event-change analysis', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flowEventChanges$ = of([]);
  });

  it('aggregates the changed attributes of this flow into the delete copy', async () => {
    mockBudgetTrackerService.getChangesCountForFlow.mockReturnValue(3);
    mockBudgetTrackerService.flowEventChanges$ = of([
      { itemId: 'item-1', amt: 500 },
      { itemId: 'item-1', amt: 700, nm: 'Renamed occurrence' },
      { itemId: 'item-1', payOn: '2026-06-01' },
      { itemId: 'item-1', des: 'note', sts: 'P', cat: 'cat-2', act: 'acc-2' },
      // A different flow's change must NOT count.
      { itemId: 'other-flow', amt: 900 },
    ]);

    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
      />,
    );

    expect(
      await screen.findByText(
        /2 amount changes, 1 name change, 1 payment date change, 1 description change, 1 status change, 1 category change, 1 account change/i,
      ),
    ).toBeTruthy();
  });

  it('falls back to the raw change count when no attribute detail exists', async () => {
    mockBudgetTrackerService.getChangesCountForFlow.mockReturnValue(2);
    mockBudgetTrackerService.flowEventChanges$ = of([
      { itemId: 'item-1' },
      { itemId: 'item-1' },
    ]);

    render(
      <FlowDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        flow={sampleFlow}
      />,
    );

    expect(await screen.findByText(/2 custom event changes/i)).toBeTruthy();
  });
});
