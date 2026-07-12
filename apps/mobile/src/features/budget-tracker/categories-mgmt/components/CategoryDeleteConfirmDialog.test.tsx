import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { of } from 'rxjs';
import type { Category, Flow } from '@my-eb-app/shared/types/budget-tracker';

vi.mock('firebase/app', () => ({ initializeApp: vi.fn(() => ({})) }));
vi.mock('firebase/auth', () => ({
  getAuth: vi.fn(() => ({})),
  GoogleAuthProvider: vi
    .fn()
    .mockImplementation(() => ({ setCustomParameters: vi.fn() })),
  connectAuthEmulator: vi.fn(),
}));
vi.mock('firebase/storage', () => ({ getStorage: vi.fn(() => ({})) }));

const mockBudgetTrackerService = {
  flows$: of<Flow[]>([]),
  categories$: of<Category[]>([]),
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

import CategoryDeleteConfirmDialog from './CategoryDeleteConfirmDialog';

const sampleCategory: Category = {
  id: 'cat-1',
  bgt: 'budget-1',
  typ: 'E',
  nm: 'Groceries',
  sort: 1,
  upd: '2026-05-01',
} as Category;

function makeCategory(overrides: Partial<Category>): Category {
  return { ...sampleCategory, ...overrides } as Category;
}

describe('CategoryDeleteConfirmDialog — loading state', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flows$ = of([]);
    mockBudgetTrackerService.categories$ = of([]);
  });

  it('resets the inline "Deleting..." state when onConfirm rejects so the user can retry', async () => {
    const onConfirm = vi.fn().mockRejectedValue(new Error('delete failed'));

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    // Title also says "Delete Category", so query by role to disambiguate.
    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();

    await waitFor(() => {
      expect(screen.queryByText('Deleting...')).toBeNull();
      expect(
        screen.getByRole('button', { name: /Delete Category/i }),
      ).toBeTruthy();
    });
  });

  it('keeps the loading state when onConfirm resolves (parent closes the dialog on SSE confirm)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    expect(
      await screen.findByRole('button', { name: /Deleting\.\.\./ }),
    ).toBeTruthy();
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.getByRole('button', { name: /Deleting\.\.\./ })).toBeTruthy();
  });

  it('passes the selected replacement id through onConfirm (undefined when none selected)', async () => {
    const onConfirm = vi.fn().mockResolvedValue(undefined);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={onConfirm}
        category={sampleCategory}
      />,
    );

    const button = await screen.findByRole('button', {
      name: /Delete Category/i,
    });
    fireEvent.click(button);

    await waitFor(() => expect(onConfirm).toHaveBeenCalledWith(undefined));
  });
});

describe('CategoryDeleteConfirmDialog — blocking and replacement flows', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockBudgetTrackerService.flows$ = of([]);
    mockBudgetTrackerService.categories$ = of([]);
  });

  it('hides the delete button entirely when subcategories block deletion', async () => {
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-2', nm: 'Produce', par: 'cat-1' }),
    ]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );

    expect(
      await screen.findByText(/Please delete or move the subcategor/i),
    ).toBeTruthy();
    expect(
      screen.queryByRole('button', { name: /Delete Category/i }),
    ).toBeNull();
  });

  it('shows the replacement picker when flows use the category and another same-type category exists', async () => {
    mockBudgetTrackerService.flows$ = of([
      { id: 'item-1', nm: 'Apples', cat: 'cat-1' } as Flow,
    ]);
    mockBudgetTrackerService.categories$ = of([
      sampleCategory,
      makeCategory({ id: 'cat-3', nm: 'Dining Out' }),
    ]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );

    expect(
      await screen.findByText(/1 flow currently uses this category/i),
    ).toBeTruthy();
    expect(screen.getByText('Replacement Category (Optional)')).toBeTruthy();
    expect(
      screen.getByText(/will be permanently deleted if you proceed/i),
    ).toBeTruthy();
    expect(
      screen.getByRole('button', { name: /Delete Category/i }),
    ).toBeTruthy();
  });

  it('warns that flows will be deleted when no replacement candidates exist', async () => {
    mockBudgetTrackerService.flows$ = of([
      { id: 'item-1', nm: 'Apples', cat: 'cat-1' } as Flow,
      { id: 'item-2', nm: 'Bread', cat: 'cat-1' } as Flow,
    ]);
    mockBudgetTrackerService.categories$ = of([sampleCategory]);

    render(
      <CategoryDeleteConfirmDialog
        isOpen
        onClose={vi.fn()}
        onConfirm={vi.fn()}
        category={sampleCategory}
      />,
    );

    expect(
      await screen.findByText(
        /2 flows will be permanently deleted with this category/i,
      ),
    ).toBeTruthy();
  });
});
